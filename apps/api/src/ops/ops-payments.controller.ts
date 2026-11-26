import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Res, UseGuards } from '@nestjs/common';
import { platformBankEntries, platformInvoiceLines, platformInvoices, platformPaymentMatches, platformPaymentReports, platformPendingAdjustments, type Db, type Tx } from '@rental/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { AppError, parse, pgError } from '../common/http.js';
import { STORAGE, type Storage } from '../common/storage.js';
import { PLATFORM_DB, VALKEY } from '../infra.js';
import type { Redis } from 'ioredis';
import { opsAudit } from './audit.js';
import { Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const confirmBody = z.object({
  receivedAt: z.string().datetime({ offset: true }),
  amount: z.number().int().positive().max(100_000_000),
  reference: z.string().trim().max(40).optional(),
  account: z.string().trim().min(2).max(60),
  reportId: z.string().uuid().optional(),
});
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });

/**
 * PLT-09 ตรวจรับชำระ · PLT-10 ยอดค้าง (B6 · Q5/Q7)
 * บิล "ชำระแล้ว" เมื่อจับคู่กับเงินเข้าที่ทีมงานกรอกจาก statement ธนาคารเท่านั้น · สลิป/การแจ้งเป็นข้อมูลประกอบ
 * รับชำระบางส่วนได้ · รายการธนาคารหนึ่งรายการจับคู่ได้ครั้งเดียว · ผู้ปรับยอดบิลยืนยันเงินบิลนั้นไม่ได้
 * ยกเลิกการยืนยันต้องมีเหตุผล (ไม่ลบประวัติ) · ไม่มีการล็อก/ระงับร้านจากยอดค้าง (Q4-A/Q7)
 */
@Controller('v1/ops')
@UseGuards(OperatorGuard)
export class OpsPaymentsController {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  @Get('payments/queue')
  @OpsRoles('admin', 'payments', 'billing')
  async queue(@Ops() o: OpsCtx) {
    const db = this.db;
    const rows = await this.openInvoices(db);
    const reports = (
      await db.execute<{ id: string; invoice_id: string; amount: string; transferred_at: Date; bank_ref: string | null; has_slip: boolean; created_at: Date }>(sql`
        select id, invoice_id, amount, transferred_at, bank_ref, slip_key is not null as has_slip, created_at
          from platform.payment_reports where status = 'pending' order by created_at`)
    ).rows;
    await opsAudit(db, o, { action: 'payments.queue_view' });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      reported: reports
        .filter((r) => byId.has(r.invoice_id))
        .map((r) => ({
          reportId: r.id,
          invoice: byId.get(r.invoice_id)!,
          amount: Number(r.amount),
          transferredAt: r.transferred_at,
          bankRef: r.bank_ref ? `···${r.bank_ref.slice(-4)}` : null,
          hasSlip: r.has_slip,
          reportedAt: r.created_at,
        })),
      notReported: rows.filter((r) => !reports.some((x) => x.invoice_id === r.id)),
    };
  }

  @Get('receivables')
  @OpsRoles('admin', 'payments', 'billing')
  async receivables(@Ops() o: OpsCtx) {
    const db = this.db;
    const rows = await this.openInvoices(db);
    const now = Date.now();
    const bucket = (r: { dueAt: Date }) => {
      const days = Math.floor((now - new Date(r.dueAt).getTime()) / 86_400_000);
      return days < 1 ? 'not_due' : days <= 15 ? 'd1_15' : days <= 30 ? 'd16_30' : 'd30_plus';
    };
    const buckets: Record<string, { count: number; amount: number }> = { not_due: { count: 0, amount: 0 }, d1_15: { count: 0, amount: 0 }, d16_30: { count: 0, amount: 0 }, d30_plus: { count: 0, amount: 0 } };
    for (const r of rows) {
      const owed = r.remaining - r.disputed;
      if (owed <= 0) continue;
      const b = buckets[bucket(r)]!;
      b.count += 1;
      b.amount += owed;
    }
    await opsAudit(db, o, { action: 'receivables.view' });
    return { buckets, rows: rows.map((r) => ({ ...r, bucket: bucket(r), overdueDays: Math.max(0, Math.floor((now - new Date(r.dueAt).getTime()) / 86_400_000)) })) };
  }

  /** PLT-10 ส่งเตือนการชำระถึงเจ้าของร้าน (กล่องแจ้งเตือน + บนเครื่อง) · ส่งซ้ำได้หลัง 24 ชม. */
  @Post('invoices/:id/remind')
  @OpsRoles('admin', 'payments', 'billing')
  async remind(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    const rows = await this.openInvoices(db);
    const inv = rows.find((r) => r.id === id);
    if (!inv) throw new AppError(HttpStatus.CONFLICT, 'invoice_not_payable');
    const ok = await this.valkey.set(`remind:${id}`, o.operatorId, 'EX', 86_400, 'NX');
    if (ok !== 'OK') throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'reminder_too_soon', { retryAfterSeconds: Math.max(await this.valkey.ttl(`remind:${id}`), 1) });
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`select platform.notify_shop(${inv.orgId}, ${JSON.stringify({ stage: 'reminder', invoiceId: id, number: inv.number, remaining: inv.remaining })}::jsonb)`);
        await opsAudit(tx, o, { action: 'invoice.reminder_sent', orgId: inv.orgId, entityType: 'invoice', entityId: id, detail: { remaining: inv.remaining } });
      });
    } catch (e) {
      // ส่งไม่สำเร็จ = ไม่นับเป็นการเตือน (กดใหม่ได้)
      await this.valkey.del(`remind:${id}`).catch(() => undefined);
      throw e;
    }
    return { sent: true };
  }

  /** สลิปที่ร้านแนบ (ภาพประกอบ ไม่ใช่หลักฐาน) */
  @Get('payment-reports/:id/slip')
  @OpsRoles('admin', 'payments')
  async slip(@Ops() o: OpsCtx, @Param('id') rawId: string, @Res() res: Response) {
    const db = this.db;
    const id = uuidParam(rawId);
    const [r] = await db.select().from(platformPaymentReports).where(eq(platformPaymentReports.id, id));
    if (!r?.slipKey) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    await opsAudit(db, o, { action: 'payment.slip_view', orgId: r.orgId, entityType: 'invoice', entityId: r.invoiceId });
    const f = await this.storage.get(r.slipKey);
    res.setHeader('content-type', r.slipType ?? 'application/octet-stream');
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    f.body.pipe(res);
  }

  /**
   * ยืนยันเงินเข้า: กรอกรายการจาก statement ธนาคาร แล้วจับคู่กับบิลในธุรกรรมเดียว
   * รายการธนาคารซ้ำ (บัญชี+อ้างอิง+เวลา+ยอดเดียวกัน) ที่จับคู่แล้ว = 409 พร้อมบอกว่าจับคู่กับบิลไหน
   */
  @Post('invoices/:id/confirm-payment')
  @OpsRoles('admin', 'payments')
  async confirm(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const input = parse(confirmBody, body);
    try {
      return await db.transaction(async (tx) => {
        const [inv] = await tx.select().from(platformInvoices).where(eq(platformInvoices.id, id)).for('update');
        if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'invoice_not_found');
        if (inv.status !== 'issued') throw new AppError(HttpStatus.CONFLICT, 'invoice_not_payable', { status: inv.status });
        // แยกอำนาจ: ผู้ปรับยอดบิลนี้ยืนยันเงินบิลนี้ไม่ได้
        if (await this.adjusted(tx, id, o.operatorId)) throw new AppError(HttpStatus.FORBIDDEN, 'separation_of_duty');
        const receivedAt = new Date(input.receivedAt);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bank-entry:${input.account}:${input.reference ?? ''}:${receivedAt.toISOString()}:${input.amount}`}, 0))`);
        const [existing] = await tx
          .select()
          .from(platformBankEntries)
          .where(
            and(
              eq(platformBankEntries.account, input.account),
              sql`coalesce(${platformBankEntries.reference}, '') = ${input.reference ?? ''}`,
              eq(platformBankEntries.receivedAt, receivedAt),
              eq(platformBankEntries.amount, input.amount),
            ),
          );
        let entryId = existing?.id;
        if (existing) {
          const [m] = (
            await tx.execute<{ invoice_id: string; number: string; matched_at: Date; by: string }>(sql`
              select m.invoice_id, i.number, m.matched_at, op.display_name as by from platform.payment_matches m
                join platform.invoices i on i.id = m.invoice_id join platform.operators op on op.id = m.matched_by
               where m.bank_entry_id = ${existing.id} and m.reversed_at is null`)
          ).rows;
          if (m) throw new AppError(HttpStatus.CONFLICT, 'bank_entry_matched', { invoiceId: m.invoice_id, number: m.number, matchedAt: m.matched_at, by: m.by });
        } else {
          const [e] = await tx
            .insert(platformBankEntries)
            .values({ receivedAt, amount: input.amount, reference: input.reference ?? null, account: input.account, createdBy: o.operatorId })
            .returning({ id: platformBankEntries.id });
          entryId = e!.id;
        }
        const paidBefore = await this.confirmedSum(tx, id);
        const remaining = inv.total - paidBefore;
        if (input.amount > remaining) throw new AppError(HttpStatus.CONFLICT, 'match_exceeds_remaining', { remaining });
        if (input.reportId) {
          const [r] = await tx.select().from(platformPaymentReports).where(eq(platformPaymentReports.id, input.reportId));
          if (!r || r.invoiceId !== id || r.status !== 'pending') throw new AppError(HttpStatus.CONFLICT, 'report_not_pending');
          await tx.update(platformPaymentReports).set({ status: 'matched', decidedBy: o.operatorId, decidedAt: new Date() }).where(eq(platformPaymentReports.id, input.reportId));
        }
        await tx.insert(platformPaymentMatches).values({ bankEntryId: entryId!, invoiceId: id, reportId: input.reportId ?? null, amount: input.amount, matchedBy: o.operatorId });
        const paidNow = paidBefore + input.amount;
        const full = paidNow >= inv.total;
        if (full) await tx.update(platformInvoices).set({ status: 'paid', paidAt: new Date() }).where(eq(platformInvoices.id, id));
        await opsAudit(tx, o, {
          action: 'payment.confirmed',
          orgId: inv.orgId,
          entityType: 'invoice',
          entityId: id,
          detail: { amount: input.amount, remaining: Math.max(0, inv.total - paidNow), full, reference: input.reference ? `···${input.reference.slice(-4)}` : null },
        });
        return { status: full ? 'paid' : 'partial', remaining: Math.max(0, inv.total - paidNow) };
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (pgError(e).code === '23505') throw new AppError(HttpStatus.CONFLICT, 'conflict_retry');
      throw e;
    }
  }

  /** ปฏิเสธการแจ้งโอน (ไม่พบเงินเข้า) · ร้านเห็นเหตุผลและแจ้งใหม่ได้ */
  @Post('payment-reports/:id/reject')
  @HttpCode(204)
  @OpsRoles('admin', 'payments')
  async reject(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const { reason } = parse(reasonBody, body);
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(platformPaymentReports).where(eq(platformPaymentReports.id, id)).for('update');
      if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      if (r.status !== 'pending') throw new AppError(HttpStatus.CONFLICT, 'report_not_pending');
      await tx.update(platformPaymentReports).set({ status: 'rejected', rejectReason: reason, decidedBy: o.operatorId, decidedAt: new Date() }).where(eq(platformPaymentReports.id, id));
      await opsAudit(tx, o, { action: 'payment.report_rejected', orgId: r.orgId, entityType: 'invoice', entityId: r.invoiceId, detail: { reportId: id, reason } });
    });
  }

  /** ยกเลิกการยืนยัน (จับคู่ผิด) · บิลกลับเป็นรอชำระ · การแจ้งกลับเป็นรอตรวจ · ประวัติเดิมยังอยู่ */
  @Post('payment-matches/:id/reverse')
  @HttpCode(204)
  @OpsRoles('admin', 'payments')
  async reverse(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const { reason } = parse(reasonBody, body);
    await db.transaction(async (tx) => {
      const [m] = await tx.select().from(platformPaymentMatches).where(eq(platformPaymentMatches.id, id)).for('update');
      if (!m) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      if (m.reversedAt) throw new AppError(HttpStatus.CONFLICT, 'already_reversed');
      const [inv] = await tx.select().from(platformInvoices).where(eq(platformInvoices.id, m.invoiceId)).for('update');
      await tx.update(platformPaymentMatches).set({ reversedAt: new Date(), reversedBy: o.operatorId, reverseReason: reason }).where(eq(platformPaymentMatches.id, id));
      if (inv!.status === 'paid') await tx.update(platformInvoices).set({ status: 'issued', paidAt: null }).where(eq(platformInvoices.id, m.invoiceId));
      if (m.reportId) await tx.update(platformPaymentReports).set({ status: 'pending', decidedBy: o.operatorId, decidedAt: new Date() }).where(eq(platformPaymentReports.id, m.reportId));
      await opsAudit(tx, o, { action: 'payment.reversed', orgId: inv!.orgId, entityType: 'invoice', entityId: m.invoiceId, detail: { matchId: id, amount: m.amount, reason } });
    });
  }

  // ---------- helpers ----------

  /** บิลที่ยังรับชำระไม่ครบ (รอชำระ) พร้อมยอดคงเหลือ */
  private async openInvoices(db: Db | Tx) {
    const rows = (
      await db.execute<{ id: string; org_id: string; number: string; period: string; total: string; due_at: Date; confirmed: string; pending: boolean; name: string | null }>(sql`
        select i.id, i.org_id, i.number, i.period, i.total, i.due_at,
               (select coalesce(sum(m.amount), 0) from platform.payment_matches m where m.invoice_id = i.id and m.reversed_at is null) as confirmed,
               exists (select 1 from platform.payment_reports r where r.invoice_id = i.id and r.status = 'pending') as pending,
               (select s.name from platform.shop_list() s where s.org_id = i.org_id) as name
          from platform.invoices i where i.status = 'issued' order by i.due_at, i.number`)
    ).rows;
    // Q7: ยอดที่โต้แย้งและยังไม่ตัดสิน ไม่นับเป็นค้าง
    const disputes = new Map((await db.execute<{ invoice_id: string; amount: string }>(sql`select * from platform.invoice_disputes()`)).rows.map((d) => [d.invoice_id, Number(d.amount)]));
    return rows.map((r) => {
      const remaining = Number(r.total) - Number(r.confirmed);
      const disputed = Math.min(disputes.get(r.id) ?? 0, remaining);
      return {
        id: r.id,
        orgId: r.org_id,
        shop: r.name,
        number: r.number,
        period: r.period,
        total: Number(r.total),
        confirmed: Number(r.confirmed),
        remaining,
        disputed,
        dueAt: r.due_at,
        reported: r.pending,
      };
    });
  }

  private async confirmedSum(tx: Tx, invoiceId: string): Promise<number> {
    const [r] = (await tx.execute<{ n: string }>(sql`select coalesce(sum(amount), 0) as n from platform.payment_matches where invoice_id = ${invoiceId} and reversed_at is null`)).rows;
    return Number(r?.n ?? 0);
  }

  private async adjusted(tx: Tx, invoiceId: string, operatorId: string): Promise<boolean> {
    const [l] = await tx
      .select({ id: platformInvoiceLines.id })
      .from(platformInvoiceLines)
      .where(and(eq(platformInvoiceLines.invoiceId, invoiceId), eq(platformInvoiceLines.kind, 'adjustment'), eq(platformInvoiceLines.createdBy, operatorId)))
      .limit(1);
    if (l) return true;
    const [p] = await tx
      .select({ id: platformPendingAdjustments.id })
      .from(platformPendingAdjustments)
      .where(and(eq(platformPendingAdjustments.appliedInvoiceId, invoiceId), eq(platformPendingAdjustments.createdBy, operatorId)))
      .limit(1);
    return !!p;
  }
}
