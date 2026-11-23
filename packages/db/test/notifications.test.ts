// B7 · ตารางแจ้งเตือน (0039/0040): RLS ข้ามร้าน · กล่องแจ้งเตือนเห็นเฉพาะของตัวเอง · พนักงานเปิดแจ้งเตือนไม่ได้
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
// B10: ฟังก์ชันของตัวส่งแจ้งเตือนเรียกได้เฉพาะ role งานเบื้องหลัง (rental_worker)
const WORKER_URL = process.env.DATABASE_WORKER_URL ?? 'postgres://rental_worker_api:rental_worker_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
let worker: Db;
interface Shop {
  orgId: string;
  owner: string;
  staff: string;
}
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
async function shop(tag: string): Promise<Shop> {
  const o = await one<{ org_id: string; user_id: string }>(db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: o.user_id, orgId: o.org_id }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${o.org_id}, ${token}, ${`${tag}.s.${s}`}, 's', 'staff', ${o.user_id}, now() + interval '1 day')`),
  );
  const st = await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`));
  return { orgId: o.org_id, owner: o.user_id, staff: st.user_id };
}
async function rejects(p: Promise<unknown>, pattern: RegExp) {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string } };
    expect(err.cause?.message ?? err.message).toMatch(pattern);
    return;
  }
  throw new Error(`expected rejection matching ${pattern}`);
}

let a: Shop;
let b: Shop;
beforeAll(async () => {
  db = createDb(APP_URL, 3);
  worker = createDb(WORKER_URL, 1);
  a = await shop('na');
  b = await shop('nb');
  // เหตุการณ์ + แจ้งเตือนของเจ้าของร้าน A (ผ่านฟังก์ชันของตัวส่ง) · แอปเขียน outbox ได้แต่อ่านไม่ได้ จึงกำหนด id เอง
  const eventId = randomUUID();
  await withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) => tx.execute(sql`insert into outbox_events (id, org_id, type, payload) values (${eventId}, ${a.orgId}, 'notify.test', '{}')`));
  await worker.execute(sql`select app.notify_insert(${eventId}, ${a.orgId}, ${a.owner}, 'test', 'ทดสอบ', 'body', '/settings/notifications')`);
});
afterAll(async () => {
  await worker.$client.end();
  await db.$client.end();
});

describe('notifications RLS', () => {
  it('เจ้าของ A เห็นแจ้งเตือนตัวเอง · พนักงาน A ไม่เห็น · เจ้าของ B ไม่เห็น', async () => {
    const q = (sh: Shop, u: string) => withTenant(db, { userId: u, orgId: sh.orgId }, (tx) => tx.execute(sql`select id from notifications`));
    expect((await q(a, a.owner)).rows.length).toBeGreaterThanOrEqual(1);
    expect((await q(a, a.staff)).rows).toHaveLength(0);
    expect((await q(b, b.owner)).rows).toHaveLength(0);
  });
  it('แจ้งเตือนสร้างตรงจากแอปไม่ได้ (เฉพาะตัวส่ง)', async () => {
    await rejects(
      withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) => tx.execute(sql`insert into notifications (org_id, user_id, event_id, kind, title, body) values (${a.orgId}, ${a.owner}, ${randomUUID()}, 'x', 'x', 'x')`)),
      /permission denied/,
    );
  });
  it('พนักงานเปิดแจ้งเตือนบนเครื่องไม่ได้ · เจ้าของ B ไม่เห็นเครื่องของร้าน A', async () => {
    const ins = (sh: Shop, u: string) =>
      withTenant(db, { userId: u, orgId: sh.orgId }, (tx) =>
        tx.execute(sql`insert into push_subscriptions (org_id, user_id, endpoint, p256dh, auth) values (${sh.orgId}, ${u}, ${`https://p.example.invalid/${randomUUID()}`}, 'k', 'a')`),
      );
    await rejects(ins(a, a.staff), /row-level security/);
    await ins(a, a.owner);
    const seen = await withTenant(db, { userId: b.owner, orgId: b.orgId }, (tx) => tx.execute(sql`select id from push_subscriptions`));
    expect(seen.rows).toHaveLength(0);
  });
  it('ตั้งค่า: พนักงานแก้ไม่ได้ · เจ้าของเลือกได้เฉพาะผู้จัดการ (พนักงานไม่ได้)', async () => {
    await rejects(
      withTenant(db, { userId: a.staff, orgId: a.orgId }, (tx) => tx.execute(sql`insert into notification_settings (org_id, disabled_kinds) values (${a.orgId}, '{}')`)),
      /row-level security/,
    );
    await rejects(
      withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) => tx.execute(sql`insert into notification_recipients (org_id, user_id) values (${a.orgId}, ${a.staff})`)),
      /row-level security/,
    );
  });
});
