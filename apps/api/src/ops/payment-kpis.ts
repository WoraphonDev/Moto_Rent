import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';

/** ใช้ใน overview: จำนวนบิลรอตรวจเงิน / เลยกำหนด / เรื่องช่วยเหลือที่ยังไม่ปิด (นับเฉพาะเรื่องที่ทีมงานคนนั้นเปิดดูได้) */
export async function paymentKpis(db: Db, allTopics = true) {
  const [r] = (
    await db.execute<{ awaiting: number; overdue: number; open_cases: number }>(sql`
      select (select count(distinct invoice_id)::int from platform.payment_reports where status = 'pending') as awaiting,
             (select count(*)::int from platform.invoices i
               where i.status = 'issued' and i.due_at < now()
                 and i.total - (select coalesce(sum(m.amount), 0) from platform.payment_matches m where m.invoice_id = i.id and m.reversed_at is null)
                     - coalesce((select d.amount from platform.invoice_disputes() d where d.invoice_id = i.id), 0) > 0) as overdue,
             (select count(*)::int from platform.support_list('open', 500) c where ${allTopics} or c.topic in ('billing', 'billing_dispute')) as open_cases`)
  ).rows;
  return { awaitingCheck: r?.awaiting ?? 0, overdue: r?.overdue ?? 0, openCases: r?.open_cases ?? 0 };
}
