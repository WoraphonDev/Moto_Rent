import { expectedCash } from '@rental/core';
import { cashShifts, type Tx } from '@rental/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AuthCtx } from '../auth/context.js';

/**
 * กะเงินสดที่เปิดอยู่ของผู้ใช้นี้ · ไม่มีก็เปิดให้อัตโนมัติ (เงินทอนตั้งต้น 0)
 * เรียกทุกครั้งที่มีเงินสดเข้า/ออก จึงไม่มีเงินสดที่หลุดนอกกะ
 * (now() ในธุรกรรมเดียวกัน = เวลาเดียวกับรายการเงิน จึงอยู่ในช่วงกะแน่นอน)
 */
export async function ensureShift(tx: Tx, a: Pick<AuthCtx, 'orgId' | 'userId'>): Promise<string> {
  await tx.insert(cashShifts).values({ orgId: a.orgId, userId: a.userId, openingFloat: 0 }).onConflictDoNothing();
  const [s] = await tx
    .select({ id: cashShifts.id })
    .from(cashShifts)
    .where(and(eq(cashShifts.orgId, a.orgId), eq(cashShifts.userId, a.userId), isNull(cashShifts.closedAt)));
  return s!.id;
}

export interface LedgerLine {
  at: Date;
  kind: 'float' | 'payment' | 'deposit_in' | 'deposit_out' | 'refund_out';
  label: string;
  amount: number;
  rentalId: string | null;
  billId: string | null;
}

/**
 * รายการเงินสดเข้า–ออกของกะ (คนเปิดกะ · ช่วงเปิดกะถึงปิดกะ หรือถึงตอนนี้)
 * คิดที่เซิร์ฟเวอร์เสมอ ไม่เชื่อตัวเลขจากเครื่อง
 */
export async function shiftLedger(tx: Tx, shift: typeof cashShifts.$inferSelect) {
  const until = shift.closedAt ? sql`${shift.closedAt.toISOString()}::timestamptz` : sql`now()`;
  const from = sql`${shift.openedAt.toISOString()}::timestamptz`;
  const rows = await tx.execute<{ at: Date; kind: LedgerLine['kind']; label: string; amount: string; rental_id: string | null; bill_id: string | null }>(sql`
    select p.created_at as at, 'payment' as kind, 'รับเงิน · ' || c.full_name as label, p.amount, null::uuid as rental_id, p.bill_id
      from payments p join bills b on b.id = p.bill_id join customers c on c.id = b.customer_id
      where p.method = 'cash' and p.received_by = ${shift.userId} and p.created_at >= ${from} and p.created_at <= ${until}
    union all
    select r.created_at, 'deposit_in', 'มัดจำเงินสด · ' || coalesce(codes.list, '') || ' · ' || c.full_name, r.deposit, r.id, null
      from rentals r join customers c on c.id = r.customer_id
      left join lateral (select string_agg(a.code, ', ' order by a.code) as list from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) codes on true
      where r.deposit_method = 'cash' and r.created_by = ${shift.userId} and r.created_at >= ${from} and r.created_at <= ${until}
    union all
    select r.deposit_returned_at, 'deposit_out', 'คืนมัดจำ · ' || coalesce(codes.list, '') || ' · ' || c.full_name, -r.deposit, r.id, null
      from rentals r join customers c on c.id = r.customer_id
      left join lateral (select string_agg(a.code, ', ' order by a.code) as list from rental_items ri join assets a on a.id = ri.asset_id where ri.rental_id = r.id) codes on true
      where r.deposit_method = 'cash' and r.deposit_returned_by = ${shift.userId} and r.deposit_returned_at >= ${from} and r.deposit_returned_at <= ${until}
    union all
    select f.created_at, 'refund_out', 'คืนเงินลูกค้า · ' || c.full_name, -f.amount, null, f.bill_id
      from refunds f join bills b on b.id = f.bill_id join customers c on c.id = b.customer_id
      where f.method = 'cash' and f.refunded_by = ${shift.userId} and f.created_at >= ${from} and f.created_at <= ${until}
    order by 1`);
  const lines: LedgerLine[] = [
    { at: shift.openedAt, kind: 'float', label: 'เงินทอนตั้งต้น', amount: shift.openingFloat, rentalId: null, billId: null },
    ...rows.rows.map((r) => ({ at: new Date(r.at), kind: r.kind, label: r.label, amount: Number(r.amount), rentalId: r.rental_id, billId: r.bill_id })),
  ];
  const sum = (k: LedgerLine['kind']) => lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0);
  const expected = expectedCash({ openingFloat: shift.openingFloat, cashPayments: sum('payment'), depositsIn: sum('deposit_in'), depositsOut: -sum('deposit_out'), refundsOut: -sum('refund_out') });
  return { lines, expected };
}
