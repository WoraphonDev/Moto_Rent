import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Logger, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { DAMAGE_NOTE_MIN, TEXT_MAX, USAGE_FEE_PER_RELEASE, allowedDepositMethods, cancelCharge, dueAt as computeDue, isHotelGuest, isRiskyTermsForStay, isValidPassportNo, lateFee, missingSlots, normalizePassportNo, rentalDaysCharge, type PartnerStay } from '@rental/core';
import { accommodations, assets, assetTypes, assetVariants, billLines, bills, bookingItems, bookings, customers, media, payLaterReasons, rentalExtensions, rentalItems, rentals, requestVoids, usageEvents, users, withTenant, type Db, type Tx } from '@rental/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { reasonFields, resolveReason } from '../common/reasons.js';
import { AppError, ODOMETER_MAX, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { addLine, baht, clientTime, emit, lockAssets, lockBill, lockRequestIds, openBillFor, settingsOf, settleIfZero } from './billing.js';
import { ensureShift } from '../owner/cash.js';
import { stayCheckoutSql, stayRoomSql } from './stay-sql.js';
import { assertTypesActive, typeIdsOfItems } from './type-lock.js';

const money = z.number().int().min(0).max(100_000_000);

const checkoutBody = z.object({
  /** id จากเครื่อง (uuid) · ส่งซ้ำได้ ไม่เกิดสัญญาซ้อน */
  id: z.string().uuid(),
  customerId: z.string().uuid(),
  days: z.number().int().min(1).max(365),
  startAt: z.string().datetime({ offset: true }).optional(),
  channel: z.enum(['walk_in', 'hotel', 'booking_page', 'marketplace']).default('walk_in'),
  paymentMode: z.enum(['at_checkout', 'pay_now']).default('at_checkout'),
  deposit: money.nullable().optional(),
  /** มัดจำ (ADR 0002): ยึดพาสปอร์ต / เงินสด / ไม่มี */
  depositMethod: z.enum(['passport', 'cash', 'none']).default('none'),
  passport: z
    .object({
      /** เลขพาสปอร์ตที่ยึดไว้: กติกาเดียวกับเลขพาสปอร์ตลูกค้า (ADR 0004) · เก็บแบบตัวใหญ่ไม่มีช่องว่าง */
      no: z.string().trim().max(30).refine(isValidPassportNo, 'doc_no_format').transform(normalizePassportNo),
      name: z.string().trim().min(1).max(120),
      drawerSlot: z.string().trim().min(1).max(12),
    })
    .optional(),
  notes: z.string().trim().max(500).optional(),
  /** Q2: เหตุผลเมื่อปล่อยคนนอกแบบไม่มัดจำ + จ่ายทีหลัง (ไม่บังคับ · ขึ้นหน้าภาพรวมร้าน) */
  termsReason: z.string().trim().max(300).optional(),
  /**
   * ที่พักของสัญญานี้ (ช่วง 2a) · เลือกจากรายการของร้าน (accommodationId) หรือพิมพ์ชื่อเอง (name)
   * ไม่ส่งมาเลย = เครื่องรุ่นเก่า → ใช้กฎเดิมจากเลขห้องของลูกค้า
   */
  stay: z
    .object({
      accommodationId: z.string().uuid().optional(),
      name: z.string().trim().max(80).optional(),
      room: z.string().trim().max(20).optional(),
      checkoutDate: z.string().date().optional(),
    })
    .optional(),
  /** เหตุผลจ่ายภายหลัง (ช่วง 2b) · เลือกจากรายการ หรือ "อื่นๆ" กรอกเอง · ใช้กับจ่ายภายหลังเท่านั้น */
  payLaterReasonId: z.string().uuid().optional(),
  payLaterReasonText: z.string().trim().min(1).max(200).optional(),
  /** มาจากคำขอจอง (เฟส 3) · รถที่คำขอนี้กันไว้ปล่อยได้ และคำขอเปลี่ยนเป็น "รับรถแล้ว" */
  bookingId: z.string().uuid().optional(),
  items: z
    .array(
      z.union([
        z.object({ assetId: z.string().uuid() }),
        z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(100) }),
      ]),
    )
    .min(1)
    .max(20),
});
const extendBody = z.object({
  days: z.number().int().min(1).max(60),
  /** id จากเครื่อง (สร้างครั้งเดียวต่อการกด) · คำตอบหายแล้วส่งซ้ำ = ได้ผลเดิม ไม่ต่อซ้ำ */
  requestId: z.string().uuid().optional(),
});
/** ปิดรหัสคำขอต่อเวลาที่เครื่องไม่รู้ผล (B1 หลัง Codex review · mock V1B1ExtendFix) */
const extendVoidBody = z.object({ requestId: z.string().uuid() });
const releaseBody = z.object({ releasedAt: z.string().datetime({ offset: true }).optional() });
const returnBody = z.object({
  returnedAt: z.string().datetime({ offset: true }).optional(),
  odometer: z.number().int().min(0).max(ODOMETER_MAX).optional(),
  /** แก้ค่าคืนช้าที่ระบบเสนอ ต้องใส่เหตุผล */
  lateFeeOverride: z.object({ amount: money, ...reasonFields }).optional(),
  fuel: money.optional(),
  damage: z.object({ amount: money, note: z.string().trim().min(DAMAGE_NOTE_MIN).max(TEXT_MAX.damageNote) }).optional(),
  /** ยืนยันว่าคืนพาสปอร์ต/มัดจำให้ลูกค้าคนนี้แล้ว (บังคับเมื่อสัญญามีมัดจำ) */
  depositReturned: z.boolean().optional(),
});
/** ADR 0004 ขั้น 4: เหตุผลจากรายการ (reasonId) หรือพิมพ์เอง */
const cancelBody = z.object(reasonFields);

type Item = z.infer<typeof checkoutBody>['items'][number];

/** สัญญาเช่า: ปล่อยเช่า · ต่อวัน · รับคืน · ยกเลิก (mock 1.03–1.06, 1.09) */
@Controller('v1/rentals')
@UseGuards(SessionGuard)
export class RentalsController {
  private readonly log = new Logger('RentalsController');
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post()
  async checkout(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(checkoutBody, body);
    try {
      return await this.checkoutIn(a, input);
    } catch (e) {
      // ลูกค้าติดธง "ไม่ให้เช่า": ธุรกรรมปล่อยเช่าถูกยกเลิก แต่การพยายามต้องอยู่ในประวัติ (รายงานความเสี่ยง ช่วง 2d)
      if (e instanceof AppError && (e.getResponse() as { error?: string }).error === 'customer_blocked') {
        // ส่งซ้ำคำขอเดิม (เลขสัญญาเดิมจากเครื่อง) รายงานนับครั้งเดียวตาม rentalId (พนักงานอ่านประวัติไม่ได้ จึงกันซ้ำที่รายงาน)
        await withTenant(this.db, a, (tx) =>
          audit(tx, a, { action: 'rental.blocked_customer', entityType: 'customer', entityId: input.customerId, after: { rentalId: input.id }, risk: 'risky' }),
        ).catch((err: unknown) => this.log.warn(`blocked-customer audit failed: ${err instanceof Error ? err.message : String(err)}`));
      }
      throw e;
    }
  }

  private async checkoutIn(a: AuthCtx, input: z.infer<typeof checkoutBody>) {
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ส่งซ้ำ (เน็ตหลุดแล้วส่งใหม่) → คืนสัญญาเดิม
        const [existing] = await tx.select({ id: rentals.id }).from(rentals).where(eq(rentals.id, input.id));
        if (existing) return this.detailIn(tx, input.id);

        const settings = await settingsOf(tx, a.orgId);
        if (settings.maxRentalDays !== null && input.days > settings.maxRentalDays) {
          throw new AppError(HttpStatus.BAD_REQUEST, 'too_many_days', { maxDays: settings.maxRentalDays });
        }
        if (input.depositMethod === 'passport' && !input.passport) throw new AppError(HttpStatus.BAD_REQUEST, 'passport_required');
        // ADR 0004 ขั้น 4: ร้านที่ตั้งช่องลิ้นชักแล้ว = ต้องเป็นช่องที่เปิดใช้ (ร้านที่ยังไม่ตั้ง = พิมพ์ได้เหมือนเดิม)
        if (input.depositMethod === 'passport' && input.passport) {
          const slot = input.passport.drawerSlot.toUpperCase();
          // นับเฉพาะช่องที่เปิดใช้ (ปิดหมดทุกช่อง = กลับไปพิมพ์เหมือนร้านที่ยังไม่ตั้ง)
          // ล็อกต่อช่อง (ล็อกเดียวกับตอนเจ้าของปิดช่อง) กันปิดช่องพร้อมกับใส่พาสปอร์ต · FOR SHARE ใช้ไม่ได้ (RLS ต้องผ่านนโยบายแก้ = เจ้าของเท่านั้น)
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`drawer-slot:${a.orgId}:${slot}`}, 0))`);
          const any = (await tx.execute(sql`select 1 from drawer_slots where active limit 1`)).rows.length > 0;
          const ok = any && (await tx.execute(sql`select 1 from drawer_slots where label = ${slot} and active`)).rows.length > 0;
          if (any && !ok) throw new AppError(HttpStatus.BAD_REQUEST, 'drawer_slot_unknown', { fields: [{ path: 'passport.drawerSlot', message: 'drawer_slot_unknown' }] });
        }
        if (input.depositMethod === 'cash' && !input.deposit) throw new AppError(HttpStatus.BAD_REQUEST, 'deposit_amount_required');
        const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId));
        if (!customer) throw new AppError(HttpStatus.NOT_FOUND, 'customer_not_found');
        if (customer.doNotRent) throw new AppError(HttpStatus.CONFLICT, 'customer_blocked', { reason: customer.doNotRentReason });
        // คนไทย (ยืนยันกลุ่มแล้ว): มัดจำได้แค่เงินสดหรือไม่มัดจำ · ไม่ยึดบัตรประชาชน/เอกสาร
        if (customer.kindConfirmed && !allowedDepositMethods(customer.kind as 'thai' | 'foreign').includes(input.depositMethod)) {
          throw new AppError(HttpStatus.BAD_REQUEST, 'deposit_method_not_allowed', { kind: customer.kind });
        }
        const stay = await this.resolveStay(tx, input, customer);
        const reason = await this.resolvePayLaterReason(tx, input);

        // เวลาที่กดจริงจากเครื่อง (โหมดออฟไลน์ส่งทีหลังแล้วเวลาไม่เลื่อน) · ย้อน/ล่วงหน้าเกินกำหนดถูกปฏิเสธ
        const { at: startAt, risky: timeSkew } = clientTime(input.startAt, a);
        const due = computeDue(startAt, input.days);

        // ลำดับล็อกเดียวกับการยืนยันคำขอจอง กัน deadlock: แถวคำขอจอง → ของรายชิ้น → ไซส์
        let booking: typeof bookings.$inferSelect | undefined;
        if (input.bookingId) {
          [booking] = await tx.select().from(bookings).where(eq(bookings.id, input.bookingId)).for('update');
          if (!booking) throw new AppError(HttpStatus.NOT_FOUND, 'booking_not_found');
          if (booking.status !== 'confirmed' && booking.status !== 'requested') throw new AppError(HttpStatus.CONFLICT, 'booking_closed', { status: booking.status });
          if (booking.customerId && booking.customerId !== customer.id) throw new AppError(HttpStatus.CONFLICT, 'booking_customer_mismatch');
        }
        await lockAssets(
          tx,
          input.items.map((it) => ('assetId' in it ? it.assetId : null)),
          input.items.map((it) => ('variantId' in it ? it.variantId : null)),
        );
        // ของประเภทที่เก็บเข้ากรุ ปล่อยเช่าไม่ได้ (ฟอร์มที่เปิดค้างไว้ก่อนเก็บ · Codex B2/B3 ข้อ 4)
        await assertTypesActive(
          tx,
          await typeIdsOfItems(
            tx,
            input.items.flatMap((it) => ('assetId' in it ? [it.assetId] : [])),
            input.items.flatMap((it) => ('variantId' in it ? [it.variantId] : [])),
          ),
        );
        const lines = await this.priceItems(tx, input.items, input.days, { start: startAt, end: due, bookingId: input.bookingId ?? null });
        // รถที่คำขอจองอื่นกันไว้ในช่วงที่ทับกัน ปล่อยไม่ได้ (คำขอของตัวเองปล่อยได้)
        const unitIds = lines.map((l) => l.assetId).filter((x): x is string => !!x);
        if (unitIds.length) {
          const held = await tx.execute<{ asset_id: string; code: string; booking_code: string }>(sql`
            select bi.asset_id, a.code, b.code as booking_code from booking_items bi
            join bookings b on b.id = bi.booking_id join assets a on a.id = bi.asset_id
            where bi.active and bi.asset_id in ${sql.raw(`(${unitIds.map((u) => `'${u}'`).join(',')})`)}
              and bi.during && tstzrange(${startAt.toISOString()}::timestamptz, ${due.toISOString()}::timestamptz)
              ${input.bookingId ? sql`and bi.booking_id <> ${input.bookingId}` : sql``}
            limit 1`);
          const h = held.rows[0];
          if (h) throw new AppError(HttpStatus.CONFLICT, 'asset_reserved', { code: h.code, bookingCode: h.booking_code });
        }

        const [saved] = await tx.insert(rentals).values({
          id: input.id,
          orgId: a.orgId,
          customerId: customer.id,
          channel: input.channel,
          paymentMode: input.paymentMode,
          deposit: input.depositMethod === 'passport' ? null : (input.deposit ?? null),
          depositMethod: input.depositMethod,
          passportNo: input.depositMethod === 'passport' ? input.passport!.no : null,
          passportName: input.depositMethod === 'passport' ? input.passport!.name : null,
          drawerSlot: input.depositMethod === 'passport' ? input.passport!.drawerSlot.toUpperCase() : null,
          // สิทธิ์คู่ค้าและชื่อที่พักฐานข้อมูลอ่านจากรายการจริงเอง (rentals_stay_guard)
          stayAccommodationId: stay.accommodationId,
          stayName: stay.name,
          stayRoom: stay.room,
          stayCheckoutDate: stay.checkoutDate,
          stayRecorded: true,
          payLaterReasonId: reason.id,
          payLaterReasonText: reason.text,
          notes: input.notes,
          startAt,
          dueAt: due,
          createdBy: a.userId,
          bookingId: booking?.id ?? null,
        }).returning({ stayPayLater: rentals.stayPayLater, stayNoDeposit: rentals.stayNoDeposit });
        // สิทธิ์คู่ค้าที่บันทึกจริง (ฐานข้อมูลอ่านจากที่พัก ณ ตอนบันทึก) · ใช้ตัดสินความเสี่ยง ไม่ใช่ค่าที่อ่านก่อนหน้า
        const savedPartner = saved && saved.stayPayLater !== null && saved.stayNoDeposit !== null ? { payLater: saved.stayPayLater, noDeposit: saved.stayNoDeposit } : null;
        await tx.insert(rentalItems).values(
          lines.map((l) => ({
            orgId: a.orgId,
            rentalId: input.id,
            assetTypeId: l.assetTypeId,
            assetId: l.assetId,
            variantId: l.variantId,
            quantity: l.quantity,
            pricePerDay: l.pricePerDay,
          })),
        );
        // มัดจำเงินสดเข้าลิ้นชัก = เข้ากะของคนที่รับ
        if (input.depositMethod === 'cash') await ensureShift(tx, a);
        const billId = await openBillFor(tx, a, customer.id);
        for (const l of lines) {
          await addLine(tx, a, { billId, rentalId: input.id, kind: l.isGear ? 'gear' : 'rental', description: `${l.label} · ${input.days} วัน`, amount: l.amount });
        }
        const riskyTerms = isRiskyTermsForStay(savedPartner, { paymentMode: input.paymentMode, depositMethod: input.depositMethod });
        await audit(tx, a, {
          action: 'rental.created',
          entityType: 'rental',
          entityId: input.id,
          after: {
            customer: customer.fullName,
            days: input.days,
            startAt,
            items: lines.map((l) => l.label),
            total: lines.reduce((s, l) => s + l.amount, 0),
            deposit: { method: input.depositMethod, amount: input.deposit ?? null, drawerSlot: input.passport?.drawerSlot ?? null },
            paymentMode: input.paymentMode,
            stay: { name: stay.name, room: stay.room, checkoutDate: stay.checkoutDate, partner: savedPartner, legacy: stay.legacy || undefined },
            ...(reason.label ? { payLaterReason: reason.label } : {}),
            ...(riskyTerms ? { riskyTerms: true } : {}),
          },
          // Q2: คนนอก + ไม่มัดจำ + จ่ายทีหลัง = รายการเสี่ยง (เหตุผลจากพนักงาน ถ้ามี)
          reason: riskyTerms ? (input.termsReason ?? null) : null,
          // เวลาเริ่มเช่าต่างจากเวลาเซิร์ฟเวอร์มาก = ลงย้อนหลัง/ล่วงหน้า · เจ้าของควรเห็น
          risk: timeSkew || riskyTerms ? 'risky' : 'normal',
        });
        if (booking) {
          await tx.update(bookingItems).set({ active: false }).where(eq(bookingItems.bookingId, booking.id));
          await tx
            .update(bookings)
            .set({ status: 'picked_up', rentalId: input.id, customerId: customer.id })
            .where(eq(bookings.id, booking.id));
          await audit(tx, a, { action: 'booking.picked_up', entityType: 'booking', entityId: booking.id, after: { rentalId: input.id } });
        }
        await emit(tx, a, 'rental.created', { rentalId: input.id, assetIds: lines.map((l) => l.assetId).filter(Boolean), dueAt: due.toISOString() });
        return this.detailIn(tx, input.id);
      }),
    );
  }

  @Get()
  async list(@Auth() a: AuthCtx, @Query('status') status?: string) {
    const st = status === 'returned' || status === 'cancelled' ? status : 'active';
    return withTenant(this.db, a, async (tx) => {
      const rows = await tx
        .select({
          id: rentals.id,
          status: rentals.status,
          startAt: rentals.startAt,
          dueAt: rentals.dueAt,
          returnedAt: rentals.returnedAt,
          // QA U4: null = รถยังไม่ออกจากร้าน · หน้าเว็บแสดง "ยังไม่ปล่อยรถ" แทน "รับคืน"
          releasedAt: rentals.releasedAt,
          customerId: customers.id,
          customerName: customers.fullName,
          hotelRoom: stayRoomSql,
          stayName: rentals.stayName,
          phone: customers.phone,
        })
        .from(rentals)
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(eq(rentals.status, st))
        .orderBy(st === 'active' ? asc(rentals.dueAt) : desc(rentals.returnedAt))
        .limit(200);
      const items = await this.itemsFor(tx, rows.map((r) => r.id));
      const now = Date.now();
      return rows.map((r) => ({ ...r, overdue: r.status === 'active' && r.dueAt.getTime() < now, items: items.get(r.id) ?? [] }));
    });
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    const d = await withTenant(this.db, a, (tx) => this.detailIn(tx, id));
    if (!a.customerModeRentalId) return d;
    // เครื่องที่ลูกค้าถือ (หน้าเซ็นสัญญา): ไม่ส่งข้อความที่พนักงานพิมพ์ภายในร้าน (เหตุผลจ่ายภายหลัง · หมายเหตุ · เหตุผลรายการในบิล) · ช่วง 6
    const { payLaterReasonLabel: _l, payLaterReasonText: _t, payLaterReasonId: _i, notes: _n, ...rest } = d;
    return { ...rest, lines: d.lines.map(({ reason: _r, ...line }) => line) };
  }

  /** ค่าที่ระบบเสนอก่อนกดรับคืน (หน้า 1.06 แสดงให้พนักงานเห็นก่อนยืนยัน) */
  @Get(':id/return-preview')
  async returnPreview(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Query('at') at?: string) {
    return withTenant(this.db, a, async (tx) => {
      const r = await this.activeRental(tx, id);
      const returnedAt = at ? new Date(at) : new Date();
      return { lateMinutes: Math.max(0, Math.floor((returnedAt.getTime() - r.dueAt.getTime()) / 60_000)), suggestedLateFee: await this.suggestLateFee(tx, a, r, returnedAt) };
    });
  }

  /**
   * กดปล่อยรถออกจริง (ADR 0002) · รถทุกคันในสัญญาต้องมีรูปครบ 5 มุม (หน้า ขวา ซ้าย หลัง ไมล์)
   * นับค่าบริการระบบ 6 บาท/คันที่จุดนี้ ในธุรกรรมเดียวกัน · ส่งซ้ำได้ ไม่นับซ้ำ
   */
  @Post(':id/release')
  @HttpCode(200)
  async release(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(releaseBody, body ?? {});
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const r = await this.activeRental(tx, id, true);
        if (r.releasedAt) return this.detailIn(tx, id);
        const { at: releasedAt, risky: timeSkew } = clientTime(input.releasedAt, a);
        const units = (await this.itemsFor(tx, [id])).get(id)?.filter((it) => it.assetId && !it.releasedAt) ?? [];
        const photos = await tx
          .select({ slot: media.slot, assetId: media.assetId })
          .from(media)
          .where(and(eq(media.rentalId, id), eq(media.kind, 'vehicle_photo'), eq(media.stage, 'checkout'), isNull(media.deletedAt)));
        // รูปที่ไม่ระบุคัน นับให้คันเดียวในสัญญาได้เท่านั้น
        const missing = units
          .map((u) => ({
            code: u.code,
            assetId: u.assetId,
            slots: missingSlots(photos.filter((p) => p.assetId === u.assetId || (p.assetId === null && units.length === 1)).map((p) => p.slot ?? '')),
          }))
          .filter((m) => m.slots.length);
        if (missing.length) throw new AppError(HttpStatus.CONFLICT, 'photos_missing', { missing });
        await tx.update(rentals).set({ releasedAt, releasedBy: a.userId }).where(eq(rentals.id, id));
        if (units.length) {
          await tx.insert(usageEvents).values(
            units.map((u) => ({ orgId: a.orgId, rentalId: id, assetId: u.assetId!, kind: 'release', amount: USAGE_FEE_PER_RELEASE, occurredAt: releasedAt, createdBy: a.userId })),
          );
        }
        await audit(tx, a, {
          action: 'rental.released',
          entityType: 'rental',
          entityId: id,
          after: { releasedAt, units: units.map((u) => u.code), photos: photos.length },
          risk: timeSkew ? 'risky' : 'normal',
        });
        await emit(tx, a, 'rental.released', { rentalId: id, assetIds: units.map((u) => u.assetId), releasedAt: releasedAt.toISOString() });
        return this.detailIn(tx, id);
      }),
    );
  }

  @Post(':id/extend')
  @HttpCode(200)
  async extend(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { days, requestId } = parse(extendBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ล็อกสัญญาก่อนตรวจรหัสคำขอ: สองคำขอรหัสเดียวกันมาพร้อมกัน คำขอหลังจะเห็นแถวของคำขอแรก
        const locked = await this.lockForExtension(tx, a.orgId, id, requestId);
        if (!locked) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (requestId) {
          const seen = await this.extensionByRequest(tx, requestId);
          if (seen) {
            if (seen.rentalId !== id) throw new AppError(HttpStatus.CONFLICT, 'request_id_reused');
            return this.detailIn(tx, id);
          }
          // เครื่องปิดรหัสนี้ไปแล้ว ("ยกเลิกคำขอนี้") → คำขอเดิมที่มาถึงทีหลังไม่ต่อ
          if (await this.extensionVoided(tx, requestId)) throw new AppError(HttpStatus.CONFLICT, 'request_voided');
        }
        const r = await this.activeRental(tx, id);
        const settings = await settingsOf(tx, a.orgId);
        const newDue = computeDue(r.dueAt, days);
        const totalDays = Math.round((newDue.getTime() - r.startAt.getTime()) / 86_400_000);
        if (settings.maxRentalDays !== null && totalDays > settings.maxRentalDays) {
          throw new AppError(HttpStatus.BAD_REQUEST, 'too_many_days', { maxDays: settings.maxRentalDays });
        }
        const items = (await this.itemsFor(tx, [id])).get(id) ?? [];
        // รถที่คำขอจองยืนยันไว้หลังวันคืนเดิม ต่อทับไม่ได้
        const unitIds = items.filter((it) => it.assetId && !it.releasedAt).map((it) => it.assetId!);
        await lockAssets(tx, unitIds);
        if (unitIds.length) {
          const held = await tx.execute<{ code: string; booking_code: string }>(sql`
            select a.code, b.code as booking_code from booking_items bi
            join bookings b on b.id = bi.booking_id join assets a on a.id = bi.asset_id
            where bi.active and bi.asset_id = any(${sql.raw(`array[${unitIds.map((u) => `'${u}'::uuid`).join(',')}]`)})
              and bi.during && tstzrange(${r.dueAt.toISOString()}::timestamptz, ${newDue.toISOString()}::timestamptz)
            limit 1`);
          const h = held.rows[0];
          if (h) throw new AppError(HttpStatus.CONFLICT, 'asset_reserved', { code: h.code, bookingCode: h.booking_code });
        }
        await tx.update(rentals).set({ dueAt: newDue }).where(eq(rentals.id, id));
        await tx.insert(rentalExtensions).values({ orgId: a.orgId, rentalId: id, requestId: requestId ?? randomUUID(), days, dueBefore: r.dueAt, dueAfter: newDue, createdBy: a.userId });
        const billId = await openBillFor(tx, a, r.customerId);
        for (const it of items) {
          await addLine(tx, a, {
            billId,
            rentalId: id,
            kind: 'extension',
            description: `ต่อ ${it.label} · ${days} วัน`,
            amount: rentalDaysCharge({ perDay: it.pricePerDay, maxDays: null }, days, it.quantity),
          });
        }
        await audit(tx, a, { action: 'rental.extended', entityType: 'rental', entityId: id, before: { dueAt: r.dueAt }, after: { dueAt: newDue, days } });
        await emit(tx, a, 'rental.extended', { rentalId: id, dueAt: newDue.toISOString() });
        return this.detailIn(tx, id);
      }),
    );
  }

  /**
   * ผลของคำขอต่อเวลาหนึ่งรหัส (เครื่องที่ไม่รู้ผลใช้ตรวจ) · ดูจากรหัส ไม่ใช่ดูว่าวันคืนเปลี่ยน
   * applied = ต่อแล้วด้วยรหัสนี้ · voided = ปิดรหัสแล้ว · unknown = ยังไม่ถึงระบบ
   * recent = การต่อเวลาล่าสุดของสัญญานี้ (ใคร กี่วัน) ไว้บอกว่าอีกเครื่องต่อไปแล้ว · ไม่ส่งรหัสของเครื่องอื่น
   */
  @Get(':id/extensions/:requestId')
  async extensionStatus(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Param('requestId', ParseUUIDPipe) requestId: string) {
    return withTenant(this.db, a, async (tx) => {
      const rental = await this.detailIn(tx, id);
      const seen = await this.extensionByRequest(tx, requestId);
      if (seen && seen.rentalId !== id) throw new AppError(HttpStatus.CONFLICT, 'request_id_reused');
      const recent = await tx
        .select({ days: rentalExtensions.days, dueBefore: rentalExtensions.dueBefore, dueAfter: rentalExtensions.dueAfter, by: users.displayName, createdAt: rentalExtensions.createdAt })
        .from(rentalExtensions)
        .innerJoin(users, eq(users.id, rentalExtensions.createdBy))
        .where(eq(rentalExtensions.rentalId, id))
        .orderBy(desc(rentalExtensions.createdAt))
        .limit(5);
      const status = seen ? 'applied' : (await this.extensionVoided(tx, requestId)) ? 'voided' : 'unknown';
      const extension = seen ? { days: seen.days, dueBefore: seen.dueBefore, dueAfter: seen.dueAfter, by: seen.by, createdAt: seen.createdAt } : null;
      return { status, extension, recent, rental };
    });
  }

  /**
   * ปิดรหัสคำขอต่อเวลาที่เครื่องไม่รู้ผล · ล็อกลำดับเดียวกับการต่อเวลา จึงได้ผลเดียวเสมอ:
   * ต่อไปแล้วด้วยรหัสนี้ = applied (ไม่ปิด) · ยังไม่มี = voided (คำขอเดิมไปถึงทีหลังได้ 409 request_voided)
   */
  @Post(':id/extend/void')
  @HttpCode(200)
  async voidExtendRequest(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { requestId } = parse(extendVoidBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const locked = await this.lockForExtension(tx, a.orgId, id, requestId);
        if (!locked) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const seen = await this.extensionByRequest(tx, requestId);
        if (seen && seen.rentalId !== id) throw new AppError(HttpStatus.CONFLICT, 'request_id_reused');
        if (seen) return { status: 'applied' as const, rental: await this.detailIn(tx, id) };
        const added = await tx
          .insert(requestVoids)
          .values({ orgId: a.orgId, kind: 'extension', requestId, targetId: id, createdBy: a.userId })
          .onConflictDoNothing()
          .returning({ id: requestVoids.id });
        if (added.length) await audit(tx, a, { action: 'rental.extend_request_voided', entityType: 'rental', entityId: id, after: { requestId } });
        return { status: 'voided' as const, rental: await this.detailIn(tx, id) };
      }),
    );
  }

  /**
   * ล็อกก่อนดูรหัสคำขอต่อเวลา · รหัส (advisory ต่อร้าน · ตัวพิมพ์เล็ก) ก่อน แล้วสัญญา (FOR UPDATE) ลำดับเดียวกันทุกทาง
   * รหัสเดียวกันกับสองสัญญาพร้อมกัน → อีกคำขอรอแล้วเห็นแถวแรก = request_id_reused (Codex ข้อ 4)
   */
  private async lockForExtension(tx: Tx, orgId: string, id: string, requestId: string | undefined) {
    await lockRequestIds(tx, orgId, 'extension', [requestId]);
    const [locked] = await tx.select({ id: rentals.id }).from(rentals).where(eq(rentals.id, id)).for('update');
    return locked ?? null;
  }

  private async extensionByRequest(tx: Tx, requestId: string) {
    const [row] = await tx
      .select({ rentalId: rentalExtensions.rentalId, days: rentalExtensions.days, dueBefore: rentalExtensions.dueBefore, dueAfter: rentalExtensions.dueAfter, by: users.displayName, createdAt: rentalExtensions.createdAt })
      .from(rentalExtensions)
      .innerJoin(users, eq(users.id, rentalExtensions.createdBy))
      .where(eq(rentalExtensions.requestId, requestId));
    return row ?? null;
  }

  private async extensionVoided(tx: Tx, requestId: string) {
    const [row] = await tx.select({ id: requestVoids.id }).from(requestVoids).where(and(eq(requestVoids.kind, 'extension'), eq(requestVoids.requestId, requestId)));
    return !!row;
  }

  @Post(':id/return')
  @HttpCode(200)
  async return(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(returnBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const r = await this.activeRental(tx, id, true);
        // ยังไม่กดปล่อย = รถยังไม่ออก ให้ยกเลิกแทน (กันข้ามการปล่อยเพื่อเลี่ยงรูป/ค่าบริการ)
        if (!r.releasedAt) throw new AppError(HttpStatus.CONFLICT, 'not_released');
        const holdsDeposit = r.depositMethod !== 'none' && !r.depositReturnedAt;
        if (holdsDeposit && !input.depositReturned) {
          throw new AppError(HttpStatus.BAD_REQUEST, 'deposit_return_required', { method: r.depositMethod, drawerSlot: r.drawerSlot });
        }
        // เวลาที่กดรับคืนจริง (ส่งจากเครื่อง) · ออฟไลน์ส่งทีหลังแล้วไม่โดนค่าคืนช้าเพิ่ม
        const { at: returnedAt, risky: timeSkew } = clientTime(input.returnedAt, a);
        if (returnedAt < r.startAt) throw new AppError(HttpStatus.BAD_REQUEST, 'returned_before_start');
        const suggested = await this.suggestLateFee(tx, a, r, returnedAt);
        const charged = input.lateFeeOverride ? input.lateFeeOverride.amount : suggested;

        await tx
          .update(rentals)
          .set({ status: 'returned', returnedAt, returnedBy: a.userId, ...(holdsDeposit ? { depositReturnedAt: sql`now()`, depositReturnedBy: a.userId } : {}) })
          .where(eq(rentals.id, id));
        // คืนมัดจำเงินสดออกจากลิ้นชัก = ออกจากกะของคนที่คืน
        if (holdsDeposit && r.depositMethod === 'cash') await ensureShift(tx, a);
        const items = await tx.update(rentalItems).set({ releasedAt: returnedAt }).where(and(eq(rentalItems.rentalId, id), isNull(rentalItems.releasedAt))).returning();
        const unitIds = items.map((i) => i.assetId).filter((x): x is string => !!x);
        if (input.odometer !== undefined && unitIds.length === 1) {
          await tx.update(assets).set({ odometer: input.odometer }).where(eq(assets.id, unitIds[0]!));
        }

        const billId = await openBillFor(tx, a, r.customerId);
        // ADR 0004 ขั้น 4: เหตุผลแก้ค่าคืนช้า (รายการของร้าน / พิมพ์เอง)
        const lateReason = input.lateFeeOverride ? await resolveReason(tx, 'late_fee', input.lateFeeOverride) : { text: null, reasonId: null };
        if (charged > 0) {
          const late = Math.max(0, Math.floor((returnedAt.getTime() - r.dueAt.getTime()) / 60_000));
          await addLine(tx, a, {
            billId,
            rentalId: id,
            kind: 'late_fee',
            description: `คืนช้า ${Math.floor(late / 60)}:${String(late % 60).padStart(2, '0')} ชม.`,
            amount: charged,
            reason: lateReason.text,
          });
        }
        if (input.fuel) await addLine(tx, a, { billId, rentalId: id, kind: 'fuel', description: 'ค่าน้ำมัน', amount: input.fuel });
        if (input.damage && input.damage.amount > 0) {
          await addLine(tx, a, { billId, rentalId: id, kind: 'damage', description: `ค่าเสียหาย: ${oneLine(input.damage.note, 80)}`, amount: input.damage.amount, reason: input.damage.note });
        }
        await audit(tx, a, {
          action: 'rental.returned',
          entityType: 'rental',
          entityId: id,
          after: {
            returnedAt,
            lateFee: charged,
            suggestedLateFee: suggested,
            fuel: input.fuel ?? 0,
            damage: input.damage?.amount ?? 0,
            depositReturned: holdsDeposit ? { method: r.depositMethod, amount: r.deposit, drawerSlot: r.drawerSlot } : null,
            ...(lateReason.reasonId ? { reasonId: lateReason.reasonId } : {}),
          },
          reason: lateReason.text,
          // ลดค่าคืนช้าต่ำกว่าที่ระบบคิด = รายการเสี่ยง (เจ้าของเห็นในประวัติ)
          // หรือเวลาคืนต่างจากเวลาเซิร์ฟเวอร์มาก (ลงย้อนหลังเลี่ยงค่าคืนช้าได้)
          risk: (input.lateFeeOverride && input.lateFeeOverride.amount < suggested) || timeSkew ? 'risky' : 'normal',
        });
        await emit(tx, a, 'rental.returned', { rentalId: id, assetIds: unitIds });
        return this.detailIn(tx, id);
      }),
    );
  }

  /**
   * ยกเลิกสัญญา (ADR 0002)
   * - ยังไม่กดปล่อย: ใครก็ยกเลิกได้ ไม่คิดค่าบริการ
   * - ภายใน 15 นาทีหลังกดปล่อย: ใครก็ยกเลิกได้ ค่าบริการคืน · บันทึกเป็นรายการเสี่ยงและแจ้งเจ้าของทุกครั้ง
   * - เลย 15 นาที: เจ้าของเท่านั้น ค่าบริการยังอยู่
   * มัดจำที่ยังไม่คืน ถือว่าคืนตอนยกเลิก
   */
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(cancelBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const { text: reason, reasonId } = await resolveReason(tx, 'rental_cancel', input);
        const r = await this.activeRental(tx, id, true);
        const [{ now }] = (await tx.execute<{ now: Date }>(sql`select now() as now`)).rows as [{ now: Date }];
        const charge = cancelCharge(r.releasedAt, new Date(now));
        if (charge === 'charged' && a.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'owner_only');
        const holdsDeposit = r.depositMethod !== 'none' && !r.depositReturnedAt;
        await tx
          .update(rentals)
          .set({ status: 'cancelled', ...(holdsDeposit ? { depositReturnedAt: sql`now()`, depositReturnedBy: a.userId } : {}) })
          .where(eq(rentals.id, id));
        if (holdsDeposit && r.depositMethod === 'cash') await ensureShift(tx, a);
        if (charge === 'within_grace') {
          // คืนค่าบริการของรถทุกคันที่นับตอนกดปล่อย · พนักงานอ่านตารางค่าบริการไม่ได้ (RLS) จึงคิดจากรถในสัญญา
          // ฐานข้อมูลตรวจเองว่ามีรายการปล่อยของคันนั้นจริง และยังไม่เลย 15 นาที
          const units = ((await this.itemsFor(tx, [id])).get(id) ?? []).filter((it) => it.assetId && !it.releasedAt);
          if (units.length) {
            await tx
              .insert(usageEvents)
              .values(units.map((u) => ({ orgId: a.orgId, rentalId: id, assetId: u.assetId!, kind: 'reversal', amount: -USAGE_FEE_PER_RELEASE, occurredAt: new Date(now), createdBy: a.userId })));
          }
        }
        await tx.update(rentalItems).set({ releasedAt: new Date() }).where(and(eq(rentalItems.rentalId, id), isNull(rentalItems.releasedAt)));
        // คืนยอดของสัญญานี้เป็นรายการ "ยกเลิกสัญญา" (Q9)
        // - บิลที่ยังเปิด: คืนเต็มยอดของสัญญาในบิลนั้น
        // - บิลที่จ่ายปิดไปแล้ว (แต่ละใบ): คืนไม่เกินยอดของสัญญาในบิลนั้น และไม่เกินเงินสุทธิที่บิลนั้นรับ
        //   หักเครดิตที่คืนจากบิลนั้นไปแล้วทุกสัญญา (B10 · กันยกเลิกหลายสัญญาจากบิลลดราคาทั้งบิลแล้วคืนเกินเงินที่จ่าย)
        //   ลงเป็นรายการแยกต่อบิลต้นทาง (source_bill_id) · ฐานข้อมูลตรวจเพดานเดียวกันอีกชั้น
        const billsOf = (
          await tx.execute<{ bill_id: string; status: 'open' | 'paid' }>(sql`
            select distinct b.id as bill_id, b.status from bill_lines l join bills b on b.id = l.bill_id
             where l.rental_id = ${id} and b.status in ('open', 'paid') order by b.id`)
        ).rows;
        // ลำดับล็อกเดียวกับ app.bill_lines_guard: บิลปลายทางก่อน แล้วบิลต้นทางเรียงตาม id (ไม่ล็อกสวนทางกัน)
        // ปลายทาง = บิลเปิดที่มีสัญญานี้ หรือบิลเปิดของลูกค้า (หา/สร้างก่อนล็อกบิลต้นทางเสมอ · บิลเปิดมีใบเดียวต่อลูกค้า)
        // ถ้าสุดท้ายไม่มีเครดิต บิลเปิดที่เพิ่งสร้างจะว่างอยู่ และใช้ต่อกับสัญญาถัดไปของลูกค้าคนนี้
        let target: string | null = billsOf.find((x) => x.status === 'open')?.bill_id ?? null;
        if (!target && billsOf.length) target = await openBillFor(tx, a, r.customerId);
        if (target) await lockBill(tx, target);
        for (const b of billsOf.filter((x) => x.status === 'paid')) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bill-credit:${b.bill_id}`}, 0))`);
        const parts = (
          await tx.execute<{ bill_id: string; status: 'open' | 'paid'; amount: string; net_paid: string; given: string; given_rental: string }>(sql`
            with per_bill as (
              select b.id as bill_id, b.status, sum(l.amount) as amount
                from bill_lines l join bills b on b.id = l.bill_id
               where l.rental_id = ${id} and b.status in ('open', 'paid')
               group by b.id, b.status)
            select pb.bill_id, pb.status, pb.amount,
                   (select coalesce(sum(p.amount), 0) from payments p where p.bill_id = pb.bill_id)
                   - (select coalesce(sum(f.amount), 0) from refunds f where f.bill_id = pb.bill_id) as net_paid,
                   u.used_all as given, u.used_rental as given_rental
              from per_bill pb cross join lateral app.bill_credit_used(pb.bill_id, ${id}) u`)
        ).rows;
        const openPart = parts.find((p) => p.status === 'open');
        const openCredit = Math.max(0, Number(openPart?.amount ?? 0));
        const paidCredits = parts
          .filter((p) => p.status === 'paid')
          .map((p) => ({ source: p.bill_id, amount: Math.max(0, Math.min(Number(p.amount) - Number(p.given_rental), Number(p.net_paid) - Number(p.given))) }))
          .filter((p) => p.amount > 0)
          .sort((x, y) => (x.source < y.source ? -1 : 1));
        if (openCredit > 0 || paidCredits.length) {
          const billId = target ?? (await openBillFor(tx, a, r.customerId));
          const bill = await lockBill(tx, billId);
          if (openCredit > 0) await addLine(tx, a, { billId, rentalId: id, kind: 'cancel', description: 'ยกเลิกสัญญา', amount: -openCredit, reason });
          for (const p of paidCredits) await addLine(tx, a, { billId, rentalId: id, kind: 'cancel', description: 'ยกเลิกสัญญา (คืนจากบิลที่จ่ายแล้ว)', amount: -p.amount, reason, sourceBillId: p.source });
          // ยอดเหลือ 0 = ปิดบิล · ติดลบ (จ่ายไปแล้ว) = บิลเปิดค้างไว้ แสดง "ต้องคืนเงิน"
          if (bill) await settleIfZero(tx, a, billId, bill.customerId);
        }
        await audit(tx, a, {
          action: 'rental.cancelled',
          entityType: 'rental',
          entityId: id,
          reason,
          risk: 'risky',
          before: { status: r.status, releasedAt: r.releasedAt },
          after: { usage: charge, depositReturned: holdsDeposit ? { method: r.depositMethod, amount: r.deposit, drawerSlot: r.drawerSlot } : null, ...(reasonId ? { reasonId } : {}) },
        });
        await emit(tx, a, 'rental.cancelled', { rentalId: id, usage: charge });
        // ยกเลิกหลังรถออกแล้ว = เจ้าของต้องรู้ทุกครั้ง (งานส่งแจ้งเตือนอ่านจาก outbox)
        if (charge !== 'not_released') await emit(tx, a, 'owner.alert', { type: 'cancel_after_release', rentalId: id, reason, by: a.userId });
        return this.detailIn(tx, id);
      }),
    );
  }

  // ---------- helpers ----------

  /** ต้องล็อกของด้วย lockAssets ก่อนเรียก */
  /**
   * ที่พักของสัญญา (ช่วง 2a)
   * - เลือกจากรายการ: ต้องเป็นของร้านนี้และยังเปิดใช้ · สิทธิ์คู่ค้าจากรายการ
   * - พิมพ์ชื่อเอง: ไม่ใช่คู่ค้า
   * - ไม่ส่งมา (เครื่องรุ่นเก่า): ลูกค้ามีเลขห้อง = ที่พักคู่ค้าของระบบ (is_legacy · ผลเท่ากฎเดิม) · ไม่มี = ไม่ระบุที่พัก
   */
  private async resolveStay(
    tx: Tx,
    input: z.infer<typeof checkoutBody>,
    customer: typeof customers.$inferSelect,
  ): Promise<{ accommodationId: string | null; name: string | null; room: string | null; checkoutDate: string | null; partner: PartnerStay | null; legacy: boolean }> {
    const s = input.stay;
    if (!s) {
      // ไม่มีห้อง = ไม่ใช่คู่ค้า (กฎเดิม) · แต่วันเช็คเอาท์ที่กรอกไว้ยังใช้เตือนเก็บเงิน (หน้าเดิมกรอกได้โดยไม่มีห้อง)
      if (!isHotelGuest(customer)) return { accommodationId: null, name: null, room: null, checkoutDate: customer.checkoutDate, partner: null, legacy: true };
      const id = (await tx.execute<{ id: string }>(sql`select app.legacy_hotel_accommodation() as id`)).rows[0]!.id;
      const [acc] = await tx.select().from(accommodations).where(eq(accommodations.id, id));
      const room = customer.hotelRoom!.trim();
      // ปิดจากรายการเลือก (active = false) ไม่กระทบเครื่องรุ่นเก่า · สิทธิ์ตามที่เจ้าของตั้งไว้ที่ที่พักนี้
      if (!acc) return { accommodationId: null, name: null, room, checkoutDate: customer.checkoutDate, partner: null, legacy: true };
      return { accommodationId: acc.id, name: acc.name, room, checkoutDate: customer.checkoutDate, partner: { payLater: acc.payLater, noDeposit: acc.noDeposit }, legacy: true };
    }
    const room = s.room || null;
    const checkoutDate = s.checkoutDate ?? null;
    if (s.accommodationId) {
      const [acc] = await tx.select().from(accommodations).where(eq(accommodations.id, s.accommodationId));
      if (!acc) throw new AppError(HttpStatus.NOT_FOUND, 'accommodation_not_found');
      if (!acc.active) throw new AppError(HttpStatus.CONFLICT, 'accommodation_inactive');
      return { accommodationId: acc.id, name: acc.name, room, checkoutDate, partner: { payLater: acc.payLater, noDeposit: acc.noDeposit }, legacy: false };
    }
    return { accommodationId: null, name: s.name || null, room, checkoutDate, partner: null, legacy: false };
  }

  /** เหตุผลจ่ายภายหลัง (ช่วง 2b) · เลือกจากรายการที่ยังไม่ซ่อน หรือกรอกเอง ("อื่นๆ") · จ่ายเลยใส่เหตุผลไม่ได้ */
  private async resolvePayLaterReason(tx: Tx, input: z.infer<typeof checkoutBody>): Promise<{ id: string | null; text: string | null; label: string | null }> {
    if (input.payLaterReasonId && input.payLaterReasonText) throw new AppError(HttpStatus.BAD_REQUEST, 'pay_later_reason_ambiguous');
    if (!input.payLaterReasonId && !input.payLaterReasonText) return { id: null, text: null, label: null };
    if (input.paymentMode !== 'at_checkout') throw new AppError(HttpStatus.BAD_REQUEST, 'pay_later_reason_unexpected');
    if (input.payLaterReasonText) return { id: null, text: input.payLaterReasonText, label: input.payLaterReasonText };
    const [r] = await tx.select().from(payLaterReasons).where(eq(payLaterReasons.id, input.payLaterReasonId!));
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'pay_later_reason_not_found');
    if (r.hidden) throw new AppError(HttpStatus.CONFLICT, 'pay_later_reason_hidden');
    return { id: r.id, text: null, label: r.label };
  }

  private async priceItems(tx: Tx, items: Item[], days: number, window: { start: Date; end: Date; bookingId: string | null }) {
    const out: Array<{ assetTypeId: string; assetId: string | null; variantId: string | null; quantity: number; pricePerDay: number; amount: number; label: string; isGear: boolean }> = [];
    for (const it of items) {
      if ('assetId' in it) {
        const [row] = await tx
          .select({ id: assets.id, code: assets.code, status: assets.status, typeId: assetTypes.id, typeName: assetTypes.name, price: sql<number>`coalesce(${assets.pricePerDay}, ${assetTypes.pricePerDay})`.mapWith(Number) })
          .from(assets)
          .innerJoin(assetTypes, eq(assetTypes.id, assets.assetTypeId))
          .where(eq(assets.id, it.assetId));
        if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'asset_not_found');
        if (row.status !== 'available') throw new AppError(HttpStatus.CONFLICT, 'asset_unavailable', { code: row.code, status: row.status });
        out.push({ assetTypeId: row.typeId, assetId: row.id, variantId: null, quantity: 1, pricePerDay: row.price, amount: rentalDaysCharge({ perDay: row.price, maxDays: null }, days), label: `${row.typeName} ${row.code}`, isGear: false });
      } else {
        // ไซส์นี้ถูกล็อกแล้ว (lockAssets) · คำขอพร้อมกันจากหลายเครื่องรอคิว จึงไม่ปล่อยเกินจำนวนที่มี
        const [v] = await tx
          .select({ id: assetVariants.id, label: assetVariants.label, quantity: assetVariants.quantity, typeId: assetTypes.id, typeName: assetTypes.name, price: assetTypes.pricePerDay })
          .from(assetVariants)
          .innerJoin(assetTypes, eq(assetTypes.id, assetVariants.assetTypeId))
          .where(eq(assetVariants.id, it.variantId));
        if (!v) throw new AppError(HttpStatus.NOT_FOUND, 'variant_not_found');
        const [used] = await tx
          .select({ n: sql<number>`coalesce(sum(${rentalItems.quantity}), 0)::int` })
          .from(rentalItems)
          .where(and(eq(rentalItems.variantId, v.id), isNull(rentalItems.releasedAt)));
        // คำขอจองที่ยืนยันแล้วกันไซส์นี้ไว้ในช่วงที่ทับกัน (ยกเว้นคำขอที่กำลังรับรถ)
        const [booked] = (
          await tx.execute<{ n: string }>(sql`
            select coalesce(sum(bi.quantity), 0) as n from booking_items bi
            where bi.variant_id = ${v.id} and bi.active
              and bi.during && tstzrange(${window.start.toISOString()}::timestamptz, ${window.end.toISOString()}::timestamptz)
              ${window.bookingId ? sql`and bi.booking_id <> ${window.bookingId}` : sql``}`)
        ).rows;
        const available = v.quantity - (used?.n ?? 0) - Number(booked?.n ?? 0);
        if (it.quantity > available) throw new AppError(HttpStatus.CONFLICT, 'not_enough_stock', { label: `${v.typeName} ${v.label}`, available });
        out.push({ assetTypeId: v.typeId, assetId: null, variantId: v.id, quantity: it.quantity, pricePerDay: v.price, amount: rentalDaysCharge({ perDay: v.price, maxDays: null }, days, it.quantity), label: `${v.typeName} ${v.label} × ${it.quantity}`, isGear: true });
      }
    }
    return out;
  }

  private async activeRental(tx: Tx, id: string, lock = false) {
    const q = tx.select().from(rentals).where(eq(rentals.id, id));
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    if (r.status !== 'active') throw new AppError(HttpStatus.CONFLICT, 'rental_closed');
    return r;
  }

  private async suggestLateFee(tx: Tx, a: AuthCtx, r: typeof rentals.$inferSelect, returnedAt: Date) {
    const settings = await settingsOf(tx, a.orgId);
    const items = (await this.itemsFor(tx, [r.id])).get(r.id) ?? [];
    const policy = { graceMinutes: settings.lateGraceMinutes, halfDayUntilMinutes: settings.lateHalfDayUntilMinutes };
    return items.reduce((sum, it) => sum + lateFee({ perDay: it.pricePerDay, maxDays: null }, r.dueAt, returnedAt, policy) * it.quantity, 0);
  }

  private async itemsFor(tx: Tx, rentalIds: string[]) {
    const map = new Map<string, Array<{ id: string; assetId: string | null; code: string | null; variantId: string | null; label: string; publicLabel: string; quantity: number; pricePerDay: number; releasedAt: Date | null; coverMediaId: string | null; model: string | null; color: string | null; plate: string | null; marks: string | null }>>();
    if (!rentalIds.length) return map;
    const rows = await tx
      .select({
        id: rentalItems.id,
        rentalId: rentalItems.rentalId,
        assetId: rentalItems.assetId,
        code: assets.code,
        variantId: rentalItems.variantId,
        variantLabel: assetVariants.label,
        typeName: assetTypes.name,
        publicName: assetTypes.publicName,
        quantity: rentalItems.quantity,
        pricePerDay: rentalItems.pricePerDay,
        releasedAt: rentalItems.releasedAt,
        // รูปหน้าปกที่ใช้จริง: ของคันเอง ไม่มีใช้ของประเภท (หน้าเซ็นสัญญาแสดงรูปรถ)
        coverMediaId: sql<string | null>`coalesce(${assets.coverMediaId}, ${assetTypes.coverMediaId})`,
        // ป้ายรถบนหน้าเซ็นสัญญา (รุ่น สี ทะเบียน) + จุดสังเกตเดิม กันเถียงตอนคืน (ช่วง 5)
        model: assets.model,
        color: assets.color,
        plate: assets.plate,
        marks: assets.marks,
      })
      .from(rentalItems)
      .innerJoin(assetTypes, eq(assetTypes.id, rentalItems.assetTypeId))
      .leftJoin(assets, eq(assets.id, rentalItems.assetId))
      .leftJoin(assetVariants, eq(assetVariants.id, rentalItems.variantId))
      .where(inArray(rentalItems.rentalId, rentalIds));
    for (const r of rows) {
      const list = map.get(r.rentalId) ?? [];
      list.push({
        id: r.id,
        assetId: r.assetId,
        code: r.code,
        variantId: r.variantId,
        label: r.code ? `${r.typeName} ${r.code}` : `${r.typeName} ${r.variantLabel} × ${r.quantity}`,
        // ชื่อที่ลูกค้าเห็น (หน้าเซ็นสัญญาภาษาอังกฤษ)
        publicLabel: r.code ? `${r.publicName ?? r.typeName} ${r.code}` : `${r.publicName ?? r.typeName} ${r.variantLabel} × ${r.quantity}`,
        quantity: r.quantity,
        pricePerDay: r.pricePerDay,
        releasedAt: r.releasedAt,
        coverMediaId: r.coverMediaId,
        model: r.model,
        color: r.color,
        plate: r.plate,
        marks: r.marks,
      });
      map.set(r.rentalId, list);
    }
    return map;
  }

  private async detailIn(tx: Tx, id: string) {
    const [r] = await tx
      .select({
        rental: rentals,
        // ห้อง/วันเช็คเอาท์ของสัญญานี้ (ช่วง 2a) · ชื่อเดิม hotelRoom/checkoutDate ให้หน้าเว็บเดิมใช้ต่อได้
        customer: { id: customers.id, fullName: customers.fullName, hotelRoom: stayRoomSql, phone: customers.phone, checkoutDate: stayCheckoutSql, kind: customers.kind, kindConfirmed: customers.kindConfirmed,
          // ADR 0004 ขั้น 3: ลูกค้าเชื่อม LINE แล้วไหม (ปุ่ม "เชื่อม LINE" ในหน้าสัญญา)
          lineLinked: sql<boolean>`exists (select 1 from chat_conversations cv where cv.customer_id = ${customers.id} and cv.provider = 'line')`,
        },
        payLaterReason: payLaterReasons.label,
      })
      .from(rentals)
      .innerJoin(customers, eq(customers.id, rentals.customerId))
      .leftJoin(payLaterReasons, eq(payLaterReasons.id, rentals.payLaterReasonId))
      .where(eq(rentals.id, id));
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const items = (await this.itemsFor(tx, [id])).get(id) ?? [];
    const lines = await tx
      .select({ id: billLines.id, billId: billLines.billId, kind: billLines.kind, description: billLines.description, amount: billLines.amount, reason: billLines.reason, createdAt: billLines.createdAt })
      .from(billLines)
      .where(eq(billLines.rentalId, id))
      .orderBy(asc(billLines.createdAt));
    // บิลที่สัญญานี้อยู่ · ยังไม่มีรายการ (ราคา 0) ใช้บิลเปิดของลูกค้า
    // บิลล่าสุดที่มีรายการของสัญญานี้ (เช่น บิลที่ลงยอดคืนตอนยกเลิกหลังจ่ายแล้ว · ต่อเวลาหลังบิลเก่าปิด)
    let billId = lines[lines.length - 1]?.billId ?? null;
    if (!billId) {
      const [open] = await tx.select({ id: bills.id }).from(bills).where(and(eq(bills.customerId, r.customer.id), eq(bills.status, 'open')));
      billId = open?.id ?? null;
    }
    return {
      ...r.rental,
      payLaterReasonLabel: r.payLaterReason ?? r.rental.payLaterReasonText,
      billId,
      overdue: r.rental.status === 'active' && r.rental.dueAt.getTime() < Date.now(),
      customer: r.customer,
      items,
      lines,
      total: lines.reduce((s, l) => s + l.amount, 0),
      totalText: baht(lines.reduce((s, l) => s + l.amount, 0)),
      /** เวลาของระบบตอนตอบ · หน้าเว็บใช้นับหน้าต่างยกเลิก 15 นาที แทนนาฬิกาเครื่อง (FIX-DAY-05b) */
      serverNow: new Date().toISOString(),
    };
  }
}

/** ข้อความบรรทัดเดียวสำหรับรายการบิล: รวมบรรทัด · ตัดตามตัวอักษรที่เห็น (ไม่ตัดกลางสระ/วรรณยุกต์ไทย) */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(flat)].map((x) => x.segment);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : flat;
}
