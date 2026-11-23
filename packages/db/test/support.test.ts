// B8 · support_cases/support_messages RLS ข้ามร้าน · พนักงานเห็นเฉพาะเรื่องตัวเอง
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
async function shop(tag: string) {
  const o = await one<{ org_id: string; user_id: string }>(db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: o.user_id, orgId: o.org_id }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${o.org_id}, ${token}, ${`${tag}.s.${s}`}, 's', 'staff', ${o.user_id}, now() + interval '1 day')`),
  );
  const st = await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`));
  return { orgId: o.org_id, owner: o.user_id, staff: st.user_id };
}
let a: Awaited<ReturnType<typeof shop>>;
let b: Awaited<ReturnType<typeof shop>>;
beforeAll(async () => {
  db = createDb(APP_URL, 3);
  a = await shop('sa');
  b = await shop('sb');
});
afterAll(async () => {
  await db.$client.end();
});

describe('support RLS', () => {
  it('เจ้าของเปิด → พนักงานร้านเดียวกันไม่เห็น · ร้านอื่นไม่เห็น · เปิดในชื่อคนอื่น/ร้านอื่นไม่ได้', async () => {
    const ins = (sh: typeof a, u: string, opened: string, org = sh.orgId) =>
      withTenant(db, { userId: u, orgId: sh.orgId }, (tx) => tx.execute(sql`insert into support_cases (org_id, topic, body, opened_by) values (${org}, 'usage', 'รายละเอียดอย่างน้อยสิบตัว', ${opened})`));
    await ins(a, a.owner, a.owner);
    const read = (sh: typeof a, u: string) => withTenant(db, { userId: u, orgId: sh.orgId }, (tx) => tx.execute(sql`select id from support_cases`));
    expect((await read(a, a.owner)).rows.length).toBe(1);
    expect((await read(a, a.staff)).rows).toHaveLength(0);
    expect((await read(b, b.owner)).rows).toHaveLength(0);
    await expect(ins(a, a.staff, a.owner)).rejects.toThrow();
    await expect(ins(b, b.owner, b.owner, a.orgId)).rejects.toThrow();
  });
});
