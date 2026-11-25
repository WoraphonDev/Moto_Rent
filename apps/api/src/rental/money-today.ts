import type { Tx } from '@rental/db';
import { sql, type SQL } from 'drizzle-orm';

export const CHANNELS = ['cash', 'promptpay', 'transfer', 'card'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * เงินเข้าแยกช่องทางในช่วงเวลา (สุทธิหลังคืนเงิน) · ชุดเดียวกับ "เงินเข้าวันนี้" บนหน้าหลัก (ช่วง 2e)
 * rows = รับเงิน (+) และคืนเงิน (−) ทีละรายการ · ผลรวม rows ของช่องทาง = total ของช่องทางนั้นเสมอ (FIX-DAY-14)
 */
export async function moneyByChannel(tx: Tx, start: SQL, end: SQL, opts: { names?: boolean } = {}) {
  // ไม่ต้องการชื่อ (หน้าหลักใช้แค่ยอด) = ไม่ join ลูกค้า/พนักงาน
  const names = opts.names !== false;
  const pc = names ? sql`c.full_name` : sql`null::text`;
  const pu = names ? sql`u.display_name` : sql`null::text`;
  const pj = names ? sql`left join customers c on c.id = b.customer_id left join users u on u.id = p.received_by` : sql``;
  const fj = names ? sql`left join customers c on c.id = b.customer_id left join users u on u.id = f.refunded_by` : sql``;
  const rows = (
    await tx.execute<{ kind: string; id: string; at: Date | string; method: string; amount: string; bill_id: string; customer: string | null; by: string | null }>(sql`
      select 'payment' as kind, p.id, p.created_at as at, p.method, p.amount, p.bill_id, ${pc} as customer, ${pu} as by
      from payments p join bills b on b.id = p.bill_id ${pj}
      where p.created_at >= ${start} and p.created_at < ${end}
      union all
      select 'refund', f.id, f.created_at, f.method, -f.amount, f.bill_id, ${pc}, ${pu}
      from refunds f join bills b on b.id = f.bill_id ${fj}
      where f.created_at >= ${start} and f.created_at < ${end}
      order by at desc`)
  ).rows.map((r) => ({ kind: r.kind as 'payment' | 'refund', id: r.id, at: new Date(r.at).toISOString(), method: r.method, amount: Number(r.amount), billId: r.bill_id, customer: r.customer, by: r.by }));
  const channels = CHANNELS.map((method) => {
    const mine = rows.filter((r) => r.method === method);
    return { method, total: mine.reduce((s, r) => s + r.amount, 0), count: mine.filter((r) => r.kind === 'payment').length };
  });
  return { total: channels.reduce((s, c) => s + c.total, 0), channels, rows };
}
