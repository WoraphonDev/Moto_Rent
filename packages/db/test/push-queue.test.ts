// แก้ข้อบกพร่องเดิม (0072): รายการส่งของเครื่องที่ปิดแจ้งเตือนแล้วต้องไม่ค้างคิวจนแจ้งเตือนใหม่ไม่ถูกส่ง
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const WORKER_URL = process.env.DATABASE_WORKER_URL ?? 'postgres://rental_worker_api:rental_worker_dev@localhost:54330/rental';
const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental:rental@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
let worker: Db;
let admin: Db;
let orgId = '';
let owner = '';

const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
const subscribe = (tag: string) =>
  withTenant(db, { userId: owner, orgId }, async (tx) =>
    (await one<{ id: string }>(tx.execute(sql`insert into push_subscriptions (org_id, user_id, endpoint, p256dh, auth) values (${orgId}, ${owner}, ${`https://q.example.invalid/${tag}-${s}`}, 'k', 'a') returning id`))).id,
  );
async function notify() {
  const eventId = randomUUID();
  await withTenant(db, { userId: owner, orgId }, (tx) => tx.execute(sql`insert into outbox_events (id, org_id, type, payload) values (${eventId}, ${orgId}, 'notify.test', '{}')`));
  await worker.execute(sql`select app.notify_insert(${eventId}, ${orgId}, ${owner}, 'test', 'ทดสอบ', 'body', null)`);
}

beforeAll(async () => {
  db = createDb(APP_URL, 2);
  worker = createDb(WORKER_URL, 1);
  admin = createDb(OWNER_URL, 1);
  const o = await one<{ org_id: string; user_id: string }>(db.execute(sql`select * from auth.create_org(${`pq-${s}`}, 'pq', ${`pq.o.${s}`}, 'o', null, 'h')`));
  orgId = o.org_id;
  owner = o.user_id;
});
afterAll(async () => {
  await Promise.all([db.$client.end(), worker.$client.end(), admin.$client.end()]);
});

describe('คิวส่ง push', () => {
  it('รายการของเครื่องที่ปิดแล้ว (เกินขนาดชุดส่ง) ไม่บังแจ้งเตือนใหม่ · จบเป็น failed ไม่ค้าง', async () => {
    const dead = await subscribe('dead');
    for (let i = 0; i < 12; i++) await notify();
    // ปลายทางบอกว่าเครื่องปิดแจ้งเตือน (410) → ปิดเครื่องนั้น
    await admin.execute(sql`update push_subscriptions set disabled_at = now() where id = ${dead}`);
    const live = await subscribe('live');
    await notify();
    const due = (await worker.execute<{ endpoint: string }>(sql`select * from app.push_due(200)`)).rows.map((r) => r.endpoint);
    expect(due).toContain(`https://q.example.invalid/live-${s}`);
    expect(due).not.toContain(`https://q.example.invalid/dead-${s}`);
    const left = await admin.execute<{ status: string; n: number }>(sql`select status, count(*)::int as n from notification_deliveries where subscription_id = ${dead} group by status`);
    expect(left.rows).toEqual([{ status: 'failed', n: 12 }]);
    expect(live).toBeTruthy();
  });
});
