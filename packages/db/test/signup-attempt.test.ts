// รหัสคำขอสมัคร (migration 0018–0019): เก็บ hash ตอนสร้างร้าน · ค้นได้ภายใน 30 นาที · แอปแก้ไม่ได้ · ข้ามร้านไม่เห็น
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
const newHash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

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

async function shop(tag: string, attemptHash: string | null) {
  const r = await db.execute<{ org_id: string; user_id: string }>(
    sql`select * from auth.create_org(${`${tag}-${s}`}, ${`Shop ${tag}`}, ${`${tag}.o.${s}`}, 'เจ้าของ', null, 'h', ${attemptHash})`,
  );
  return { orgId: r.rows[0]!.org_id, owner: r.rows[0]!.user_id };
}
const lookup = async (h: string) => (await db.execute<{ org_id: string; slug: string; username: string; password_hash: string }>(sql`select * from auth.signup_attempt_lookup(${h})`)).rows;

const hA = newHash();
let a: { orgId: string; owner: string };
let b: { orgId: string; owner: string };
beforeAll(async () => {
  db = createDb(APP_URL, 4);
  a = await shop('sa', hA);
  b = await shop('sb', newHash());
});
afterAll(async () => {
  await db.$client.end();
});

describe('auth.signup_attempt_lookup', () => {
  it('รหัสคำขอตรง → ได้ร้านกับเจ้าของที่สร้างจากคำขอนั้น', async () => {
    const rows = await lookup(hA);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_id: a.orgId, slug: `sa-${s}`, username: `sa.o.${s}`, password_hash: 'h' });
  });

  it('รหัสที่ไม่มี / ผิดรูป → ว่าง', async () => {
    expect(await lookup(newHash())).toHaveLength(0);
    expect(await lookup('x')).toHaveLength(0);
  });

  it('ร้านที่สร้างนานเกิน 30 นาที → ค้นไม่เจอ', async () => {
    const h = newHash();
    const old = await shop('so', h);
    await withTenant(db, { userId: old.owner, orgId: old.orgId }, (tx) => tx.execute(sql`update orgs set created_at = now() - interval '31 minutes' where id = ${old.orgId}`));
    expect(await lookup(h)).toHaveLength(0);
  });

  it('ร้านที่ไม่ได้สมัครผ่านรหัสคำขอ (null) ไม่ถูกค้นเจอด้วยค่าใด ๆ', async () => {
    await shop('sn', null);
    expect(await lookup('')).toHaveLength(0);
  });
});

describe('ความปลอดภัยของรหัสคำขอ', () => {
  it('ใช้รหัสคำขอเดียวกันสร้างร้านที่สองไม่ได้', async () => {
    await rejects(db.execute(sql`select * from auth.create_org(${`sd-${s}`}, 'd', ${`sd.o.${s}`}, 'o', null, 'h', ${hA})`), /orgs_signup_attempt_key/);
  });

  it('รหัสคำขอผิดรูป → ปฏิเสธ', async () => {
    await rejects(db.execute(sql`select * from auth.create_org(${`sx-${s}`}, 'x', ${`sx.o.${s}`}, 'o', null, 'h', 'not-a-hash')`), /signup_attempt_invalid/);
  });

  it('เจ้าของร้านเปลี่ยนรหัสคำขอของร้านตัวเองเป็นค่าอื่นไม่ได้ (ล้างเป็น null ได้)', async () => {
    const h = newHash();
    const c = await shop('sc', h);
    await rejects(
      withTenant(db, { userId: c.owner, orgId: c.orgId }, (tx) => tx.execute(sql`update orgs set signup_attempt_hash = ${newHash()} where id = ${c.orgId}`)),
      /signup_attempt_immutable/,
    );
    await withTenant(db, { userId: c.owner, orgId: c.orgId }, (tx) => tx.execute(sql`update orgs set signup_attempt_hash = null where id = ${c.orgId}`));
    expect(await lookup(h)).toHaveLength(0);
  });

  it('เจ้าของร้าน A ไม่เห็นรหัสคำขอ/ร้านของร้าน B', async () => {
    const rows = await withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) =>
      tx.execute<{ id: string }>(sql`select id, signup_attempt_hash from orgs where id = ${b.orgId}`),
    );
    expect(rows.rows).toHaveLength(0);
  });
});
