import { createHash } from 'node:crypto';
import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { draftInvoice, INVOICE_DUE_DAYS, INVOICE_WAIT_HOURS, invoiceNumber, isPeriod, type UsageForBilling } from '@rental/core';
import { platformInvoiceLines, platformInvoices, platformInvoiceUsage, platformPendingAdjustments, type Db, type Tx } from '@rental/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, parse } from '../common/http.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const TH_MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
/** "พ.ย. 2569" · ข้อความที่ต้องพิมพ์ยืนยันก่อนออกบิล */
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${TH_MONTH_SHORT[m! - 1]} ${y! + 543}`;
}

const issueBody = z.object({ confirm: z.string().trim(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) });
const adjustBody = z.object({
  direction: z.enum(['credit', 'debit']),
  amount: z.number().int().positive().max(100_000_000),
  reason: z.string().trim().min(3).max(500),
  reference: z.string().trim().max(40).optional(),
});

interface ShopPreview {
  orgId: string;
  name: string;
  timezone: string;
  eligible: boolean;
  eligibleAt: string;
  invoice: { id: string; number: string; total: number; status: string } | null;
  releases: number;
  reversals: number;
  late: number;
  pendingAdjustments: number;
  total: number;
  carryForward: number;
  eventIds: string[];
}

/**
 * PLT-07/08 · รอบบิลค่าระบบ (B5 · Q5/Q6)
 * ออกบิล: ร้านละใบต่อเดือน · ตรึงยอดและ usage · กดซ้ำ/สองคนกดพร้อมกัน = ชุดเดิม · ต้องพิมพ์ชื่อเดือนยืนยัน
 * ปรับยอด: บรรทัดแยกพร้อมเหตุผล · บิลยังไม่ชำระ = ลงบิลนั้น · ชำระแล้ว = ลงบิลถัดไป
 */
@Controller('v1/ops')
@UseGuards(OperatorGuard)
export class OpsBillingController {
  constructor(@Inject(PLATFORM_DB) private readonly pdb: Db | null) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  @Get('billing/periods')
  @OpsRoles('admin', 'billing', 'payments')
  async periods(@Ops() o: OpsCtx) {
    const db = this.db;
    const rows = (
      await db.execute<{ period: string; invoices: number; issued: number; paid: number; zero: number; total: string; issued_at: Date }>(sql`
        select period, count(*)::int as invoices,
               count(*) filter (where status = 'issued')::int as issued,
               count(*) filter (where status = 'paid')::int as paid,
               count(*) filter (where status = 'zero')::int as zero,
               coalesce(sum(total), 0) as total, min(issued_at) as issued_at
          from platform.invoices group by period order by period desc limit 24`)
    ).rows;
    await opsAudit(db, o, { action: 'billing.periods_view' });
    const now = new Date();
    const cur = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const prevD = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const prev = `${prevD.getUTCFullYear()}-${String(prevD.getUTCMonth() + 1).padStart(2, '0')}`;
    return {
      current: { period: cur, label: periodLabel(cur) },
      previous: { period: prev, label: periodLabel(prev), issued: rows.some((r) => r.period === prev) },
      rows: rows.map((r) => ({ period: r.period, label: periodLabel(r.period), invoices: r.invoices, issued: r.issued, paid: r.paid, zero: r.zero, total: Number(r.total), issuedAt: r.issued_at })),
    };
  }

  @Get('billing/periods/:period/preview')
  @OpsRoles('admin', 'billing', 'payments')
  async preview(@Ops() o: OpsCtx, @Param('period') period: string) {
    if (!isPeriod(period)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    const db = this.db;
    const shops = await this.compute(db, period);
    await opsAudit(db, o, { action: 'billing.preview', detail: { period } });
    return this.view(period, shops);
  }

  @Post('billing/periods/:period/issue')
  @OpsRoles('admin', 'billing')
  async issue(@Ops() o: OpsCtx, @Param('period') period: string, @Body() body: unknown) {
    if (!isPeriod(period)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    const input = parse(issueBody, body);
    if (input.confirm !== periodLabel(period)) throw new AppError(HttpStatus.BAD_REQUEST, 'confirm_mismatch', { expected: periodLabel(period) });
    const db = this.db;
    return db.transaction(async (tx) => {
      // ออกบิลเดือนเดียวกันทีละคำขอ · คำขอที่สองเห็นบิลชุดเดิม
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`platform-invoice:${period}`}, 0))`);
      const shops = await this.compute(tx, period);
      const v = this.view(period, shops);
      // ร้านที่ไม่มีรายการและไม่มีปรับยอดค้าง = ไม่ออกบิล (เดือนไหนไม่มีการเช่า ไม่มีบิล · ADR 0002)
      const toIssue = shops.filter((s) => s.eligible && !s.invoice && (s.eventIds.length > 0 || s.pendingAdjustments > 0));
      if (!toIssue.length) {
        return { ...v, created: 0, alreadyIssued: shops.some((s) => s.invoice) };
      }
      // ยอดที่เห็นตอนตรวจต้องตรงกับตอนออก (มีรายการเข้ามาหลังเปิดหน้า = ให้ตรวจใหม่)
      if (v.fingerprint !== input.fingerprint) throw new AppError(HttpStatus.CONFLICT, 'preview_stale');
      const [{ n }] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from platform.invoices where period = ${period}`)).rows as [{ n: number }];
      let seq = Number(n);
      const created: string[] = [];
      for (const shop of toIssue) {
        const pending = await tx
          .select()
          .from(platformPendingAdjustments)
          .where(and(eq(platformPendingAdjustments.orgId, shop.orgId), isNull(platformPendingAdjustments.appliedInvoiceId)))
          .orderBy(asc(platformPendingAdjustments.createdAt))
          .for('update');
        const { events, start, end } = await this.shopEvents(tx, shop.orgId, period, shop.timezone);
        const d = draftInvoice(events, start, end, pending.map((p) => ({ id: p.id, amount: p.amount, reason: p.reason, reference: p.reference })));
        // ข้อมูลที่ออกบิลจริง (หลังล็อกปรับยอด) ต้องตรงกับที่ตรวจแล้ว · มีรายการเข้ามาระหว่างนั้น = ยกเลิกทั้งชุด ให้ตรวจใหม่
        const ids = d.usage.map((u) => u.eventId).sort();
        if (d.total !== shop.total || pending.length !== shop.pendingAdjustments || ids.length !== shop.eventIds.length || ids.some((x, i) => x !== shop.eventIds[i])) {
          throw new AppError(HttpStatus.CONFLICT, 'preview_stale');
        }
        seq += 1;
        const issuedAt = new Date();
        const [inv] = await tx
          .insert(platformInvoices)
          .values({
            orgId: shop.orgId,
            period,
            number: invoiceNumber(period, seq),
            timezone: shop.timezone,
            status: d.status,
            total: d.total,
            issuedAt,
            issuedBy: o.operatorId,
            dueAt: new Date(issuedAt.getTime() + INVOICE_DUE_DAYS * 86_400_000),
          })
          .returning({ id: platformInvoices.id, number: platformInvoices.number });
        if (d.lines.length) {
          await tx.insert(platformInvoiceLines).values(
            d.lines.map((l) => ({ invoiceId: inv!.id, kind: l.kind, description: l.description, quantity: l.quantity, amount: l.amount, reason: l.reason ?? null, reference: l.reference ?? null, createdBy: o.operatorId })),
          );
        }
        if (d.usage.length) {
          const byId = new Map(events.map((e) => [e.eventId, e]));
          const codes = new Map((await this.eventCodes(tx, d.usage.map((u) => u.eventId))).map((r) => [r.event_id, r]));
          await tx.insert(platformInvoiceUsage).values(
            d.usage.map((u) => ({
              usageEventId: u.eventId,
              invoiceId: inv!.id,
              kind: byId.get(u.eventId)!.kind,
              amount: byId.get(u.eventId)!.amount,
              occurredAt: new Date(codes.get(u.eventId)!.occurred_at),
              assetCode: codes.get(u.eventId)!.asset_code,
              late: u.late,
            })),
          );
        }
        for (const p of pending) await tx.update(platformPendingAdjustments).set({ appliedInvoiceId: inv!.id }).where(eq(platformPendingAdjustments.id, p.id));
        if (d.carryForward < 0) {
          await tx.insert(platformPendingAdjustments).values({ orgId: shop.orgId, sourceInvoiceId: inv!.id, amount: d.carryForward, reason: 'เครดิตยกมาจากบิลก่อน', reference: inv!.number, createdBy: o.operatorId });
        }
        // แจ้งเจ้าของร้าน "บิลออกแล้ว" (B7 · ร้านปิดเรื่องนี้ได้) · บิล 0 บาทไม่แจ้ง
        if (d.status === 'issued') await tx.execute(sql`select platform.notify_shop(${shop.orgId}, ${JSON.stringify({ stage: 'issued', invoiceId: inv!.id, number: inv!.number, total: d.total })}::jsonb)`);
        await opsAudit(tx, o, { action: 'invoice.issued', orgId: shop.orgId, entityType: 'invoice', entityId: inv!.id, detail: { number: inv!.number, total: d.total, events: d.usage.length } });
        created.push(inv!.id);
      }
      await opsAudit(tx, o, { action: 'billing.issue', detail: { period, created: created.length, total: toIssue.reduce((s, x) => s + x.total, 0) } });
      return { ...this.view(period, await this.compute(tx, period)), created: created.length, alreadyIssued: false };
    });
  }

  @Get('invoices/:id')
  @OpsRoles('admin', 'billing', 'payments')
  async invoice(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    const out = await this.invoiceView(db, id);
    await opsAudit(db, o, { action: 'invoice.view', orgId: out.orgId, entityType: 'invoice', entityId: id });
    return out;
  }

  /** PLT-08 ปรับยอด · บิลยังไม่ชำระ = บรรทัดในบิลนี้ · ชำระแล้ว/0 บาท = ลงบิลถัดไป */
  @Post('invoices/:id/adjustments')
  @OpsRoles('admin', 'billing')
  async adjust(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const input = parse(adjustBody, body);
    const amount = input.direction === 'credit' ? -input.amount : input.amount;
    return db.transaction(async (tx) => {
      const [inv] = await tx.select().from(platformInvoices).where(eq(platformInvoices.id, id)).for('update');
      if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'invoice_not_found');
      // แยกอำนาจ (Q4) ทั้งสองทาง: คนที่เคยยืนยันเงินบิลนี้ ปรับยอดบิลนี้ไม่ได้ (รวมการยืนยันที่ยกเลิกไปแล้ว)
      const [m] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from platform.payment_matches where invoice_id = ${id} and matched_by = ${o.operatorId}`)).rows;
      if (Number(m?.n ?? 0) > 0) throw new AppError(HttpStatus.FORBIDDEN, 'separation_of_duty');
      let where: 'this' | 'next';
      if (inv.status === 'issued') {
        const [c] = (await tx.execute<{ n: string }>(sql`select coalesce(sum(amount), 0) as n from platform.payment_matches where invoice_id = ${id} and reversed_at is null`)).rows;
        const confirmed = Number(c?.n ?? 0);
        const next = inv.total + amount;
        // ลดยอดได้ไม่เกินส่วนที่ยังไม่ได้รับเงิน (ไม่ให้เกิดเงินรับเกินบิล) · ส่วนเกินให้ปรับในบิลถัดไป
        if (next < confirmed) throw new AppError(HttpStatus.CONFLICT, 'adjustment_exceeds_remaining', { remaining: inv.total - confirmed });
        await tx.insert(platformInvoiceLines).values({ invoiceId: id, kind: 'adjustment', description: 'ปรับยอด', quantity: 0, amount, reason: input.reason, reference: input.reference ?? null, createdBy: o.operatorId });
        // ยอดใหม่เท่ากับเงินที่รับแล้ว = ชำระครบ · 0 บาทและยังไม่รับเงิน = ไม่มียอดต้องจ่าย
        const status = next === confirmed ? (confirmed > 0 ? 'paid' : 'zero') : 'issued';
        await tx
          .update(platformInvoices)
          .set({ total: next, ...(status === 'paid' ? { status, paidAt: new Date() } : status === 'zero' ? { status } : {}) })
          .where(eq(platformInvoices.id, id));
        where = 'this';
      } else {
        await tx.insert(platformPendingAdjustments).values({ orgId: inv.orgId, sourceInvoiceId: id, amount, reason: input.reason, reference: input.reference ?? null, createdBy: o.operatorId });
        where = 'next';
      }
      await opsAudit(tx, o, { action: 'invoice.adjust', orgId: inv.orgId, entityType: 'invoice', entityId: id, detail: { amount, where, reason: input.reason, reference: input.reference ?? null } });
      return { applied: where, invoice: await this.invoiceView(tx, id) };
    });
  }

  // ---------- helpers ----------

  /**
   * ตรวจก่อนออกบิล: คำนวณทุกร้านด้วยคำสั่งชุดเดียว (ไม่วนถามทีละร้าน) · กฎรวมยอดยังเป็น draftInvoice (core) เหมือนเดิม
   * 1) ร้าน + ช่วงเดือนตามเขตเวลาของแต่ละร้าน 2) บิลที่ออกแล้วของเดือนนี้ 3) usage ที่ยังไม่เข้าบิลทุกร้าน 4) ปรับยอดที่ค้างทุกร้าน
   */
  private async compute(db: Db | Tx, period: string): Promise<ShopPreview[]> {
    const p01 = `${period}-01`;
    const shops = (
      await db.execute<{ org_id: string; name: string; timezone: string; start: Date; end: Date; eligible_at: Date }>(sql`
        select s.org_id, s.name, s.timezone,
               (${p01}::timestamp at time zone s.timezone) as start,
               ((${p01}::date + interval '1 month')::timestamp at time zone s.timezone) as end,
               ((${p01}::date + interval '1 month')::timestamp at time zone s.timezone) + make_interval(hours => ${INVOICE_WAIT_HOURS}) as eligible_at
          from platform.shop_list() s`)
    ).rows;
    const existing = new Map((await db.select().from(platformInvoices).where(eq(platformInvoices.period, period))).map((x) => [x.orgId, x]));
    const usageByOrg = new Map<string, UsageForBilling[]>();
    for (const r of (
      await db.execute<{ event_id: string; org_id: string; kind: 'release' | 'reversal'; amount: string; effective_at: Date }>(
        sql`select event_id, org_id, kind, amount, effective_at from platform.usage_unbilled(null)`,
      )
    ).rows) {
      const list = usageByOrg.get(r.org_id) ?? [];
      list.push({ eventId: r.event_id, kind: r.kind, amount: Number(r.amount), effectiveAt: new Date(r.effective_at) });
      usageByOrg.set(r.org_id, list);
    }
    const pendingByOrg = new Map<string, Array<{ id: string; amount: number; reason: string; reference: string | null }>>();
    for (const p of await db
      .select({ id: platformPendingAdjustments.id, orgId: platformPendingAdjustments.orgId, amount: platformPendingAdjustments.amount, reason: platformPendingAdjustments.reason, reference: platformPendingAdjustments.reference })
      .from(platformPendingAdjustments)
      .where(isNull(platformPendingAdjustments.appliedInvoiceId))
      .orderBy(asc(platformPendingAdjustments.createdAt))) {
      const list = pendingByOrg.get(p.orgId) ?? [];
      list.push({ id: p.id, amount: p.amount, reason: p.reason, reference: p.reference });
      pendingByOrg.set(p.orgId, list);
    }
    const out: ShopPreview[] = [];
    for (const s of shops) {
      const inv = existing.get(s.org_id) ?? null;
      const eligibleAt = new Date(s.eligible_at);
      if (inv) {
        out.push({ orgId: s.org_id, name: s.name, timezone: s.timezone, eligible: true, eligibleAt: eligibleAt.toISOString(), invoice: { id: inv.id, number: inv.number, total: inv.total, status: inv.status }, releases: 0, reversals: 0, late: 0, pendingAdjustments: 0, total: inv.total, carryForward: 0, eventIds: [] });
        continue;
      }
      const pending = pendingByOrg.get(s.org_id) ?? [];
      const d = draftInvoice(usageByOrg.get(s.org_id) ?? [], new Date(s.start), new Date(s.end), pending);
      const count = (k: string) => d.lines.find((l) => l.kind === k)?.quantity ?? 0;
      out.push({
        orgId: s.org_id,
        name: s.name,
        timezone: s.timezone,
        eligible: eligibleAt.getTime() <= Date.now(),
        eligibleAt: eligibleAt.toISOString(),
        invoice: null,
        releases: count('release'),
        reversals: count('reversal'),
        late: count('late'),
        pendingAdjustments: pending.length,
        total: d.total,
        carryForward: d.carryForward,
        eventIds: d.usage.map((u) => u.eventId).sort(),
      });
    }
    return out;
  }

  private async shopEvents(db: Db | Tx, orgId: string, period: string, tz: string) {
    const rows = (
      await db.execute<{ event_id: string; kind: 'release' | 'reversal'; amount: string; effective_at: Date }>(sql`select event_id, kind, amount, effective_at from platform.usage_unbilled(${orgId})`)
    ).rows;
    const [b] = (
      await db.execute<{ start: Date; end: Date }>(sql`
        select (${`${period}-01`}::timestamp at time zone ${tz}) as start,
               ((${`${period}-01`}::date + interval '1 month')::timestamp at time zone ${tz}) as end`)
    ).rows;
    const events: UsageForBilling[] = rows.map((r) => ({ eventId: r.event_id, kind: r.kind, amount: Number(r.amount), effectiveAt: new Date(r.effective_at) }));
    return { events, start: new Date(b!.start), end: new Date(b!.end) };
  }

  private async eventCodes(tx: Tx, ids: string[]) {
    if (!ids.length) return [];
    return (
      await tx.execute<{ event_id: string; occurred_at: Date; asset_code: string | null }>(
        sql`select event_id, occurred_at, asset_code from platform.usage_unbilled(null) where event_id in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`,
      )
    ).rows;
  }

  private view(period: string, shops: ShopPreview[]) {
    const pendingIssue = shops.filter((s) => s.eligible && !s.invoice && (s.eventIds.length > 0 || s.pendingAdjustments > 0));
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(pendingIssue.map((s) => [s.orgId, s.total, s.eventIds, s.pendingAdjustments])))
      .digest('hex');
    return {
      period,
      label: periodLabel(period),
      fingerprint,
      shops: shops.map(({ eventIds, ...s }) => ({ ...s, events: eventIds.length })),
      totals: {
        toIssue: pendingIssue.filter((s) => s.total > 0).length,
        zero: pendingIssue.filter((s) => s.total === 0).length,
        noUsage: shops.filter((s) => s.eligible && !s.invoice && s.eventIds.length === 0 && s.pendingAdjustments === 0).length,
        notEligible: shops.filter((s) => !s.eligible && !s.invoice).length,
        issued: shops.filter((s) => s.invoice).length,
        amount: pendingIssue.reduce((n, s) => n + s.total, 0),
        releases: pendingIssue.reduce((n, s) => n + s.releases - s.reversals, 0),
      },
    };
  }

  private async invoiceView(db: Db | Tx, id: string) {
    const [inv] = await db.select().from(platformInvoices).where(eq(platformInvoices.id, id));
    if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'invoice_not_found');
    const lines = await db.select().from(platformInvoiceLines).where(eq(platformInvoiceLines.invoiceId, id)).orderBy(asc(platformInvoiceLines.createdAt));
    const usage = await db.select().from(platformInvoiceUsage).where(eq(platformInvoiceUsage.invoiceId, id)).orderBy(asc(platformInvoiceUsage.occurredAt));
    const pending = await db.select().from(platformPendingAdjustments).where(eq(platformPendingAdjustments.sourceInvoiceId, id));
    const [shop] = (await db.execute<{ name: string }>(sql`select name from platform.shop_detail(${inv.orgId})`)).rows;
    const history = (
      await db.execute<{ at: Date; action: string; by: string | null; detail: unknown }>(sql`
        select l.at, l.action, op.display_name as by, l.detail from platform.audit_log l left join platform.operators op on op.id = l.operator_id
         where l.entity_type = 'invoice' and l.entity_id = ${id} and l.action <> 'invoice.view' order by l.id`)
    ).rows;
    const matches = (
      await db.execute<{ id: string; amount: string; matched_at: Date; by: string; reversed_at: Date | null; reverse_reason: string | null; reference: string | null; received_at: Date }>(sql`
        select m.id, m.amount, m.matched_at, op.display_name as by, m.reversed_at, m.reverse_reason, e.reference, e.received_at
          from platform.payment_matches m join platform.operators op on op.id = m.matched_by join platform.bank_entries e on e.id = m.bank_entry_id
         where m.invoice_id = ${id} order by m.matched_at`)
    ).rows;
    return {
      id: inv.id,
      orgId: inv.orgId,
      shop: shop?.name ?? null,
      /** B6 การยืนยันเงินเข้า (รวมที่ยกเลิกแล้ว) */
      payments: matches.map((m) => ({
        id: m.id,
        amount: Number(m.amount),
        matchedAt: m.matched_at,
        by: m.by,
        receivedAt: m.received_at,
        reference: m.reference ? `···${m.reference.slice(-4)}` : null,
        reversedAt: m.reversed_at,
        reverseReason: m.reverse_reason,
      })),
      period: inv.period,
      label: periodLabel(inv.period),
      number: inv.number,
      timezone: inv.timezone,
      status: inv.status,
      total: inv.total,
      issuedAt: inv.issuedAt,
      dueAt: inv.dueAt,
      paidAt: inv.paidAt,
      lines: lines.map((l) => ({ id: l.id, kind: l.kind, description: l.description, quantity: l.quantity, amount: l.amount, reason: l.reason, reference: l.reference, createdAt: l.createdAt })),
      usage: usage.map((u) => ({ eventId: u.usageEventId, kind: u.kind, amount: u.amount, occurredAt: u.occurredAt, assetCode: u.assetCode, late: u.late })),
      pendingAdjustments: pending.map((p) => ({ id: p.id, amount: p.amount, reason: p.reason, reference: p.reference, appliedInvoiceId: p.appliedInvoiceId, createdAt: p.createdAt })),
      history: history.map((h) => ({ at: h.at, action: h.action, by: h.by, detail: h.detail })),
    };
  }
}
