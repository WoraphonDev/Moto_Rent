import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';

/** ใช้ใน overview: จำนวนบิลรอตรวจเงิน / เลยกำหนด */
export async function paymentKpis(db: Db) {
  const [r] = (
    await db.execute<{ awaiting: number; overdue: number }>(sql`
      select (select count(distinct invoice_id)::int from platform.payment_reports where status = 'pending') as awaiting,
             (select count(*)::int from platform.invoices i where i.status = 'issued' and i.due_at < now()) as overdue`)
  ).rows;
  return { awaitingCheck: r?.awaiting ?? 0, overdue: r?.overdue ?? 0 };
}
