import { Body, Controller, Get, HttpStatus, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { VEHICLE_CATEGORIES, vehicleBrands, vehicleModels, type Db } from '@rental/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const category = z.enum(VEHICLE_CATEGORIES);
const ccClass = z.number().int().min(30).max(2500).nullable();
const brandBody = z.object({ name: z.string().trim().min(1).max(40) });
const modelBody = z.object({
  brandId: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  category,
  ccClass: ccClass.optional(),
  discontinued: z.boolean().optional(),
});
const modelPatch = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  category: category.optional(),
  ccClass: ccClass.optional(),
  discontinued: z.boolean().optional(),
  active: z.boolean().optional(),
});
const listReq = z.object({ status: z.enum(['pending', 'approved', 'matched', 'rejected']).optional() });
const resolveBody = z.discriminatedUnion('action', [
  /** เพิ่มเป็นรุ่นใหม่ (แบรนด์ที่ร้านพิมพ์ใหม่ = สร้างแบรนด์ด้วย) */
  /** brandId: ทีมงานเลือกแบรนด์เอง (จำเป็นเมื่อคำขอไม่รู้แบรนด์ เช่น ย้ายจากข้อมูลเดิม · หรือร้านเลือกแบรนด์ผิด) */
  z.object({ action: z.literal('approve'), name: z.string().trim().min(1).max(60), category, ccClass: ccClass.optional(), brandId: z.string().uuid().optional() }),
  /** จับคู่กับรุ่นที่มีอยู่ */
  z.object({ action: z.literal('match'), modelId: z.string().uuid() }),
  /** ไม่เพิ่ม · ร้านเลือกรุ่นใหม่เอง */
  z.object({ action: z.literal('reject') }),
]);

/** แบรนด์/รุ่นต้องมีอยู่และเปิดใช้ (ไม่อย่างนั้น FK/ฟังก์ชันจะตอบ 500) */
async function activeBrand(tx: Pick<Db, 'select'>, id: string) {
  const [b] = await tx.select({ id: vehicleBrands.id }).from(vehicleBrands).where(and(eq(vehicleBrands.id, id), eq(vehicleBrands.active, true)));
  if (!b) throw new AppError(HttpStatus.BAD_REQUEST, 'brand_not_found');
}
async function activeModel(tx: Pick<Db, 'select'>, id: string) {
  const [m] = await tx.select({ id: vehicleModels.id }).from(vehicleModels).where(and(eq(vehicleModels.id, id), eq(vehicleModels.active, true)));
  if (!m) throw new AppError(HttpStatus.BAD_REQUEST, 'model_not_found');
}

type Req = { id: string; org_id: string; shop: string; brand_id: string | null; brand: string; model_name: string; note: string | null; status: string; resolved_model_id: string | null; requested_by: string; assets: number; created_at: string; resolved_at: string | null };

/**
 * ADR 0004 ขั้น 2 · ข้อมูลหลักรุ่นรถ (แอป ops › ข้อมูลหลัก) · ผู้ดูแล/ซัพพอร์ต
 * - เพิ่ม/แก้/ปิดใช้แบรนด์และรุ่น · ลบไม่ได้ (รถของร้านอ้างอิงอยู่)
 * - คิวคำขอเพิ่มรุ่นจากร้าน: เพิ่มเป็นรุ่นใหม่ / จับคู่กับรุ่นที่มี / ไม่เพิ่ม · รถของร้านที่ผูกคำขอชี้รุ่นจริงเอง
 * - ทุกการแก้ลงประวัติทีมงาน
 */
@Controller('v1/ops/master')
@UseGuards(OperatorGuard)
@OpsRoles('admin', 'support')
export class OpsMasterController {
  constructor(@Inject(PLATFORM_DB) private readonly pdb: Db | null) {}

  @Get('models')
  async models() {
    const db = requirePlatformDb(this.pdb);
    const brands = await db.select().from(vehicleBrands).orderBy(asc(vehicleBrands.sortOrder), asc(vehicleBrands.name));
    const models = await db.select().from(vehicleModels).orderBy(asc(vehicleModels.name));
    const usage = new Map(
      (await db.execute<{ model_id: string; shops: number; assets: number }>(sql`select * from platform.vehicle_model_usage()`)).rows.map((u) => [u.model_id, u]),
    );
    return {
      brands: brands.map((b) => ({ id: b.id, name: b.name, active: b.active })),
      models: models.map((m) => ({
        id: m.id,
        brandId: m.brandId,
        name: m.name,
        category: m.category,
        ccClass: m.ccClass,
        discontinued: m.discontinued,
        active: m.active,
        sourceUrl: m.sourceUrl,
        shops: usage.get(m.id)?.shops ?? 0,
        assets: usage.get(m.id)?.assets ?? 0,
      })),
    };
  }

  @Post('brands')
  async addBrand(@Ops() o: OpsCtx, @Body() body: unknown) {
    const db = requirePlatformDb(this.pdb);
    const input = parse(brandBody, body);
    return dbCall(() =>
      db.transaction(async (tx) => {
        const [b] = await tx.insert(vehicleBrands).values({ name: input.name }).returning();
        await opsAudit(tx, o, { action: 'master.brand_added', entityType: 'vehicle_brand', entityId: b!.id, detail: { name: input.name } });
        return { id: b!.id, name: b!.name, active: b!.active };
      }),
    );
  }

  @Post('models')
  async addModel(@Ops() o: OpsCtx, @Body() body: unknown) {
    const db = requirePlatformDb(this.pdb);
    const input = parse(modelBody, body);
    return dbCall(() =>
      db.transaction(async (tx) => {
        await activeBrand(tx, input.brandId);
        const [m] = await tx
          .insert(vehicleModels)
          .values({ brandId: input.brandId, name: input.name, category: input.category, ccClass: input.ccClass ?? null, discontinued: input.discontinued ?? false, createdBy: o.operatorId })
          .returning();
        await opsAudit(tx, o, { action: 'master.model_added', entityType: 'vehicle_model', entityId: m!.id, detail: input });
        return m;
      }),
    );
  }

  @Patch('models/:id')
  async patchModel(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = requirePlatformDb(this.pdb);
    const id = uuidParam(rawId);
    const input = parse(modelPatch, body);
    if (!Object.keys(input).length) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      db.transaction(async (tx) => {
        // ไม่ล็อกแถวรุ่นตรงนี้: platform.vehicle_model_rename ล็อกรถก่อนแล้วค่อยล็อกรุ่น (กลับลำดับ = deadlock กับร้านที่บันทึกรถ)
        const [before] = await tx.select().from(vehicleModels).where(eq(vehicleModels.id, id));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // เปลี่ยนชื่อรุ่น = ชื่อที่แสดงบนรถของทุกร้านเปลี่ยนตาม · ฟังก์ชันล็อกรถก่อนแก้ชื่อ (ลำดับเดียวกับร้านบันทึกรถ กัน deadlock)
        const { name, ...rest } = input;
        if (name !== undefined && name !== before.name) await tx.execute(sql`select platform.vehicle_model_rename(${id}, ${name})`);
        const [m] = Object.keys(rest).length
          ? await tx.update(vehicleModels).set(rest).where(eq(vehicleModels.id, id)).returning()
          : await tx.select().from(vehicleModels).where(eq(vehicleModels.id, id));
        await opsAudit(tx, o, {
          action: 'master.model_updated',
          entityType: 'vehicle_model',
          entityId: id,
          detail: { before: Object.fromEntries(Object.keys(input).map((k) => [k, (before as Record<string, unknown>)[k]])), after: input },
        });
        return m;
      }),
    );
  }

  @Get('requests')
  async requests(@Ops() o: OpsCtx, @Query() query: unknown) {
    const db = requirePlatformDb(this.pdb);
    const { status } = parse(listReq, query);
    const rows = (await db.execute<Req>(sql`select * from platform.model_requests(${status ?? null}, 300)`)).rows;
    await opsAudit(db, o, { action: 'master.requests_list', detail: { status: status ?? 'all', count: rows.length } });
    return {
      rows: rows.map((r) => ({
        id: r.id,
        orgId: r.org_id,
        shop: r.shop,
        brandId: r.brand_id,
        brand: r.brand,
        modelName: r.model_name,
        note: r.note,
        status: r.status,
        resolvedModelId: r.resolved_model_id,
        requestedBy: r.requested_by,
        assets: r.assets,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      })),
    };
  }

  @Post('requests/:id')
  async resolve(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = requirePlatformDb(this.pdb);
    const id = uuidParam(rawId);
    const input = parse(resolveBody, body);
    return dbCall(() =>
      db.transaction(async (tx) => {
        const req = (await tx.execute<Req>(sql`select * from platform.model_request_get(${id})`)).rows[0];
        if (!req) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (req.status !== 'pending') throw new AppError(HttpStatus.CONFLICT, 'already_resolved');
        let modelId: string | null = null;
        let approvedBrand: string | null = null;
        if (input.action === 'approve') {
          // แบรนด์ที่ร้านพิมพ์ใหม่: ใช้แบรนด์ชื่อเดียวกันถ้ามีแล้ว ไม่อย่างนั้นสร้าง
          let brandId = input.brandId ?? req.brand_id;
          // แบรนด์ที่ใช้ต้องยังเปิดใช้ (ไม่อย่างนั้นรุ่นใหม่ไปอยู่ใต้แบรนด์ที่ร้านมองไม่เห็น)
          if (brandId) await activeBrand(tx, brandId);
          if (!brandId) {
            // คำขอที่ย้ายจากข้อมูลเดิมอาจไม่รู้แบรนด์ · ทีมงานต้องเลือก
            if (!req.brand) throw new AppError(HttpStatus.BAD_REQUEST, 'brand_required');
            const [hit] = await tx
              .select({ id: vehicleBrands.id, active: vehicleBrands.active })
              .from(vehicleBrands)
              .where(sql`lower(${vehicleBrands.name}) = lower(${req.brand})`);
            // ชื่อตรงกับแบรนด์ที่ปิดใช้ = ให้ทีมงานเลือกแบรนด์เอง (ไม่สร้างชื่อซ้ำ)
            if (hit && !hit.active) throw new AppError(HttpStatus.BAD_REQUEST, 'brand_required');
            brandId = hit?.id ?? null;
            if (!brandId) {
              brandId = (await tx.insert(vehicleBrands).values({ name: req.brand }).returning({ id: vehicleBrands.id }))[0]!.id;
              await opsAudit(tx, o, { action: 'master.brand_added', entityType: 'vehicle_brand', entityId: brandId, detail: { name: req.brand, fromRequest: id } });
            }
          }
          approvedBrand = brandId;
          const [m] = await tx
            .insert(vehicleModels)
            .values({ brandId, name: input.name, category: input.category, ccClass: input.ccClass ?? null, createdBy: o.operatorId })
            .returning({ id: vehicleModels.id });
          modelId = m!.id;
        } else if (input.action === 'match') {
          await activeModel(tx, input.modelId);
          modelId = input.modelId;
        }
        const action = input.action === 'approve' ? 'approved' : input.action === 'match' ? 'matched' : 'rejected';
        const n = (await tx.execute<{ n: number | null }>(sql`select platform.model_request_resolve(${id}, ${o.operatorId}, ${action}, ${modelId}) as n`)).rows[0]?.n;
        if (n === null || n === undefined) throw new AppError(HttpStatus.CONFLICT, 'already_resolved');
        await opsAudit(tx, o, { action: `master.request_${action}`, orgId: req.org_id, entityType: 'vehicle_model_request', entityId: id, detail: { modelId, assets: n, ...(approvedBrand ? { brandId: approvedBrand } : {}) } });
        return { status: action, modelId, assets: n };
      }),
    );
  }
}
