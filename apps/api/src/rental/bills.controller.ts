import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { billLines, bills, customers, payments, refunds, requestVoids, users, withTenant, type Db, type Tx } from '@rental/db';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { reasonFields, resolveReason } from '../common/reasons.js';
import { isValidPaymentRef, normalizePaymentRef } from '@rental/core';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { ensureShift } from '../owner/cash.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { billCheckoutSql, billRoomSql } from './stay-sql.js';
import { addLine, billBalanceSql, billTotals, lockBill, lockRequestIds, settingsOf, settleIfZero, staffMayRefund } from './billing.js';

const lineBody = z.object({
  kind: z.enum(['discount', 'gear', 'fuel', 'damage', 'other']),
  description: z.string().trim().min(1).max(120),
  /** จำนวนเงินเป็นบวกเสมอ (หน่วยย่อย) · ส่วนลดระบบแปลงเป็นยอดลบเอง */
  amount: z.number().int().min(1).max(100_000_000),
  /** ส่วนลด: เหตุผลจากรายการ (reasonId) หรือพิมพ์เอง · อื่น ๆ: พิมพ์ (ADR 0004 ขั้น 4) */
  ...reasonFields,
});
const payBody = z.object({
  payments: z
    .array(
      z.object({
        method: z.enum(['cash', 'promptpay', 'transfer', 'card']),
        amount: z.number().int().min(1).max(100_000_000),
        /** id จากเครื่อง · ส่งซ้ำ (โหมดออฟไลน์) แล้วไม่รับเงินซ้ำ */
        clientId: z.string().uuid().optional(),
        /** ADR 0004 ขั้น 5: โอน/PromptPay = เลขอ้างอิงจากสลิป · บัตร = รหัสอนุมัติ (บังคับ) · เงินสด = ไม่ต้องมี */
        reference: z.string().trim().max(60).optional(),
      }),
    )
    .min(1)
    .max(4),
});
const voidBody = z.object(reasonFields);
/** ปิดรหัสรายการรับเงินที่เครื่องไม่รู้ผล (B1 หลัง Codex review · mock V1B1PayFix) */
const voidPaymentBody = z.object({ clientIds: z.array(z.string().uuid()).min(1).max(4) });
/** Q9 คืนเงินลูกค้า · clientId จากเครื่อง (ส่งซ้ำได้ผลเดิม) · เหตุผลบังคับ */
const refundBody = z.object({
  method: z.enum(['cash', 'promptpay', 'transfer']),
  amount: z.number().int().positive().max(100_000_000),
  reasonId: z.string().uuid().optional(),
  reason: z.string().trim().max(500).optional(),
  clientId: z.string().uuid(),
});

/** บิลค้าง + รับเงิน (mock 1.07 / 1.W4) */
@Controller('v1/bills')
@UseGuards(SessionGuard)
export class BillsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@Auth() a: AuthCtx, @Query('status') status?: string) {
    const st = status === 'paid' || status === 'void' ? status : 'open';
    return withTenant(this.db, a, (tx) =>
      tx
        .select({
          id: bills.id,
          status: bills.status,
          receiptNo: bills.receiptNo,
          paidAt: bills.paidAt,
          createdAt: bills.createdAt,
          customerId: customers.id,
          customerName: customers.fullName,
          hotelRoom: billRoomSql,
          checkoutDate: billCheckoutSql,
          total: sql<number>`(select coalesce(sum(l.amount), 0) from bill_lines l where l.bill_id = ${bills.id})`.mapWith(Number),
          balance: sql<number>`${billBalanceSql}`.mapWith(Number),
        })
        .from(bills)
        .innerJoin(customers, eq(customers.id, bills.customerId))
        .where(eq(bills.status, st))
        .orderBy(st === 'open' ? sql`${billCheckoutSql} asc nulls last` : desc(bills.paidAt))
        .limit(200),
    );
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, (tx) => this.detailIn(tx, id));
  }

  @Post(':id/lines')
  async addLine(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(lineBody, body);
    if (input.kind === 'other' && (input.reason ?? '').length < 2) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_required');
    if (input.kind !== 'discount' && input.reasonId) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ล็อกบิลก่อน: สองเครื่องลดราคา/รับเงินพร้อมกันต้องเห็นยอดล่าสุดของกันและกัน
        const bill = await lockBill(tx, id);
        if (!bill) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (bill.status !== 'open') throw new AppError(HttpStatus.CONFLICT, 'bill_closed');
        if (input.kind === 'discount') {
          const { balance } = await billTotals(tx, id);
          if (input.amount > balance) throw new AppError(HttpStatus.CONFLICT, 'discount_exceeds_balance', { balance });
        }
        const amount = input.kind === 'discount' ? -input.amount : input.amount;
        const why = input.kind === 'discount' ? await resolveReason(tx, 'discount', input) : { text: input.reason || null, reasonId: null };
        const line = await addLine(tx, a, { billId: id, kind: input.kind, description: input.description, amount, reason: why.text });
        const cap = (await settingsOf(tx, a.orgId)).staffDiscountCap;
        await audit(tx, a, {
          action: input.kind === 'discount' ? 'bill.discount' : 'bill.line_added',
          entityType: 'bill',
          entityId: id,
          after: { kind: input.kind, description: input.description, amount, ...(why.reasonId ? { reasonId: why.reasonId } : {}) },
          reason: why.text,
          risk: input.kind === 'discount' && input.amount > cap ? 'risky' : 'normal',
        });
        // ลดจนยอดค้างเป็น 0 = ปิดบิลพร้อมใบเสร็จ
        if (input.kind === 'discount') await settleIfZero(tx, a, id, bill.customerId);
        return line;
      }),
    );
  }

  /** รับเงิน · แยกจ่ายหลายวิธีได้ · ครบยอดแล้วออกเลขใบเสร็จ */
  @Post(':id/payments')
  @HttpCode(200)
  async pay(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(payBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const clientIds = input.payments.map((p) => p.clientId).filter((x): x is string => !!x);
        // มีรหัสบางรายการ ไม่มีบางรายการ = ตรวจผลทั้งชุดไม่ได้ (Codex รอบ 3 ข้อ 5)
        if (clientIds.length && clientIds.length !== input.payments.length) throw new AppError(HttpStatus.BAD_REQUEST, 'client_id_partial');
        // ล็อกรหัสรายการก่อนบิล (ลำดับเดียวกับการปิดรหัส) · กันรับเงินกับปิดรหัสรหัสเดียวกันพร้อมกัน แม้คนละบิล
        await lockRequestIds(tx, a.orgId, 'payment', clientIds);
        // ล็อกแถวบิลก่อน แล้วค่อยอ่านยอด (คำสั่งแยก) · ถ้าอ่านยอดในคำสั่งเดียวกับ FOR UPDATE
        // เครื่องที่รอล็อกจะได้ยอดก่อนอีกเครื่อง commit → รับเงินเกิน หรือบิลไม่ปิดทั้งที่ยอดเป็น 0
        const bill = await lockBill(tx, id);
        if (!bill) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (clientIds.length) {
          const state = await this.paymentIdsState(tx, id, clientIds);
          // ส่งซ้ำจากโหมดออฟไลน์/คำตอบหาย: เคยรับรายการชุดนี้ครบแล้ว → คืนบิลปัจจุบันโดยไม่รับเงินซ้ำ
          if (state === 'applied') return this.detailIn(tx, id);
          if (state === 'elsewhere') throw new AppError(HttpStatus.CONFLICT, 'payment_duplicate');
          // ชุดปน (บางรหัสถึงแล้ว บางรหัสไม่) ห้ามตอบว่าสำเร็จทั้งชุด (Codex รอบ 2 ข้อ 4)
          if (state === 'mixed') throw new AppError(HttpStatus.CONFLICT, 'request_ids_mixed');
          // เครื่องปิดรหัสนี้ไปแล้ว ("ไม่รับรายการนี้แล้ว") → คำขอเดิมที่มาถึงทีหลังไม่บันทึก
          const voided = await tx
            .select({ id: requestVoids.id })
            .from(requestVoids)
            .where(and(eq(requestVoids.kind, 'payment'), inArray(requestVoids.requestId, clientIds)));
          if (voided.length) throw new AppError(HttpStatus.CONFLICT, 'request_voided');
        }
        if (bill.status !== 'open') throw new AppError(HttpStatus.CONFLICT, 'bill_closed');
        const { balance } = await billTotals(tx, id);
        const paying = input.payments.reduce((s, p) => s + p.amount, 0);
        if (paying > balance) throw new AppError(HttpStatus.BAD_REQUEST, 'overpayment', { balance });
        const refs = await checkReferences(tx, a.orgId, input.payments);
        await tx.insert(payments).values(input.payments.map((p, i) => ({ orgId: a.orgId, billId: id, method: p.method, amount: p.amount, receivedBy: a.userId, clientId: p.clientId ?? null, reference: refs[i] ?? null })));
        // เงินสดเข้าลิ้นชัก = เข้ากะของคนที่รับ (ไม่มีกะเปิดอยู่ก็เปิดให้)
        if (input.payments.some((p) => p.method === 'cash')) await ensureShift(tx, a);
        const remaining = balance - paying;
        const receiptNo = remaining === 0 ? await settleIfZero(tx, a, id, bill.customerId) : null;
        await audit(tx, a, { action: 'bill.payment', entityType: 'bill', entityId: id, after: { payments: input.payments.map((p, i) => ({ ...p, reference: refs[i] ?? undefined })), remaining, receiptNo } });
        return this.detailIn(tx, id);
      }),
    );
  }

  /**
   * ปิดรหัสรายการรับเงินที่เครื่องไม่รู้ผล · ล็อกบิลเดียวกับการรับเงิน จึงได้ผลเดียวเสมอ:
   * มีรายการนี้แล้ว = applied (ไม่ปิด) · ยังไม่มี = voided (คำขอเดิมไปถึงทีหลังได้ 409 request_voided)
   */
  @Post(':id/payments/void')
  @HttpCode(200)
  async voidPaymentRequest(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { clientIds } = parse(voidPaymentBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        await lockRequestIds(tx, a.orgId, 'payment', clientIds);
        const bill = await lockBill(tx, id);
        if (!bill) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const state = await this.paymentIdsState(tx, id, clientIds);
        if (state === 'elsewhere') throw new AppError(HttpStatus.CONFLICT, 'request_id_reused');
        if (state === 'applied') return { status: 'applied' as const, bill: await this.detailIn(tx, id) };
        // ชุดปน: ปิดเฉพาะตัวที่ยังไม่ถึง · ตอบ partial (ไม่ใช่ applied ทั้งชุด) ให้เครื่องจบได้ · Codex รอบ 2 ข้อ 4 + รอบ 3 ข้อ 4
        const applied = new Set(
          state === 'mixed'
            ? (await tx.select({ clientId: payments.clientId }).from(payments).where(and(eq(payments.billId, id), inArray(payments.clientId, clientIds)))).map((p) => (p.clientId ?? '').toLowerCase())
            : [],
        );
        const toVoid = clientIds.filter((x) => !applied.has(x.toLowerCase()));
        const added = await tx
          .insert(requestVoids)
          .values(toVoid.map((requestId) => ({ orgId: a.orgId, kind: 'payment', requestId, targetId: id, createdBy: a.userId })))
          .onConflictDoNothing()
          .returning({ id: requestVoids.id });
        if (added.length) await audit(tx, a, { action: 'bill.payment_request_voided', entityType: 'bill', entityId: id, after: { clientIds: toVoid, ...(applied.size ? { alreadyApplied: [...applied] } : {}) } });
        return { status: state === 'mixed' ? ('partial' as const) : ('voided' as const), bill: await this.detailIn(tx, id) };
      }),
    );
  }

  /**
   * Q9 · บันทึกคืนเงินลูกค้า (บิลที่ลูกค้าจ่ายเกิน) · ไม่เกินยอดที่ต้องคืน
   * เจ้าของ/ผู้จัดการ: ทุกบิล · พนักงาน: เฉพาะบิลที่ยกเลิกก่อนปล่อย/ภายใน 15 นาที
   * เงินสดหักจากกะของคนคืน · คืนครบ = ปิดบิล · รายการเสี่ยงในประวัติ
   */
  @Post(':id/refunds')
  @HttpCode(200)
  async refund(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(refundBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        await lockRequestIds(tx, a.orgId, 'refund', [input.clientId]);
        const bill = await lockBill(tx, id);
        if (!bill) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // ส่งซ้ำ (คำตอบหาย): เคยบันทึกรหัสนี้กับบิลนี้แล้ว → คืนบิลปัจจุบัน ไม่คืนเงินซ้ำ
        const [seen] = await tx.select({ billId: refunds.billId, amount: refunds.amount }).from(refunds).where(eq(refunds.clientId, input.clientId));
        if (seen) {
          if (seen.billId !== id || seen.amount !== input.amount) throw new AppError(HttpStatus.CONFLICT, 'refund_duplicate');
          return this.detailIn(tx, id);
        }
        if (bill.status !== 'open') throw new AppError(HttpStatus.CONFLICT, 'bill_closed');
        if (a.role === 'staff' && !(await staffMayRefund(tx, id))) throw new AppError(HttpStatus.FORBIDDEN, 'refund_owner_or_manager');
        const { balance } = await billTotals(tx, id);
        const due = balance < 0 ? -balance : 0;
        if (input.amount > due) throw new AppError(HttpStatus.CONFLICT, 'refund_over_due', { refundDue: due });
        const why = await resolveReason(tx, 'refund', input, { required: true, min: 1, max: 500 });
        const [row] = await tx
          .insert(refunds)
          .values({ orgId: a.orgId, billId: id, method: input.method, amount: input.amount, reason: why.text!, refundedBy: a.userId, clientId: input.clientId })
          .returning({ id: refunds.id });
        // เงินสดออกจากลิ้นชัก = ออกจากกะของคนที่คืน (ไม่มีกะเปิดอยู่ก็เปิดให้)
        if (input.method === 'cash') await ensureShift(tx, a);
        const receiptNo = input.amount === due ? await settleIfZero(tx, a, id, bill.customerId) : null;
        await audit(tx, a, {
          action: 'bill.refund',
          entityType: 'bill',
          entityId: id,
          after: { refundId: row!.id, method: input.method, amount: input.amount, remainingDue: due - input.amount, receiptNo, ...(why.reasonId ? { reasonId: why.reasonId } : {}) },
          reason: why.text,
          risk: 'risky',
        });
        return this.detailIn(tx, id);
      }),
    );
  }

  @Post(':id/void')
  @HttpCode(200)
  @Roles('owner')
  async void(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(voidBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [b] = await tx.select({ status: bills.status }).from(bills).where(eq(bills.id, id));
        if (!b) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const { text: reason, reasonId } = await resolveReason(tx, 'bill_void', input);
        await tx.update(bills).set({ status: 'void', voidedAt: new Date(), voidReason: reason }).where(eq(bills.id, id));
        await audit(tx, a, { action: 'bill.voided', entityType: 'bill', entityId: id, before: { status: b.status }, ...(reasonId ? { after: { reasonId } } : {}), reason, risk: 'risky' });
        return this.detailIn(tx, id);
      }),
    );
  }

  /** รหัสรายการชุดนี้อยู่ที่ไหน: ยังไม่มี · ถึงบิลนี้ครบ · ปน (บางตัว) · อยู่บิลอื่น */
  private async paymentIdsState(tx: Tx, billId: string, clientIds: string[]): Promise<'none' | 'applied' | 'mixed' | 'elsewhere'> {
    const seen = await tx.select({ billId: payments.billId, clientId: payments.clientId }).from(payments).where(inArray(payments.clientId, clientIds));
    if (!seen.length) return 'none';
    if (seen.some((p) => p.billId !== billId)) return 'elsewhere';
    const want = new Set(clientIds.map((x) => x.toLowerCase()));
    const got = new Set(seen.map((p) => (p.clientId ?? '').toLowerCase()));
    return [...want].every((x) => got.has(x)) ? 'applied' : 'mixed';
  }

  private async detailIn(tx: Tx, id: string) {
    const [b] = await tx
      .select({ bill: bills, customer: { id: customers.id, fullName: customers.fullName, hotelRoom: billRoomSql, phone: customers.phone, checkoutDate: billCheckoutSql } })
      .from(bills)
      .innerJoin(customers, eq(customers.id, bills.customerId))
      .where(eq(bills.id, id));
    if (!b) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const lines = await tx
      .select({ id: billLines.id, rentalId: billLines.rentalId, kind: billLines.kind, description: billLines.description, amount: billLines.amount, reason: billLines.reason, createdAt: billLines.createdAt, by: users.displayName })
      .from(billLines)
      .innerJoin(users, eq(users.id, billLines.createdBy))
      .where(eq(billLines.billId, id))
      .orderBy(asc(billLines.createdAt));
    const paid = await tx
      .select({ id: payments.id, method: payments.method, amount: payments.amount, clientId: payments.clientId, reference: payments.reference, createdAt: payments.createdAt, by: users.displayName })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.receivedBy))
      .where(eq(payments.billId, id))
      .orderBy(asc(payments.createdAt));
    const back = await tx
      .select({ id: refunds.id, method: refunds.method, amount: refunds.amount, reason: refunds.reason, clientId: refunds.clientId, createdAt: refunds.createdAt, by: users.displayName })
      .from(refunds)
      .innerJoin(users, eq(users.id, refunds.refundedBy))
      .where(eq(refunds.billId, id))
      .orderBy(asc(refunds.createdAt));
    const total = lines.reduce((s, l) => s + l.amount, 0);
    const paidTotal = paid.reduce((s, p) => s + p.amount, 0);
    const refundedTotal = back.reduce((s, r) => s + r.amount, 0);
    const balance = total - paidTotal + refundedTotal;
    // ยอดติดลบ = ลูกค้าจ่ายเกิน (เช่น ยกเลิกสัญญาหลังจ่ายแล้ว) · บันทึกคืนเงิน (Q9) ได้ในบิลนี้
    const refundDue = balance < 0 ? -balance : 0;
    return {
      ...b.bill,
      customer: b.customer,
      lines,
      payments: paid,
      refunds: back,
      total,
      paid: paidTotal,
      refunded: refundedTotal,
      balance,
      refundDue,
      /** พนักงานคืนเงินบิลนี้ได้ (ยกเลิกก่อนปล่อย/ภายใน 15 นาที) · เจ้าของ/ผู้จัดการคืนได้เสมอ */
      staffMayRefund: refundDue > 0 ? await staffMayRefund(tx, id) : false,
    };
  }
}

/**
 * เลขอ้างอิงการรับเงิน (ADR 0004 ขั้น 5 · mock "PaymentRefs") · คืนเลขที่จัดรูปแล้วตามลำดับรายการ (เงินสด = null)
 * - ไม่ใช่เงินสด = บังคับ · รูปแบบตาม packages/core
 * - เลขซ้ำกับรายการรับเงินในบิลที่ยังไม่ยกเลิก = ไม่รับ + บอกบิลเดิม
 *   PromptPay/โอน ตรวจรวมกัน (สลิปแบบเดียวกัน) · บัตร = รหัสอนุมัติ + ยอดเดียวกัน ใน 30 วัน (รหัส 6 ตัววนซ้ำได้)
 * - ล็อกต่อเลข (เรียงลำดับ) กันสองเครื่องรับสลิปเดียวกันพร้อมกัน
 */
async function checkReferences(tx: Tx, orgId: string, list: Array<{ method: string; amount: number; reference?: string | undefined }>): Promise<Array<string | null>> {
  const refs = list.map((p, i) => {
    if (p.method === 'cash') {
      if (p.reference?.trim()) throw new AppError(HttpStatus.BAD_REQUEST, 'payment_reference_unexpected', { index: i });
      return null;
    }
    const ref = normalizePaymentRef(p.reference ?? '');
    if (!ref) throw new AppError(HttpStatus.BAD_REQUEST, 'payment_reference_required', { index: i, method: p.method });
    if (!isValidPaymentRef(ref)) throw new AppError(HttpStatus.BAD_REQUEST, 'payment_reference_format', { index: i });
    return ref;
  });
  // PromptPay กับโอน = สลิปโอนเงินแบบเดียวกัน (พนักงานเลือกช่องไหนก็ได้) → ตรวจซ้ำเป็นกลุ่มเดียว · บัตรแยก
  const group = (m: string) => (m === 'card' ? 'card' : 'bank');
  const keys = list.map((p, i) => (refs[i] ? `${group(p.method)}:${refs[i]}` : null)).filter((k): k is string => !!k);
  if (new Set(keys).size !== keys.length) throw new AppError(HttpStatus.BAD_REQUEST, 'payment_reference_repeated');
  for (const k of [...keys].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`payref:${orgId}:${k}`}, 0))`);
  for (let i = 0; i < list.length; i++) {
    const ref = refs[i];
    if (!ref) continue;
    const p = list[i]! as { method: string; amount?: number };
    // บัตร: รหัสอนุมัติ 6 ตัววนซ้ำได้จริง → ซ้ำ = รหัสเดียวกัน + ยอดเดียวกัน ภายใน 30 วัน (บังเอิญทั้งคู่แทบเป็นไปไม่ได้)
    const hit = (
      await tx.execute<{ bill_id: string; receipt_no: string | null; customer: string; at: string }>(sql`
        select p.bill_id, b.receipt_no, c.full_name as customer, p.created_at as at
          from payments p join bills b on b.id = p.bill_id join customers c on c.id = b.customer_id
         where p.reference = ${ref} and b.status <> 'void'
           ${p.method === 'card' ? sql`and p.method = 'card' and p.amount = ${p.amount ?? -1} and p.created_at > now() - interval '30 days'` : sql`and p.method in ('promptpay', 'transfer')`}
         limit 1`)
    ).rows[0];
    if (hit) throw new AppError(HttpStatus.CONFLICT, 'payment_reference_used', { index: i, billId: hit.bill_id, receiptNo: hit.receipt_no, customer: hit.customer, at: hit.at });
  }
  return refs;
}
