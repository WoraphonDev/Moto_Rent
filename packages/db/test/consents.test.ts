// B9 · หลักฐานการยินยอม (0045/0046): บันทึกพร้อมการสร้างร้าน · RLS ข้ามร้าน · เจ้าของอ่านได้ พนักงานอ่านไม่ได้ · แอปเขียน/แก้/ลบตรงไม่ได้
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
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
async function shop(tag: string, version: string | null = 'draft-1'): Promise<Shop> {
  const o = await one<{ org_id: string; user_id: string }>(
    db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h', null, ${`${tag}.${s}@example.test`}, ${version})`),
  );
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
const asOwner = (x: Shop) => ({ userId: x.owner, orgId: x.orgId });

let a: Shop;
let b: Shop;
beforeAll(async () => {
  db = createDb(APP_URL, 3);
  worker = createDb(WORKER_URL, 1);
  a = await shop('csa');
  b = await shop('csb');
});
afterAll(async () => {
  await db.$client.end();
  await worker.$client.end();
});

describe('consents', () => {
  it('สร้างร้าน 9 ช่อง → ข้อกำหนด + ความเป็นส่วนตัว ฉบับที่ยอมรับ ผูกเจ้าของ', async () => {
    const rows = await withTenant(db, asOwner(a), async (tx) => (await tx.execute<{ document: string; version: string; user_id: string }>(sql`select document, version, user_id from consents order by document`)).rows);
    expect(rows).toEqual([
      { document: 'privacy', version: 'draft-1', user_id: a.owner },
      { document: 'terms', version: 'draft-1', user_id: a.owner },
    ]);
  });

  it('ไม่มีเลขฉบับ → ไม่สร้างร้าน (ธุรกรรมเดียว)', async () => {
    await rejects(shop('csc', null), /terms_version/);
    await rejects(db.execute(sql`select * from auth.create_org(${`csc-${s}`}, 'c', ${`csc2.o.${s}`}, 'o', null, 'h', null, ${`csc2.${s}@example.test`}, ${''})`), /terms_version/);
    // ชื่อร้านเดิมยังว่าง = ไม่มีอะไรค้าง
    const ok = await one<{ org_id: string }>(db.execute(sql`select * from auth.create_org(${`csc-${s}`}, 'c', ${`csc3.o.${s}`}, 'o', null, 'h', null, ${`csc3.${s}@example.test`}, 'draft-1')`));
    expect(ok.org_id).toBeTruthy();
  });

  it('ข้ามร้านไม่เห็น · พนักงานไม่เห็น', async () => {
    const other = await withTenant(db, asOwner(b), async (tx) => (await tx.execute<{ org_id: string }>(sql`select org_id from consents`)).rows);
    expect(other.every((r) => r.org_id === b.orgId)).toBe(true);
    expect(other.length).toBe(2);
    const staffRows = await withTenant(db, { userId: a.staff, orgId: a.orgId }, async (tx) => (await tx.execute(sql`select 1 from consents`)).rows);
    expect(staffRows.length).toBe(0);
  });

  it('แอปเพิ่ม/แก้/ลบตรงไม่ได้', async () => {
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`insert into consents (org_id, user_id, document, version) values (${a.orgId}, ${a.owner}, 'terms', 'x')`)), /permission denied/);
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`update consents set version = 'x'`)), /permission denied/);
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`delete from consents`)), /permission denied/);
  });

  it('ลบคำขอสมัครเก่า: ตั้งสั้นกว่า 30 วันไม่ได้', async () => {
    await rejects(worker.execute(sql`select app.purge_signup_attempts(1)`), /retention_too_short/);
    const r = await one<{ n: number }>(worker.execute(sql`select app.purge_signup_attempts(90) as n`));
    expect(r.n).toBeGreaterThanOrEqual(0);
  });
});
