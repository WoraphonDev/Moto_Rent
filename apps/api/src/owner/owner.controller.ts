import { Controller, Get, Inject, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { csv } from '../p2/common.js';
import { FREE_CANCEL_MINUTES, USAGE_FEE_PER_RELEASE } from '@rental/core';
import { cashShifts, withTenant, type Db } from '@rental/db';
import { isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { shiftLedger } from './cash.js';
import { tzOf } from './shifts.controller.js';
import { moneyByChannel } from '../rental/money-today.js';

const monthQ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/**
 * หน้าจอเจ้าของร้าน (ADR 0002 ขั้น 6–7 · canvas "ภาพรวมร้าน" และ "ค่าบริการระบบ")
 * เจ้าของ/ผู้จัดการเท่านั้น
 */
/** วันที่ต้องมีจริงในปฏิทิน (2026-02-30 = 400 ไม่ใช่ 500) */
const realDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'invalid_date');
const bankQuery = z.object({ date: realDate.optional(), q: z.string().trim().max(60).optional() });

@Controller('v1/owner')
@UseGuards(SessionGuard)
@Roles('owner', 'manager')
export class OwnerController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * เงินเข้าบัญชี (ADR 0004 ขั้น 5 · mock "PaymentRefs"): รับเงินโอน/PromptPay/บัตรของวันนั้น (เวลาร้าน) + เลขอ้างอิง
   * ให้เจ้าของเทียบกับแอปธนาคาร · ค้นด้วยเลขอ้างอิงหรือยอด (บาท เช่น 1,500.00)
   * บิลที่ยกเลิก: ยังแสดง (เงินเข้าธนาคารจริง) แต่ไม่รวมในยอด · เวลาเป็นเวลาร้าน
   */
  @Get('bank-payments')
  async bankPayments(@Auth() a: AuthCtx, @Query() query: unknown) {
    const { date, q } = parse(bankQuery, query);
    return withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const day = date ?? (await tx.execute<{ d: string }>(sql`select (now() at time zone ${tz})::date::text as d`)).rows[0]!.d;
      // ยอด: ตัดแค่ , เว้นวรรค ฿ (เก็บจุดทศนิยม) · เลขอ้างอิง: กติกาเดียวกับตอนรับเงิน
      const rawAmount = (q ?? '').replace(/[\s,฿]/g, '');
      const amountMinor = /^\d+(\.\d{1,2})?$/.test(rawAmount) ? Math.round(Number(rawAmount) * 100) : null;
      const term = (q ?? '').toUpperCase().replace(/[\s\-./,฿]/g, '');
      const rows = (
        await tx.execute<{ id: string; at: string; time: string; method: string; reference: string | null; amount: number; bill_id: string; receipt_no: string | null; customer: string; voided: boolean }>(sql`
          select p.id, p.created_at as at, to_char(p.created_at at time zone ${tz}, 'HH24:MI') as time, p.method, p.reference, p.amount::bigint as amount,
                 p.bill_id, b.receipt_no, c.full_name as customer, b.status = 'void' as voided
            from payments p join bills b on b.id = p.bill_id join customers c on c.id = b.customer_id
           where p.method <> 'cash'
             and (p.created_at at time zone ${tz})::date = ${day}::date
           order by p.created_at`)
      ).rows.map((r) => ({ id: r.id, at: r.at, time: r.time, method: r.method, reference: r.reference, amount: Number(r.amount), billId: r.bill_id, receiptNo: r.receipt_no, customer: r.customer, voided: r.voided }));
      // ยอดรวม/จำนวนที่ไม่มีเลข = ทั้งวันเสมอ · คำค้นกรองแค่รายการที่แสดง
      const totals = { promptpay: 0, transfer: 0, card: 0 } as Record<string, number>;
      for (const r of rows) if (!r.voided) totals[r.method] = (totals[r.method] ?? 0) + r.amount;
      const shown = term ? rows.filter((r) => (r.reference ?? '').includes(term) || (amountMinor !== null && r.amount === amountMinor)) : rows;
      return { date: day, rows: shown, totals, count: rows.length, missingRef: rows.filter((r) => !r.reference).length };
    });
  }

  @Get('now')
  async now(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const day = sql`(now() at time zone ${tz})::date`;
      const dayStart = sql`(${day}::timestamp at time zone ${tz})`;
      const q = async <T>(query: ReturnType<typeof sql>) => (await tx.execute<T & Record<string, unknown>>(query)).rows;

      const out = await q<{ id: string; customer: string; codes: string; due_at: Date; released_at: Date; overdue: boolean; deposit_method: string; drawer_slot: string | null }>(sql`
        select r.id, c.full_name as customer, string_agg(a.code, ', ' order by a.code) as codes, r.due_at, r.released_at,
               r.due_at < now() as overdue, r.deposit_method, r.drawer_slot
        from rentals r join customers c on c.id = r.customer_id
        join rental_items ri on ri.rental_id = r.id and ri.released_at is null
        join assets a on a.id = ri.asset_id
        where r.status = 'active' and r.released_at is not null
        group by r.id, c.full_name order by r.due_at`);

      const passports = await q<{ id: string; drawer_slot: string; passport_name: string; passport_no: string; customer: string; codes: string | null; due_at: Date }>(sql`
        select r.id, r.drawer_slot, r.passport_name, right(r.passport_no, 4) as passport_no, c.full_name as customer, r.due_at,
               (select string_agg(a.code, ', ') from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) as codes
        from rentals r join customers c on c.id = r.customer_id
        where r.deposit_method = 'passport' and r.deposit_returned_at is null
        order by r.drawer_slot`);

      // มัดจำเงินสดที่ร้านยังถือ · แถวรวมกัน = ยอดบนการ์ด (FIX-DAY-14)
      const cashDeposits = await q<{ id: string; amount: string; created_at: Date; by: string; customer: string; codes: string | null }>(sql`
        select r.id, r.deposit as amount, r.created_at, u.display_name as by, c.full_name as customer,
               (select string_agg(a.code, ', ' order by a.code) from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) as codes
        from rentals r join customers c on c.id = r.customer_id join users u on u.id = r.created_by
        where r.deposit_method = 'cash' and r.deposit_returned_at is null
        order by r.created_at desc`);

      // Q2 · จ่ายภายหลัง + ไม่มัดจำ โดยที่พักไม่ได้สิทธิ์คู่ค้าทั้งสองข้อ ที่บิลยังไม่จ่ายครบ ("ต้องดู") · หายเองเมื่อบิลปิด
      // ช่วง 2a: ตัดสินจากสิทธิ์ที่พักที่ติดสัญญา (core isRiskyTermsForStay) · สัญญาเดิมที่ลูกค้ามีเลขห้องถูกย้ายเป็นคู่ค้าแล้ว (0057/0058)
      const riskyTerms = await q<{ id: string; customer: string; codes: string | null; released_at: Date | null; created_at: Date; by: string; reason: string | null; balance: string }>(sql`
        select r.id, c.full_name as customer, r.released_at, r.created_at, u.display_name as by,
               (select string_agg(a.code, ', ' order by a.code) from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) as codes,
               (select l.reason from audit_log l where l.entity_type = 'rental' and l.entity_id = r.id::text and l.action = 'rental.created' order by l.id desc limit 1) as reason,
               (select sum(bl.amount) from bill_lines bl where bl.bill_id = b.id) - (select coalesce(sum(p.amount), 0) from payments p where p.bill_id = b.id)
                 + (select coalesce(sum(f.amount), 0) from refunds f where f.bill_id = b.id) as balance
        from rentals r join customers c on c.id = r.customer_id join users u on u.id = r.created_by
        join bills b on b.status = 'open' and exists (select 1 from bill_lines bl where bl.bill_id = b.id and bl.rental_id = r.id)
        where r.status <> 'cancelled' and r.deposit_method = 'none' and r.payment_mode = 'at_checkout'
          and not (coalesce(r.stay_pay_later, false) and coalesce(r.stay_no_deposit, false))
        order by r.created_at desc`);

      const open = await tx.select().from(cashShifts).where(isNull(cashShifts.closedAt));
      const openShifts = [];
      for (const s of open) {
        const { expected, lines } = await shiftLedger(tx, s);
        const [u] = await q<{ name: string }>(sql`select display_name as name from users where id = ${s.userId}`);
        // รายการเงินของกะมากับตัวเลขในคำตอบเดียวกัน · drawer รวมได้เท่าการ์ดเสมอ (Codex B2/B3 ข้อ 6)
        openShifts.push({ id: s.id, userId: s.userId, userName: u?.name ?? '', openedAt: s.openedAt, openingFloat: s.openingFloat, expectedCash: expected, lineCount: lines.length, lines });
      }

      const mismatches = await q<{ id: string; user_name: string; closed_at: Date; expected_cash: string; counted_cash: string; note: string | null }>(sql`
        select s.id, u.display_name as user_name, s.closed_at, s.expected_cash, s.counted_cash, s.note
        from cash_shifts s join users u on u.id = s.user_id
        where s.closed_at >= ${dayStart} - interval '6 days' and s.counted_cash <> s.expected_cash
        order by s.closed_at desc`);

      const cancellations = await q<{ entity_id: string; created_at: Date; reason: string | null; actor: string | null; usage: string | null; customer: string | null; codes: string | null }>(sql`
        select l.entity_id, l.created_at, l.reason, u.display_name as actor, l.after->>'usage' as usage, c.full_name as customer,
               (select string_agg(a.code, ', ' order by a.code) from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) as codes
        from audit_log l left join users u on u.id = l.actor_user_id
        left join rentals r on r.id::text = l.entity_id::text left join customers c on c.id = r.customer_id
        where l.action = 'rental.cancelled' and l.created_at >= ${dayStart}
        order by l.created_at desc`);

      // เปิดสัญญาแล้วเกิน 15 นาทียังไม่กดปล่อย: รถอาจออกไปโดยไม่ถ่ายรูป/ไม่นับ
      const unreleased = await q<{ id: string; customer: string; created_at: Date; by: string }>(sql`
        select r.id, c.full_name as customer, r.created_at, u.display_name as by
        from rentals r join customers c on c.id = r.customer_id join users u on u.id = r.created_by
        where r.status = 'active' and r.released_at is null and r.created_at < now() - make_interval(mins => ${FREE_CANCEL_MINUTES})
        order by r.created_at`);

      const counts = await q<{ id: string; kind: string; completed_at: Date | null; missing_count: number | null; result: { missing?: Array<{ code: string }> } | null }>(sql`
        select id, kind, completed_at, missing_count, result from fleet_counts where business_date = ${day}`);
      const [clock] = await q<{ hour: number; date: string }>(sql`select extract(hour from now() at time zone ${tz})::int as hour, ${day}::text as date`);
      const morning = counts.find((c) => c.kind === 'morning');

      const [released] = await q<{ n: string }>(sql`select count(*) as n from usage_events where kind = 'release' and occurred_at >= ${dayStart}`);
      // เงินเข้าวันนี้แยกช่องทาง (ช่วง 2e · mock ภาพรวมร้าน "เงินเข้าวันนี้ทางไหนบ้าง") · ชุดเดียวกับหน้าหลัก
      const incomeToday = await moneyByChannel(tx, dayStart, sql`((${day} + 1)::timestamp at time zone ${tz})`);

      return {
        date: clock!.date,
        out: out.map((r) => ({ id: r.id, customer: r.customer, codes: r.codes, dueAt: r.due_at, releasedAt: r.released_at, overdue: r.overdue, depositMethod: r.deposit_method, drawerSlot: r.drawer_slot })),
        overdueCount: out.filter((r) => r.overdue).length,
        passports: passports.map((p) => ({ rentalId: p.id, drawerSlot: p.drawer_slot, passportName: p.passport_name, passportLast4: p.passport_no, customer: p.customer, codes: p.codes, dueAt: p.due_at })),
        cashDepositsHeld: {
          total: cashDeposits.reduce((t, d) => t + Number(d.amount), 0),
          count: cashDeposits.length,
          rows: cashDeposits.map((d) => ({ rentalId: d.id, amount: Number(d.amount), receivedAt: d.created_at, by: d.by, customer: d.customer, codes: d.codes })),
        },
        openShifts,
        expectedCashNow: openShifts.reduce((s, x) => s + x.expectedCash, 0),
        mismatches: mismatches.map((m) => ({ id: m.id, userName: m.user_name, closedAt: m.closed_at, expectedCash: Number(m.expected_cash), countedCash: Number(m.counted_cash), difference: Number(m.counted_cash) - Number(m.expected_cash), note: m.note })),
        cancellationsToday: cancellations.map((c) => ({ rentalId: c.entity_id, at: c.created_at, reason: c.reason, by: c.actor, usage: c.usage, customer: c.customer, codes: c.codes })),
        unreleased: unreleased.map((u) => ({ rentalId: u.id, customer: u.customer, createdAt: u.created_at, by: u.by })),
        riskyTerms: riskyTerms
          .filter((r) => Number(r.balance) > 0)
          .map((r) => ({ rentalId: r.id, customer: r.customer, codes: r.codes, releasedAt: r.released_at, createdAt: r.created_at, by: r.by, reason: r.reason, balance: Number(r.balance) })),
        fleet: {
          morning: morning ? { id: morning.id, done: !!morning.completed_at, missing: morning.result?.missing?.map((m) => m.code) ?? [] } : null,
          evening: (() => {
            const e = counts.find((c) => c.kind === 'evening');
            return e ? { id: e.id, done: !!e.completed_at, missing: e.result?.missing?.map((m) => m.code) ?? [] } : null;
          })(),
          morningOverdue: !morning?.completed_at && clock!.hour >= 9,
        },
        releasedToday: Number(released?.n ?? 0),
        incomeToday,
      };
    });
  }

  /**
   * การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" บนหน้าหลัก (เจ้าของเท่านั้น)
   * released = เคยกดปล่อยรถออกจริงแล้ว → ร้านใช้งานแล้ว หน้าเว็บเลิกแสดงการ์ดถาวร
   */
  @Get('setup')
  @Roles('owner')
  async setup(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const [r] = (
        await tx.execute<{ released: boolean; types: string; assets: string; unprinted: string; staff: string; invites: string }>(sql`
          select exists (select 1 from rentals where released_at is not null) as released,
                 (select count(*) from asset_types where archived_at is null) as types,
                 (select count(*) from assets where status <> 'retired') as assets,
                 (select count(*) from assets where status <> 'retired' and qr_printed_at is null) as unprinted,
                 (select count(*) from memberships where user_id <> ${a.userId} and status = 'active') as staff,
                 (select count(*) from invitations
                   where kind = 'invite' and accepted_at is null and revoked_at is null and expires_at > now()) as invites`)
      ).rows;
      const [totp] = (await tx.execute<{ enabled: boolean }>(sql`select enabled from auth.totp_state(${a.userId})`)).rows;
      return {
        released: !!r!.released,
        typesCount: Number(r!.types),
        assetsCount: Number(r!.assets),
        /** รถที่ยังไม่เคยสั่งพิมพ์สติกเกอร์ QR (ของ token ปัจจุบัน) */
        stickersPending: Number(r!.unprinted),
        totpEnabled: !!totp?.enabled,
        staffCount: Number(r!.staff) + Number(r!.invites),
      };
    });
  }

  /** ค่าบริการระบบของเดือน (6 บาท/คันที่ปล่อยออก) + บิลย้อนหลัง */
  /** FIX-BIL-01c · CSV ครบทุกรายการของเดือน (เดิมหน้าเว็บสร้างจาก 300 แถวแรก) · เดือนตามเขตเวลาร้าน */
  @Get('usage.csv')
  async usageCsv(@Auth() a: AuthCtx, @Res() res: Response, @Query('month') month?: string) {
    if (month !== undefined) parse(monthQ, month);
    const out = await withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const m = month ? sql`${`${month}-01`}::date` : sql`date_trunc('month', now() at time zone ${tz})::date`;
      const from = sql`(${m}::timestamp at time zone ${tz})`;
      const to = sql`((${m} + interval '1 month')::timestamp at time zone ${tz})`;
      const rows = (
        await tx.execute<{ at: string; kind: string; amount: string; code: string; staff: string; ym: string }>(sql`
          select to_char(e.occurred_at at time zone ${tz}, 'YYYY-MM-DD HH24:MI') as at, e.kind, e.amount, a.code, u.display_name as staff,
                 to_char(${m}, 'YYYY-MM') as ym
          from usage_events e join assets a on a.id = e.asset_id join users u on u.id = e.created_by
          where e.occurred_at >= ${from} and e.occurred_at < ${to}
          order by e.occurred_at`)
      ).rows;
      const [ym] = (await tx.execute<{ ym: string }>(sql`select to_char(${m}, 'YYYY-MM') as ym`)).rows;
      return { rows, ym: ym!.ym };
    });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="usage-${out.ym}.csv"`);
    res.send(csv([['เวลา', 'รถ', 'พนักงาน', 'รายการ', 'บาท'], ...out.rows.map((r) => [r.at, r.code, r.staff, r.kind === 'release' ? 'ปล่อยรถ' : 'ยกเลิกใน 15 นาที', (Number(r.amount) / 100).toFixed(2)])]));
  }

  @Get('usage')
  async usage(@Auth() a: AuthCtx, @Query('month') month?: string) {
    if (month !== undefined) parse(monthQ, month);
    return withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const m = month ? sql`${`${month}-01`}::date` : sql`date_trunc('month', now() at time zone ${tz})::date`;
      const from = sql`(${m}::timestamp at time zone ${tz})`;
      const to = sql`((${m} + interval '1 month')::timestamp at time zone ${tz})`;
      const q = async <T>(query: ReturnType<typeof sql>) => (await tx.execute<T & Record<string, unknown>>(query)).rows;

      const [totals] = await q<{ month: string; releases: string; reversals: string; amount: string }>(sql`
        select to_char(${m}, 'YYYY-MM') as month,
               count(*) filter (where kind = 'release') as releases,
               count(*) filter (where kind = 'reversal') as reversals,
               coalesce(sum(amount), 0) as amount
        from usage_events where occurred_at >= ${from} and occurred_at < ${to}`);
      const perDay = await q<{ date: string; n: string }>(sql`
        select (occurred_at at time zone ${tz})::date::text as date, count(*) filter (where kind = 'release') - count(*) filter (where kind = 'reversal') as n
        from usage_events where occurred_at >= ${from} and occurred_at < ${to} group by 1 order by 1`);
      const events = await q<{ occurred_at: Date; kind: string; amount: string; code: string; staff: string; rental_id: string }>(sql`
        select e.occurred_at, e.kind, e.amount, a.code, u.display_name as staff, e.rental_id
        from usage_events e join assets a on a.id = e.asset_id join users u on u.id = e.created_by
        where e.occurred_at >= ${from} and e.occurred_at < ${to}
        order by e.occurred_at desc limit 300`);
      const [ext] = await q<{ n: string }>(sql`
        select count(*) as n from audit_log where action = 'rental.extended' and created_at >= ${from} and created_at < ${to}`);
      const history = await q<{ month: string; releases: string; amount: string }>(sql`
        select to_char((occurred_at at time zone ${tz}), 'YYYY-MM') as month, count(*) filter (where kind = 'release') - count(*) filter (where kind = 'reversal') as releases, sum(amount) as amount
        from usage_events where occurred_at < ${from} and occurred_at >= ${from} - interval '12 months'
        group by 1 order by 1 desc`);

      return {
        month: totals!.month,
        feePerRelease: USAGE_FEE_PER_RELEASE,
        releases: Number(totals!.releases),
        freeCancellations: Number(totals!.reversals),
        billableReleases: Number(totals!.releases) - Number(totals!.reversals),
        amount: Number(totals!.amount),
        extensions: Number(ext?.n ?? 0),
        perDay: perDay.map((d) => ({ date: d.date, releases: Number(d.n) })),
        events: events.map((e) => ({ at: e.occurred_at, kind: e.kind, amount: Number(e.amount), code: e.code, staff: e.staff, rentalId: e.rental_id })),
        // บิลจริงออกโดยแพลตฟอร์มวันที่ 1 ของเดือนถัดไป (สถานะจ่ายเงินอยู่ฝั่งแพลตฟอร์ม · ยังไม่ทำ)
        history: history.map((h) => ({ month: h.month, releases: Number(h.releases), amount: Number(h.amount) })),
      };
    });
  }
}
