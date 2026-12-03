import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BULK_ADD_MAX, cleanPlate, isVehicleColor, lateFee, nextCodes, PLATE_MAX, plateKey } from '@rental/core';
import { assets, assetTypes, assetVariants, bookingItems, bookings, customers, media, rentalItems, rentals, users, vehicleModelRequests, withTenant, type Db, type Tx } from '@rental/db';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, ODOMETER_MAX, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { assertTypesActive, lockTypeExclusive } from './type-lock.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { stayRoomSql } from './stay-sql.js';
import { retireCover } from '../p1/media.controller.js';
import { lockAssets, settingsOf } from './billing.js';

const money = z.number().int().min(0).max(100_000_000);

const typeBody = z.object({
  name: z.string().trim().min(1).max(60),
  publicName: z.string().trim().max(60).nullable().optional().transform((v) => (v ? v : v === undefined ? undefined : null)),
  tracking: z.enum(['unit', 'quantity']),
  codePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,4}-?$/)
    .optional(),
  pricePerDay: money,
  deposit: money.nullable().optional(),
});
const typePatchBase = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  publicName: z.string().trim().max(60).nullable().optional().transform((v) => (v ? v : v === undefined ? undefined : null)),
  pricePerDay: money.optional(),
  deposit: money.nullable().optional(),
  listedOnMarketplace: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** เอารูปหน้าปกออกได้อย่างเดียว · ตั้งรูปใหม่ผ่าน POST /v1/media (kind = cover) */
  coverMediaId: z.null().optional(),
});
/**
 * รุ่นรถจากข้อมูลหลัก (ADR 0004 ขั้น 2) · ไม่มีช่องพิมพ์รุ่นอิสระ
 * - modelId: รุ่นในข้อมูลหลัก (ชื่อรุ่นที่แสดงมาจากข้อมูลหลัก)
 * - newModel: ไม่เจอรุ่น → ขอเพิ่ม · บันทึกรถได้ทันที รุ่นขึ้น "รอทีมงานตรวจ" จนทีมงานอนุมัติ/จับคู่
 * - modelYear: ปีรุ่นของคันนี้ (ชื่อรุ่นที่เปลี่ยนตามปีเก็บเป็นรุ่นเดียว)
 */
const modelYear = z
  .number()
  .int()
  .min(1980)
  .refine((y) => y <= new Date().getFullYear() + 1, 'model_year_invalid');
const newModel = z
  .object({
    brandId: z.string().uuid().optional(),
    brandName: z.string().trim().min(1).max(40).optional(),
    name: z.string().trim().min(1).max(60),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => !!v.brandId !== !!v.brandName, 'brand_required');
/**
 * รุ่นรถของประเภท (mock "เพิ่มประเภท: เลือกรุ่นจากรายการ" 3 ธ.ค. 2569) · รถรายคันเท่านั้น
 * modelId = รุ่นในข้อมูลหลัก · newModel = ขอเพิ่มรุ่น (บันทึกได้ทันที รอทีมงานตรวจ) · ไม่ส่ง = ตั้งชื่อเอง
 * แก้ประเภท: modelId null = เลิกผูกรุ่น · เปลี่ยนรุ่นของประเภทไม่แตะรถที่มีอยู่
 */
const typeCreate = typeBody.extend({ modelId: z.string().uuid().optional(), newModel: newModel.optional() });
const typePatch = typePatchBase.extend({ modelId: z.string().uuid().nullable().optional(), newModel: newModel.optional() });
const variantBody = z.object({ label: z.string().trim().min(1).max(20), quantity: z.number().int().min(0).max(100_000) });
const assetBody = z.object({
  assetTypeId: z.string().uuid(),
  code: z.string().trim().toUpperCase().max(12).optional(),
  /** null = ไม่มีรุ่น (ไม่ใช้รุ่นตามประเภท) · ไม่ส่ง = ใช้รุ่นของประเภท */
  modelId: z.string().uuid().nullable().optional(),
  newModel: newModel.optional(),
  modelYear: modelYear.optional(),
  plate: z.string().trim().max(PLATE_MAX).optional(),
  /** สีจากรายการกลาง (ADR 0004 · packages/core VEHICLE_COLORS) */
  color: z.string().trim().refine(isVehicleColor, 'color_invalid').optional(),
  odometer: z.number().int().min(0).max(ODOMETER_MAX).optional(),
  pricePerDay: money.nullable().optional(),
  /** จุดสังเกตของคัน (ช่วง 2c) */
  marks: z.string().trim().max(200).optional(),
});
const assetPatch = z.object({
  status: z.enum(['available', 'maintenance', 'retired']).optional(),
  odometer: z.number().int().min(0).max(ODOMETER_MAX).optional(),
  /** null = ล้างรุ่น */
  modelId: z.string().uuid().nullable().optional(),
  newModel: newModel.optional(),
  modelYear: modelYear.nullable().optional(),
  plate: z.string().trim().max(20).optional(),
  color: z.string().trim().max(30).optional(),
  pricePerDay: money.nullable().optional(),
  notes: z.string().trim().max(500).optional(),
  /** จุดสังเกตของคัน (ช่วง 2c) · เจ้าของ/ผู้จัดการ (ฐานข้อมูลบังคับซ้ำ) · ว่าง = ล้าง */
  marks: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(200).nullable()).optional(),
  /** เอารูปหน้าปกเฉพาะคันออก (กลับไปใช้รูปของประเภท) · เจ้าของ/ผู้จัดการ */
  coverMediaId: z.null().optional(),
});
const qrToken = z.string().regex(/^[0-9a-f]{32}$/);
/**
 * เพิ่มรถหลายคันในครั้งเดียว (mock "ร้านเปิดใช้เอง" ส่วนที่ 2)
 * plates = ทะเบียนทีละคัน · count = ยังไม่มีทะเบียน ใส่จำนวนคัน (อย่างใดอย่างหนึ่ง)
 * รุ่น/ปีรุ่น/สี ใช้กับทุกคันในชุด
 */
const bulkBody = z
  .object({
    assetTypeId: z.string().uuid(),
    /** null = ไม่มีรุ่น (ไม่ใช้รุ่นตามประเภท) · ไม่ส่ง = ใช้รุ่นของประเภท */
    modelId: z.string().uuid().nullable().optional(),
    newModel: newModel.optional(),
    modelYear: modelYear.optional(),
    color: z.string().trim().refine(isVehicleColor, 'color_invalid').optional(),
    plates: z.array(z.string().max(200)).min(1).max(BULK_ADD_MAX).optional(),
    count: z.number().int().min(1).max(BULK_ADD_MAX).optional(),
  })
  .refine((v) => (v.plates ? !v.count : !!v.count), 'plates_or_count')
  .refine((v) => !(v.modelId && v.newModel), 'model_or_new_model');
/** สติกเกอร์ที่สั่งพิมพ์: ส่ง token ที่อยู่บนแผ่นมาด้วย · ถ้ามีคนออก QR ใหม่ระหว่างนั้น คันนั้นไม่ถูกจด (สติกเกอร์ที่พิมพ์ใช้ไม่ได้แล้ว) */
const printedBody = z.object({ items: z.array(z.object({ id: z.string().uuid(), qrToken: qrToken })).min(1).max(1000) });

/** เพิ่มรถของร้านทีละชุด (เพิ่มรายคัน/หลายคัน) · กันรหัสถัดไปชนกันและตรวจทะเบียนซ้ำแบบเห็นของล่าสุด */
async function lockAssetAdd(tx: Tx, orgId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assets_add:${orgId}`}, 0))`);
}

/** สถานะที่กระดานรถแสดง · "ถูกเช่า/เลยกำหนด" ดูจากสัญญาที่ยังไม่คืน */
function boardState(status: string, rentalDue: Date | null | undefined, now = Date.now()) {
  if (rentalDue) return rentalDue.getTime() < now ? 'overdue' : 'rented';
  return status === 'maintenance' ? 'maintenance' : status === 'retired' ? 'retired' : 'available';
}

/** ประเภทของให้เช่า + ของรายชิ้น + ไซส์ (mock 1.08, 1.11, 6.W3) */
@Controller('v1')
@UseGuards(SessionGuard)
export class AssetsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** ?archived=1 = ประเภทที่เก็บเข้ากรุ (เจ้าของ/ผู้จัดการ · ไว้นำกลับมาใช้) · บทบาทอื่นได้รายการปกติ */
  /** ข้อมูลหลักแบรนด์/รุ่น (ADR 0004) · ทุกคนในร้านอ่านได้ · ร้านแก้ไม่ได้ */
  @Get('vehicle-catalog')
  async catalog(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const brands = (await tx.execute<{ brand_id: string; brand: string }>(sql`select * from app.vehicle_brands()`)).rows;
      const models = (
        await tx.execute<{ model_id: string; brand_id: string; model: string; category: string; cc_class: number | null; discontinued: boolean }>(
          sql`select * from app.vehicle_catalog()`,
        )
      ).rows;
      const requests = await tx
        .select({ id: vehicleModelRequests.id, brandId: vehicleModelRequests.brandId, brandName: vehicleModelRequests.brandName, modelName: vehicleModelRequests.modelName, status: vehicleModelRequests.status })
        .from(vehicleModelRequests)
        .where(eq(vehicleModelRequests.status, 'pending'))
        .orderBy(desc(vehicleModelRequests.createdAt))
        .limit(200);
      return {
        brands: brands.map((b) => ({ id: b.brand_id, name: b.brand })),
        models: models.map((m) => ({ id: m.model_id, brandId: m.brand_id, name: m.model, category: m.category, ccClass: m.cc_class, discontinued: m.discontinued })),
        pendingRequests: requests,
      };
    });
  }

  @Get('asset-types')
  async types(@Auth() a: AuthCtx, @Query('archived') archivedQ?: string) {
    const archived = archivedQ === '1' && (a.role === 'owner' || a.role === 'manager');
    return withTenant(this.db, a, async (tx) => {
      const types = await tx
        .select()
        .from(assetTypes)
        .where(archived ? isNotNull(assetTypes.archivedAt) : isNull(assetTypes.archivedAt))
        .orderBy(asc(assetTypes.sortOrder), asc(assetTypes.createdAt));
      const variants = await tx.select().from(assetVariants).orderBy(asc(assetVariants.createdAt));
      // จำนวนที่ออกไปแล้วต่อไซส์ (ของนับจำนวน)
      const out = await tx
        .select({ variantId: rentalItems.variantId, out: sql<number>`sum(${rentalItems.quantity})::int` })
        .from(rentalItems)
        .where(and(isNull(rentalItems.releasedAt), sql`${rentalItems.variantId} is not null`))
        .groupBy(rentalItems.variantId);
      const outBy = new Map(out.map((o) => [o.variantId, o.out]));
      const unitCounts = await tx
        .select({ typeId: assets.assetTypeId, n: sql<number>`count(*)::int` })
        .from(assets)
        .where(sql`${assets.status} <> 'retired'`)
        .groupBy(assets.assetTypeId);
      const countBy = new Map(unitCounts.map((u) => [u.typeId, u.n]));
      // คำขอเพิ่มรุ่นที่ประเภทผูกอยู่ (pending = รอทีมงานตรวจ · rejected = ทีมงานไม่เพิ่ม ให้เลือกรุ่นใหม่)
      const reqIds = types.flatMap((t) => (t.modelRequestId ? [t.modelRequestId] : []));
      const reqs = reqIds.length
        ? await tx.select({ id: vehicleModelRequests.id, status: vehicleModelRequests.status, modelName: vehicleModelRequests.modelName }).from(vehicleModelRequests).where(inArray(vehicleModelRequests.id, reqIds))
        : [];
      const reqBy = new Map(reqs.map((r) => [r.id, r]));
      // ประเภทเดิมที่ยังไม่ผูกรุ่น: รถทุกคัน (ที่ยังใช้งาน) เป็นรุ่นเดียวกัน → เสนอรุ่นนั้น (เจ้าของกดยืนยันเอง)
      const same = (
        await tx.execute<{ type_id: string; model_id: string }>(sql`
          select asset_type_id as type_id, (array_agg(distinct model_id))[1] as model_id
            from assets where status <> 'retired'
           group by asset_type_id
          having count(*) filter (where model_id is null) = 0 and count(distinct model_id) = 1`)
      ).rows;
      const sameBy = new Map(same.map((r) => [r.type_id, r.model_id]));
      return types.map((t) => ({
        ...t,
        modelRequestStatus: t.modelRequestId ? (reqBy.get(t.modelRequestId)?.status ?? null) : null,
        modelRequestName: t.modelRequestId ? (reqBy.get(t.modelRequestId)?.modelName ?? null) : null,
        suggestedModelId: t.tracking === 'unit' && !t.modelId && !t.modelRequestId ? (sameBy.get(t.id) ?? null) : null,
        unitCount: countBy.get(t.id) ?? 0,
        variants: variants
          .filter((v) => v.assetTypeId === t.id)
          .map((v) => ({ id: v.id, label: v.label, quantity: v.quantity, out: outBy.get(v.id) ?? 0, available: v.quantity - (outBy.get(v.id) ?? 0) })),
      }));
    });
  }

  @Post('asset-types')
  @Roles('owner', 'manager')
  async createType(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { modelId, newModel: nm, ...input } = parse(typeCreate, body);
    if (input.tracking === 'unit' && !input.codePrefix) throw new AppError(HttpStatus.BAD_REQUEST, 'code_prefix_required');
    if ((modelId || nm) && input.tracking !== 'unit') throw new AppError(HttpStatus.BAD_REQUEST, 'type_not_unit');
    if (modelId && nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const model = await resolveModel(tx, a, modelId, nm);
        const link = model ? { modelId: model.modelId, modelRequestId: model.modelRequestId } : {};
        const [row] = await tx
          .insert(assetTypes)
          .values({ orgId: a.orgId, name: input.name, publicName: input.publicName ?? null, tracking: input.tracking, codePrefix: input.codePrefix ?? null, pricePerDay: input.pricePerDay, deposit: input.deposit ?? null, ...link })
          .returning();
        await audit(tx, a, { action: 'asset_type.created', entityType: 'asset_type', entityId: row!.id, after: { ...input, ...link } });
        if (await settleRequest(tx, 'asset_types', [row!.id], model?.modelRequestId)) return (await tx.select().from(assetTypes).where(eq(assetTypes.id, row!.id)))[0];
        return row;
      }),
    );
  }

  @Patch('asset-types/:id')
  @Roles('owner', 'manager')
  async patchType(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { modelId, newModel: nm, ...input } = parse(typePatch, body);
    if (!Object.keys(input).length && modelId === undefined && !nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    if (modelId && nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const { archived, coverMediaId, ...fields } = input;
        // เก็บเข้ากรุ/นำกลับ: ล็อก exclusive ต่อประเภท "ก่อน" อ่านสถานะ · เก็บ/นำกลับ/เพิ่มรถ/ปล่อยเช่า ของประเภทเดียวกันทำทีละคำขอ
        // (Codex B2/B3 รอบ 2 ข้อ 1: คำขอเก็บที่ส่งซ้ำเคยข้ามการล็อกและการนับ เพราะอ่านเห็นว่าเก็บแล้ว)
        if (archived !== undefined) await lockTypeExclusive(tx, id);
        const [before] = await tx.select().from(assetTypes).where(eq(assetTypes.id, id));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // รุ่นของประเภท (รถรายคันเท่านั้น) · null = เลิกผูก · ส่งรุ่นเดิมซ้ำ = ไม่เปลี่ยน
        let link: { modelId: string | null; modelRequestId: string | null } | undefined;
        if (modelId !== undefined || nm) {
          if (before.tracking !== 'unit') throw new AppError(HttpStatus.BAD_REQUEST, 'type_not_unit');
          if (modelId === null) link = { modelId: null, modelRequestId: null };
          else if (!(modelId && modelId === before.modelId && !before.modelRequestId)) {
            const m = await resolveModel(tx, a, modelId ?? undefined, nm);
            link = { modelId: m!.modelId, modelRequestId: m!.modelRequestId };
          }
        }
        const rest = { ...fields, ...(link ?? {}) };
        // ส่งแค่รุ่นเดิมซ้ำ = ไม่มีอะไรเปลี่ยน
        if (!Object.keys(rest).length && coverMediaId === undefined && archived === undefined) return before;
        // เก็บเข้ากรุ = ไม่แสดงตอนปล่อยเช่า · รถรายคันที่ยังใช้งานจะยังขึ้นในรายการรถ จึงต้องปลดระวางก่อน (FIX-SET-03b)
        // นับทุกครั้งที่สั่งเก็บ แม้ประเภทจะเก็บอยู่แล้ว
        if (archived) {
          const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(assets).where(and(eq(assets.assetTypeId, id), sql`${assets.status} <> 'retired'`))) as [{ n: number }];
          if (n > 0) throw new AppError(HttpStatus.CONFLICT, 'type_has_units', { units: n });
        }
        const [row] = await tx
          .update(assetTypes)
          .set({ ...rest, ...(coverMediaId === null ? { coverMediaId: null } : {}), ...(archived === undefined ? {} : { archivedAt: archived ? (before.archivedAt ?? new Date()) : null }) })
          .where(eq(assetTypes.id, id))
          .returning();
        if (coverMediaId === null && before.coverMediaId) {
          await retireCover(tx, before.coverMediaId);
          await audit(tx, a, { action: 'asset_type.cover_removed', entityType: 'asset_type', entityId: id, before: { coverMediaId: before.coverMediaId } });
        }
        if (Object.keys(rest).length || archived !== undefined) await audit(tx, a, {
          action: input.pricePerDay !== undefined && input.pricePerDay !== before.pricePerDay ? 'asset_type.price_changed' : 'asset_type.updated',
          entityType: 'asset_type',
          entityId: id,
          before: { name: before.name, publicName: before.publicName, pricePerDay: before.pricePerDay, deposit: before.deposit, listedOnMarketplace: before.listedOnMarketplace, ...(link ? { modelId: before.modelId, modelRequestId: before.modelRequestId } : {}) },
          after: { ...rest, archived },
        });
        if (await settleRequest(tx, 'asset_types', [id], link?.modelRequestId)) return (await tx.select().from(assetTypes).where(eq(assetTypes.id, id)))[0];
        return row;
      }),
    );
  }

  @Post('asset-types/:id/variants')
  @Roles('owner', 'manager')
  async addVariant(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(variantBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [t] = await tx.select({ tracking: assetTypes.tracking }).from(assetTypes).where(eq(assetTypes.id, id));
        if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (t.tracking !== 'quantity') throw new AppError(HttpStatus.BAD_REQUEST, 'type_not_quantity');
        const [row] = await tx.insert(assetVariants).values({ orgId: a.orgId, assetTypeId: id, ...input }).returning();
        await audit(tx, a, { action: 'asset_variant.created', entityType: 'asset_variant', entityId: row!.id, after: input });
        return row;
      }),
    );
  }

  @Patch('asset-variants/:id')
  @Roles('owner', 'manager')
  async patchVariant(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    // แก้ได้เฉพาะชื่อไซส์ · เปลี่ยนจำนวนต้องผ่าน POST /v1/asset-variants/:id/adjust (บังคับเหตุผล + เก็บประวัติ)
    const input = parse(z.object({ label: variantBody.shape.label }), body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(assetVariants).where(eq(assetVariants.id, id));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const [row] = await tx.update(assetVariants).set(input).where(eq(assetVariants.id, id)).returning();
        await audit(tx, a, { action: 'asset_variant.updated', entityType: 'asset_variant', entityId: id, before: { label: before.label, quantity: before.quantity }, after: input });
        return row;
      }),
    );
  }

  /** กระดานรถ: ของรายชิ้นทุกชิ้น + ใครเช่าอยู่ + เลยกำหนดไหม */
  @Get('assets')
  async list(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = await tx
        .select({
          id: assets.id,
          code: assets.code,
          model: assets.model,
          plate: assets.plate,
          color: assets.color,
          odometer: assets.odometer,
          status: assets.status,
          pricePerDay: sql<number>`coalesce(${assets.pricePerDay}, ${assetTypes.pricePerDay})`.mapWith(Number),
          assetTypeId: assets.assetTypeId,
          typeName: assetTypes.name,
          coverMediaId: sql<string | null>`coalesce(${assets.coverMediaId}, ${assetTypes.coverMediaId})`,
          ownCover: sql<boolean>`${assets.coverMediaId} is not null`,
          qrToken: assets.qrToken,
          qrPrintedAt: assets.qrPrintedAt,
          notes: assets.notes,
          marks: assets.marks,
          rentalId: rentals.id,
          modelId: assets.modelId,
          modelYear: assets.modelYear,
          /** ชื่อรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (ระบบย้ายแล้ว · ดูย้อนหลัง) */
          legacyModel: assets.legacyModel,
          // คำขอเพิ่มรุ่นที่ผูกอยู่ (pending = รอทีมงานตรวจ · rejected = ทีมงานไม่เพิ่ม ให้เลือกรุ่นใหม่)
          modelRequestStatus: sql<string | null>`(select r.status from vehicle_model_requests r where r.id = ${assets.modelRequestId})`,
          // แถบเวลาเช่าบนกระดานรถ (mock home-soft) · ใช้คู่กับ dueAt
          startAt: rentals.startAt,
          dueAt: rentals.dueAt,
          customerName: customers.fullName,
          hotelRoom: stayRoomSql,
        })
        .from(assets)
        .innerJoin(assetTypes, eq(assetTypes.id, assets.assetTypeId))
        .leftJoin(rentalItems, and(eq(rentalItems.assetId, assets.id), isNull(rentalItems.releasedAt)))
        .leftJoin(rentals, eq(rentals.id, rentalItems.rentalId))
        .leftJoin(customers, eq(customers.id, rentals.customerId))
        .where(sql`${assets.status} <> 'retired'`)
        .orderBy(asc(assetTypes.sortOrder), asc(assetTypes.createdAt), asc(assets.code));
      const now = Date.now();
      return rows.map((r) => ({ ...r, state: boardState(r.status, r.rentalId ? r.dueAt : null, now) }));
    });
  }

  @Post('assets')
  @Roles('owner', 'manager')
  async create(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { modelId, newModel: nm, ...input } = parse(assetBody, body);
    if (modelId && nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const picked = await resolveModel(tx, a, modelId ?? undefined, nm);
        const [t] = await tx.select().from(assetTypes).where(eq(assetTypes.id, input.assetTypeId));
        if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (t.tracking !== 'unit') throw new AppError(HttpStatus.BAD_REQUEST, 'type_not_unit');
        // ไม่ได้เลือกรุ่นมา = ใช้รุ่นของประเภท · เลือก "ไม่มีรุ่น" เอง (null) = ไม่ใช้
        const model = picked ?? (modelId === null ? undefined : await typeModel(tx, t));
        // ประเภทที่เก็บเข้ากรุแล้ว เพิ่มรถไม่ได้ (ล็อก shared กันจังหวะเดียวกับการเก็บเข้ากรุ)
        await assertTypesActive(tx, [t.id]);
        await lockAssetAdd(tx, a.orgId);
        const code = input.code ?? (await nextCode(tx, t.codePrefix ?? ''));
        const [row] = await tx
          .insert(assets)
          .values({ orgId: a.orgId, assetTypeId: t.id, code, ...(model ?? {}), modelYear: input.modelYear, plate: input.plate, color: input.color, odometer: input.odometer, pricePerDay: input.pricePerDay ?? null, marks: input.marks || null })
          .returning();
        await audit(tx, a, { action: 'asset.created', entityType: 'asset', entityId: row!.id, after: { ...input, code, ...(model ?? {}) } });
        if (await settleRequest(tx, 'assets', [row!.id], model?.modelRequestId)) return (await tx.select().from(assets).where(eq(assets.id, row!.id)))[0];
        return row;
      }),
    );
  }

  /**
   * เพิ่มรถหลายคันในครั้งเดียว · ทะเบียนที่ซ้ำกันเองหรือซ้ำกับรถในร้าน (ที่ยังไม่ปลดระวาง) ข้ามและบอกกลับ
   * ทั้งชุดอยู่ในธุรกรรมเดียว · บันทึกประวัติ 1 รายการ · ไม่เกิดค่าบริการ (คิดตอนปล่อยรถเท่านั้น)
   */
  @Post('assets/bulk')
  @Roles('owner', 'manager')
  async bulkCreate(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { modelId, newModel: nm, plates, count, ...input } = parse(bulkBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ลำดับล็อกเดียวกับเพิ่มรายคัน (รุ่น → ประเภท → ล็อกเพิ่มรถ) กัน deadlock เมื่อขอรุ่นใหม่ชื่อเดียวกันพร้อมกัน
        const picked = await resolveModel(tx, a, modelId ?? undefined, nm);
        const [t] = await tx.select().from(assetTypes).where(eq(assetTypes.id, input.assetTypeId));
        if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (t.tracking !== 'unit') throw new AppError(HttpStatus.BAD_REQUEST, 'type_not_unit');
        // ไม่ได้เลือกรุ่นมา = ใช้รุ่นของประเภท · เลือก "ไม่มีรุ่น" เอง (null) = ไม่ใช้
        const model = picked ?? (modelId === null ? undefined : await typeModel(tx, t));
        await assertTypesActive(tx, [t.id]);
        await lockAssetAdd(tx, a.orgId);

        // ทะเบียน: ตรวจซ้ำกับรถที่ยังใช้งาน (ปลดระวางแล้วไม่นับ) และซ้ำกันเองในชุด
        const skipped: Array<{ plate: string; issue: 'too_long' | 'dup_line' | 'dup_existing' }> = [];
        let wanted: Array<string | null>;
        if (plates) {
          const have = new Set(
            (await tx.select({ plate: assets.plate }).from(assets).where(sql`${assets.status} <> 'retired' and ${assets.plate} is not null`)).map((r) => plateKey(r.plate)),
          );
          const seen = new Set<string>();
          wanted = [];
          for (const raw of plates) {
            const plate = cleanPlate(raw);
            if (!plate) continue;
            const k = plateKey(plate);
            if (plate.length > PLATE_MAX) skipped.push({ plate, issue: 'too_long' });
            else if (have.has(k)) skipped.push({ plate, issue: 'dup_existing' });
            else if (seen.has(k)) skipped.push({ plate, issue: 'dup_line' });
            else {
              seen.add(k);
              wanted.push(plate);
            }
          }
        } else wanted = Array.from({ length: count! }, () => null);
        if (!wanted.length) throw new AppError(HttpStatus.BAD_REQUEST, 'nothing_to_add', { skipped });

        const prefix = t.codePrefix ?? '';
        const codes = nextCodes(await codesWithPrefix(tx, prefix), prefix, wanted.length);
        const rows = await tx
          .insert(assets)
          .values(wanted.map((plate, i) => ({ orgId: a.orgId, assetTypeId: t.id, code: codes[i]!, ...(model ?? {}), modelYear: input.modelYear, plate, color: input.color })))
          .returning({ id: assets.id, code: assets.code, plate: assets.plate });
        await settleRequest(
          tx,
          'assets',
          rows.map((r) => r.id),
          model?.modelRequestId,
        );
        await audit(tx, a, {
          action: 'asset.bulk_created',
          entityType: 'asset_type',
          entityId: t.id,
          after: { count: rows.length, codes: rows.map((r) => r.code), skipped: skipped.length, ...(model ?? {}), modelYear: input.modelYear ?? null, color: input.color ?? null },
        });
        return { created: rows, skipped };
      }),
    );
  }

  /**
   * สั่งพิมพ์สติกเกอร์ QR แล้ว (หน้าสติกเกอร์เรียกตอนกดพิมพ์) · ใช้ติ๊กขั้นเตรียมร้าน
   * รถร้านอื่นมองไม่เห็นใต้ RLS → ไม่ถูกนับ · ออก QR ใหม่แล้วฐานข้อมูลล้างเวลาพิมพ์เอง
   */
  @Post('assets/qr-printed')
  @HttpCode(200)
  @Roles('owner', 'manager')
  async qrPrinted(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { items } = parse(printedBody, body);
    const pairs = sql.join(
      items.map((i) => sql`(${i.id}::uuid, ${i.qrToken}::text)`),
      sql`, `,
    );
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const rows = (
          await tx.execute<{ code: string }>(sql`
            update assets set qr_printed_at = now()
            from (values ${pairs}) as v(id, token)
            where assets.id = v.id and assets.qr_token = v.token and assets.status <> 'retired'
            returning assets.code`)
        ).rows;
        if (rows.length) await audit(tx, a, { action: 'asset.qr_printed', entityType: 'asset', entityId: null, after: { count: rows.length, codes: rows.map((r) => r.code) } });
        return { marked: rows.length };
      }),
    );
  }

  /**
   * รหัสที่ใช้ไปแล้วของรหัสนำหน้าของประเภทนี้ (ทั้งร้าน รวมรถที่ปลดระวาง)
   * หน้าเพิ่มหลายคันใช้คำนวณรหัสตัวอย่างให้ตรงกับที่ระบบจะตั้งจริง
   */
  @Get('asset-types/:id/codes')
  async typeCodes(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [t] = await tx.select({ prefix: assetTypes.codePrefix }).from(assetTypes).where(eq(assetTypes.id, id));
      if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const prefix = t.prefix ?? '';
      return { prefix, codes: await codesWithPrefix(tx, prefix) };
    });
  }

  @Patch('assets/:id')
  async patch(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { modelId, newModel: nm, ...input } = parse(assetPatch, body);
    if (!Object.keys(input).length && modelId === undefined && !nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    if (modelId && nm) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    if (input.coverMediaId !== undefined && a.role !== 'owner' && a.role !== 'manager') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ล็อกคันนี้ก่อน (เดียวกับปล่อยเช่า/ยืนยันคำขอจอง) · ไม่ให้เปลี่ยนสถานะระหว่างมีคนกำลังปล่อยเช่า
        await lockAssets(tx, [id]);
        const [before] = await tx.select().from(assets).where(eq(assets.id, id));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // สี: เลือกจากรายการกลาง · ส่งค่าเดิมนอกรายการกลับมา (พิมพ์ไว้ก่อนมีรายการ) ได้ · ว่าง = ล้าง (ADR 0004)
        if (input.color && input.color !== before.color && !isVehicleColor(input.color))
          throw new AppError(HttpStatus.BAD_REQUEST, 'color_invalid', { fields: [{ path: 'color', message: 'color_invalid' }] });
        // เปิดรถที่ปลดระวางกลับมา ต้องเป็นประเภทที่ยังไม่เก็บเข้ากรุ
        if (before.status === 'retired' && input.status && input.status !== 'retired') await assertTypesActive(tx, [before.assetTypeId]);
        if (input.status && input.status !== 'available' && input.status !== before.status) {
          const [inUse] = await tx
            .select({ id: rentalItems.id })
            .from(rentalItems)
            .where(and(eq(rentalItems.assetId, id), isNull(rentalItems.releasedAt)))
            .limit(1);
          if (inUse) throw new AppError(HttpStatus.CONFLICT, 'asset_in_use');
          if (input.status === 'retired') {
            const booked = await tx.execute<{ code: string }>(sql`
              select b.code from booking_items bi join bookings b on b.id = bi.booking_id
              where bi.asset_id = ${id} and bi.active and upper(bi.during) > now() limit 1`);
            const bk = booked.rows[0];
            if (bk) throw new AppError(HttpStatus.CONFLICT, 'asset_booked', { bookingCode: bk.code });
          }
        }
        // รุ่น: ส่งรุ่นเดิมกลับมา = ไม่เปลี่ยน · null = ล้าง · ขอเพิ่มรุ่น = ผูกคำขอ
        const model =
          modelId === null
            ? { modelId: null, model: null, modelRequestId: null }
            : modelId === before.modelId && !nm
              ? undefined
              : await resolveModel(tx, a, modelId ?? undefined, nm);
        const { coverMediaId, ...fields } = input;
        const rest = { ...fields, ...(model ?? {}) };
        const set = { ...rest, ...(coverMediaId === null ? { coverMediaId: null } : {}) };
        // ส่งแต่รุ่นเดิมกลับมา = ไม่มีอะไรเปลี่ยน
        if (!Object.keys(set).length) return before;
        const [row] = await tx.update(assets).set(set).where(eq(assets.id, id)).returning();
        if (coverMediaId === null && before.coverMediaId) {
          await retireCover(tx, before.coverMediaId);
          await audit(tx, a, { action: 'asset.cover_removed', entityType: 'asset', entityId: id, before: { coverMediaId: before.coverMediaId } });
        }
        if (Object.keys(rest).length) {
          await audit(tx, a, {
            action: 'asset.updated',
            entityType: 'asset',
            entityId: id,
            // ค่าเดิมของทุกช่องที่เปลี่ยน (เช่น จุดสังเกตที่ถูกลบ · ใช้ตรวจข้อโต้แย้งเรื่องสภาพรถ)
            before: { status: before.status, odometer: before.odometer, pricePerDay: before.pricePerDay, ...Object.fromEntries(Object.keys(rest).map((k) => [k, (before as Record<string, unknown>)[k] ?? null])) },
            after: rest,
          });
        }
        if (await settleRequest(tx, 'assets', [id], model?.modelRequestId)) return (await tx.select().from(assets).where(eq(assets.id, id)))[0];
        return row;
      }),
    );
  }

  /** หา "คัน" จาก QR บนสติกเกอร์ (พนักงานสแกน) · token ของร้านอื่นมองไม่เห็นใต้ RLS → 404 */
  @Get('assets/by-qr/:token')
  async byQr(@Auth() a: AuthCtx, @Param('token') token: string) {
    const t = qrToken.safeParse(token);
    if (!t.success) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return withTenant(this.db, a, async (tx) => {
      const [row] = await tx.select({ assetId: assets.id, code: assets.code }).from(assets).where(eq(assets.qrToken, t.data));
      if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      return row;
    });
  }

  /** ออก QR ใหม่ (สติกเกอร์หาย/ถูกแกะ) · token เดิมใช้ไม่ได้ทันที */
  @Post('assets/:id/qr-token/rotate')
  @HttpCode(200)
  @Roles('owner', 'manager')
  async rotateQr(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [row] = await tx
          .update(assets)
          .set({ qrToken: sql`replace(gen_random_uuid()::text, '-', '')` })
          .where(eq(assets.id, id))
          .returning({ id: assets.id, code: assets.code, qrToken: assets.qrToken });
        if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // ไม่เก็บ token ในประวัติ (ใครอ่านประวัติได้ก็จะได้ลิงก์ของสติกเกอร์ไปด้วย)
        await audit(tx, a, { action: 'asset.qr_rotated', entityType: 'asset', entityId: id, after: { code: row.code } });
        return { assetId: row.id, code: row.code, qrToken: row.qrToken };
      }),
    );
  }

  /** ป๊อปอัปรายละเอียดรถ 1 คัน (canvas หน้า 9) */
  @Get('assets/:id/detail')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [row] = await tx
        .select({ asset: assets, type: assetTypes })
        .from(assets)
        .innerJoin(assetTypes, eq(assetTypes.id, assets.assetTypeId))
        .where(eq(assets.id, id));
      if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const { asset: x, type: t } = row;

      // สัญญาที่คันนี้อยู่ตอนนี้ (ยังไม่คืน)
      const [cur] = await tx
        .select({ id: rentals.id, startAt: rentals.startAt, dueAt: rentals.dueAt, releasedAt: rentals.releasedAt, customerName: customers.fullName, room: stayRoomSql, pricePerDay: rentalItems.pricePerDay })
        .from(rentalItems)
        .innerJoin(rentals, eq(rentals.id, rentalItems.rentalId))
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(and(eq(rentalItems.assetId, id), isNull(rentalItems.releasedAt)))
        .limit(1);
      let currentRental = null;
      if (cur) {
        const s = await settingsOf(tx, a.orgId);
        const fee = lateFee({ perDay: cur.pricePerDay, maxDays: null }, cur.dueAt, new Date(), { graceMinutes: s.lateGraceMinutes, halfDayUntilMinutes: s.lateHalfDayUntilMinutes });
        currentRental = { id: cur.id, customerName: cur.customerName, room: cur.room, startAt: cur.startAt, dueAt: cur.dueAt, lateFeeSoFar: fee, released: cur.releasedAt !== null };
      }

      // คำขอจองที่ยืนยันแล้วและกำหนดคันนี้ไว้ (ครั้งถัดไป)
      const [next] = await tx
        .select({ id: bookings.id, code: bookings.code, pickupAt: bookings.pickupAt, fullName: bookings.fullName })
        .from(bookingItems)
        .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
        .where(and(eq(bookingItems.assetId, id), eq(bookingItems.active, true), sql`upper(booking_items.during) > now()`))
        .orderBy(asc(bookings.pickupAt))
        .limit(1);

      // สัญญาล่าสุดของคันนี้ (ใช้ทั้งประวัติ + รูปตอนรับคืนครั้งล่าสุด + ค่าเสียหาย)
      const history = await tx
        .select({
          rentalId: rentals.id,
          customerName: customers.fullName,
          startAt: rentals.startAt,
          returnedAt: rentals.returnedAt,
          status: rentals.status,
          lateFee: sql<number>`(select coalesce(sum(l.amount), 0) from bill_lines l where l.rental_id = ${rentals.id} and l.kind = 'late_fee')`.mapWith(Number),
        })
        .from(rentalItems)
        .innerJoin(rentals, eq(rentals.id, rentalItems.rentalId))
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(eq(rentalItems.assetId, id))
        .orderBy(desc(rentals.startAt))
        .limit(3);

      const [lastReturn] = await tx
        .select({ rentalId: rentals.id, returnedAt: rentals.returnedAt, by: users.displayName })
        .from(rentalItems)
        .innerJoin(rentals, eq(rentals.id, rentalItems.rentalId))
        .leftJoin(users, eq(users.id, rentals.returnedBy))
        .where(and(eq(rentalItems.assetId, id), eq(rentals.status, 'returned')))
        .orderBy(desc(rentals.returnedAt))
        .limit(1);
      const lastReturnPhotos = lastReturn
        ? (
            await tx
              .select({ mediaId: media.id, slot: media.slot, takenAt: media.createdAt, takenByName: users.displayName })
              .from(media)
              .innerJoin(users, eq(users.id, media.createdBy))
              .where(
                and(
                  eq(media.rentalId, lastReturn.rentalId),
                  eq(media.kind, 'vehicle_photo'),
                  eq(media.stage, 'return'),
                  isNull(media.deletedAt),
                  // สัญญาหลายคัน: รูปที่ระบุคันอื่นไม่เอา
                  sql`(${media.assetId} is null or ${media.assetId} = ${id})`,
                ),
              )
              .orderBy(asc(media.createdAt))
          )
        : [];

      // ค่าเสียหายในสัญญาที่มีคันนี้ (ค่าเสียหายผูกกับสัญญา ไม่ใช่รายคัน)
      const damage = await tx.execute<{ description: string; amount: string; at: Date; rental_id: string }>(sql`
        select l.description, l.amount, l.created_at as at, l.rental_id from bill_lines l
        where l.kind = 'damage' and l.rental_id in (select ri.rental_id from rental_items ri where ri.asset_id = ${id})
        order by l.created_at desc limit 3`);

      const remainingKm = x.nextServiceOdometer !== null && x.odometer !== null ? x.nextServiceOdometer - x.odometer : null;
      return {
        asset: {
          id: x.id,
          code: x.code,
          typeId: t.id,
          typeName: t.name,
          publicName: t.publicName,
          tracking: t.tracking,
          model: x.model,
          plate: x.plate,
          color: x.color,
          odometer: x.odometer,
          status: x.status,
          pricePerDay: x.pricePerDay ?? t.pricePerDay,
          ownPrice: x.pricePerDay !== null,
          notes: x.notes,
          marks: x.marks,
          coverMediaId: x.coverMediaId ?? t.coverMediaId,
          ownCover: x.coverMediaId !== null,
          qrToken: x.qrToken,
          insuranceExpiresOn: x.insuranceExpiresOn,
          taxExpiresOn: x.taxExpiresOn,
        },
        state: boardState(x.status, cur?.dueAt ?? null),
        currentRental,
        nextBooking: next ?? null,
        service: { intervalKm: t.serviceIntervalKm, nextServiceOdometer: x.nextServiceOdometer, remainingKm },
        lastReturnAt: lastReturn?.returnedAt ?? null,
        lastReturnByName: lastReturn?.by ?? null,
        lastReturnRentalId: lastReturn?.rentalId ?? null,
        lastReturnPhotos,
        damage: damage.rows.map((d) => ({ description: d.description, amount: Number(d.amount), at: new Date(d.at), rentalId: d.rental_id })),
        history,
      };
    });
  }

  /**
   * รายละเอียดประเภท (ใช้กับของนับจำนวน เช่น ตีนกบ) · ต่อไซส์:
   * out = ออกไปแล้ว · booked = คำขอจองที่ยืนยันแล้วกันไว้ (ยอดสูงสุดที่ทับกันใน BOOKED_WINDOW_DAYS วันข้างหน้า)
   * available = quantity − out − booked (ไม่ติดลบ)
   */
  @Get('asset-types/:id/detail')
  async typeDetail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [t] = await tx.select().from(assetTypes).where(eq(assetTypes.id, id));
      if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const variants = await tx.select().from(assetVariants).where(eq(assetVariants.assetTypeId, id)).orderBy(asc(assetVariants.createdAt));
      const vids = variants.map((v) => v.id);
      const out = vids.length
        ? await tx
            .select({ variantId: rentalItems.variantId, n: sql<number>`sum(${rentalItems.quantity})::int` })
            .from(rentalItems)
            .where(and(inArray(rentalItems.variantId, vids), isNull(rentalItems.releasedAt)))
            .groupBy(rentalItems.variantId)
        : [];
      const outBy = new Map(out.map((o) => [o.variantId, o.n]));
      const booked = await bookedPeak(tx, vids, BOOKED_WINDOW_DAYS);
      const [units] = await tx.select({ n: sql<number>`count(*)::int` }).from(assets).where(and(eq(assets.assetTypeId, id), sql`${assets.status} <> 'retired'`));
      return {
        type: {
          id: t.id,
          name: t.name,
          publicName: t.publicName,
          tracking: t.tracking,
          codePrefix: t.codePrefix,
          pricePerDay: t.pricePerDay,
          deposit: t.deposit,
          serviceIntervalKm: t.serviceIntervalKm,
          coverMediaId: t.coverMediaId,
          archivedAt: t.archivedAt,
          unitCount: units?.n ?? 0,
        },
        bookedWindowDays: BOOKED_WINDOW_DAYS,
        variants: variants.map((v) => {
          const o = outBy.get(v.id) ?? 0;
          const b = booked.get(v.id) ?? 0;
          return { id: v.id, label: v.label, quantity: v.quantity, out: o, booked: b, available: Math.max(0, v.quantity - o - b) };
        }),
      };
    });
  }
}

/** ช่วงที่นับคำขอจองที่กันของไว้ (หน้ารายละเอียดของนับจำนวน) */
const BOOKED_WINDOW_DAYS = 7;

/**
 * ยอดที่คำขอจองยืนยันแล้วกันไว้ต่อไซส์ = ยอดสูงสุดที่ทับกัน ณ จุดใดจุดหนึ่งในช่วง [now, now + days)
 * (วิธีเดียวกับการตรวจ stock_below_out ตอนปรับสต็อก แต่จำกัดช่วงเวลา)
 */
async function bookedPeak(tx: Tx, variantIds: string[], days: number): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const r = await tx.execute<{ variant_id: string; n: string }>(sql`
    select b1.variant_id, max((select sum(b2.quantity) from booking_items b2
             where b2.variant_id = b1.variant_id and b2.active
               and b2.during @> greatest(lower(b1.during), now()))) as n
    from booking_items b1
    where b1.variant_id in ${sql.raw(`(${variantIds.map((v) => `'${v}'`).join(',')})`)} and b1.active
      and b1.during && tstzrange(now(), now() + make_interval(days => ${days}::int))
    group by b1.variant_id`);
  return new Map(r.rows.map((x) => [x.variant_id, Number(x.n ?? 0)]));
}

/** รหัสถัดไปของประเภท เช่น มี C-01..C-12 → C-13 */
async function nextCode(tx: Tx, prefix: string): Promise<string> {
  return nextCodes(await codesWithPrefix(tx, prefix), prefix, 1)[0]!;
}

/** รหัสของรถทั้งร้าน (รวมปลดระวาง) ที่ขึ้นต้นด้วยรหัสนำหน้า · รหัสไม่ซ้ำทั้งร้าน (assets_org_code_key) แม้คนละประเภท */
async function codesWithPrefix(tx: Tx, prefix: string): Promise<string[]> {
  const rows = await tx.select({ code: assets.code }).from(assets).where(sql`upper(${assets.code}) like ${prefix.toUpperCase().replace(/[\\%_]/g, '\\$&') + '%'}`);
  return rows.map((r) => r.code);
}

/**
 * ผูกคำขอเพิ่มรุ่นที่ "รอตรวจ" ตอนอ่าน แต่ทีมงานตัดสินเสร็จก่อนแถวนี้ถูกบันทึก (platform.model_request_resolve แก้เฉพาะแถวที่มีอยู่ตอนนั้น)
 * → แก้แถวที่เพิ่งเพิ่มให้ชี้รุ่นจริงเอง · ล็อกของ FK (key share) กันลำดับอีกทาง: ถ้าเราบันทึกก่อน ทีมงานรอจนเรา commit แล้วแก้ให้เอง
 * คืน true = มีการแก้
 */
async function settleRequest(tx: Tx, table: 'assets' | 'asset_types', ids: string[], requestId: string | null | undefined): Promise<boolean> {
  if (!requestId || !ids.length) return false;
  const [r] = await tx
    .select({ status: vehicleModelRequests.status, modelId: vehicleModelRequests.resolvedModelId })
    .from(vehicleModelRequests)
    .where(eq(vehicleModelRequests.id, requestId));
  if (!r || (r.status !== 'approved' && r.status !== 'matched') || !r.modelId) return false;
  if (table === 'asset_types') {
    await tx.update(assetTypes).set({ modelId: r.modelId, modelRequestId: null }).where(and(inArray(assetTypes.id, ids), eq(assetTypes.modelRequestId, requestId)));
    return true;
  }
  const m = (await tx.execute<{ model: string }>(sql`select model from app.vehicle_catalog() where model_id = ${r.modelId}`)).rows[0];
  await tx
    .update(assets)
    .set({ modelId: r.modelId, ...(m ? { model: m.model } : {}), modelRequestId: null })
    .where(and(inArray(assets.id, ids), eq(assets.modelRequestId, requestId)));
  return true;
}

/**
 * ไม่ได้เลือกรุ่นมา → ใช้รุ่นของประเภท (ประเภทที่เลือกรุ่นไว้ / ขอเพิ่มรุ่นไว้) · ประเภทตั้งชื่อเอง = ไม่มีรุ่น
 */
async function typeModel(tx: Tx, t: { modelId: string | null; modelRequestId: string | null }): Promise<{ model: string | null; modelId: string | null; modelRequestId: string | null } | undefined> {
  if (t.modelId) {
    const m = (await tx.execute<{ model: string }>(sql`select model from app.vehicle_catalog() where model_id = ${t.modelId}`)).rows[0];
    // รุ่นถูกทีมงานปิดใช้ = ไม่เติม (ร้านเลือกรุ่นเองได้)
    return m ? { model: m.model, modelId: t.modelId, modelRequestId: null } : undefined;
  }
  if (t.modelRequestId) {
    const [r] = await tx
      .select({ modelName: vehicleModelRequests.modelName })
      .from(vehicleModelRequests)
      .where(and(eq(vehicleModelRequests.id, t.modelRequestId), eq(vehicleModelRequests.status, 'pending')));
    return r ? { model: r.modelName, modelId: null, modelRequestId: t.modelRequestId } : undefined;
  }
  return undefined;
}

/**
 * รุ่นของรถจากข้อมูลหลัก หรือคำขอเพิ่มรุ่น (ADR 0004 ขั้น 2)
 * คืนค่าที่จะเขียนลง assets: model (ชื่อที่แสดง) · modelId · modelRequestId
 */
async function resolveModel(
  tx: Tx,
  a: AuthCtx,
  modelId: string | undefined,
  nm: z.infer<typeof newModel> | undefined,
): Promise<{ model: string | null; modelId: string | null; modelRequestId: string | null } | undefined> {
  if (modelId) {
    const m = (await tx.execute<{ model: string }>(sql`select model from app.vehicle_catalog() where model_id = ${modelId}`)).rows[0];
    if (!m) throw new AppError(HttpStatus.BAD_REQUEST, 'model_not_found', { fields: [{ path: 'modelId', message: 'model_not_found' }] });
    return { model: m.model, modelId, modelRequestId: null };
  }
  if (!nm) return undefined;
  if (nm.brandId) {
    const b = (await tx.execute<{ brand_id: string }>(sql`select brand_id from app.vehicle_brands() where brand_id = ${nm.brandId}`)).rows[0];
    if (!b) throw new AppError(HttpStatus.BAD_REQUEST, 'brand_not_found', { fields: [{ path: 'newModel.brandId', message: 'brand_not_found' }] });
  }
  // ร้านเดียวกันขอรุ่นเดิมซ้ำ (ยังรอตรวจ) = ใช้คำขอเดิม · ทีมงานไม่ต้องตัดสินซ้ำหลายรายการ
  // unique index vehicle_model_requests_pending_uniq กันกดพร้อมกัน 2 เครื่อง (คีย์เดียวกับที่ค้นตรงนี้)
  const findDup = async () =>
    (
      await tx
        .select({ id: vehicleModelRequests.id })
        .from(vehicleModelRequests)
        .where(
          and(
            eq(vehicleModelRequests.status, 'pending'),
            sql`coalesce(${vehicleModelRequests.brandId}::text, lower(btrim(${vehicleModelRequests.brandName})), '') = ${nm.brandId ?? nm.brandName!.trim().toLowerCase()}`,
            sql`lower(btrim(${vehicleModelRequests.modelName})) = ${nm.name.trim().toLowerCase()}`,
          ),
        )
        .limit(1)
    )[0]?.id;
  const dup = await findDup();
  if (dup) return { model: nm.name, modelId: null, modelRequestId: dup };
  const [ins] = await tx
    .insert(vehicleModelRequests)
    .values({ orgId: a.orgId, brandId: nm.brandId ?? null, brandName: nm.brandId ? null : nm.brandName!, modelName: nm.name, note: nm.note ?? null, requestedBy: a.userId })
    .onConflictDoNothing()
    .returning({ id: vehicleModelRequests.id });
  if (!ins) {
    const raced = await findDup();
    if (!raced) throw new AppError(HttpStatus.CONFLICT, 'conflict');
    return { model: nm.name, modelId: null, modelRequestId: raced };
  }
  await audit(tx, a, { action: 'vehicle_model.requested', entityType: 'vehicle_model_request', entityId: ins.id, after: nm });
  return { model: nm.name, modelId: null, modelRequestId: ins.id };
}
