// วงจรรหัสคำขอสมัคร (migration 0020–0021): signup_attempts · created / abandoned
// ตรวจที่ฐานข้อมูลโดยตรง: resolve ต้องรอธุรกรรมสร้างร้านที่ยังไม่ commit · ปักแล้วคำขอเดิมสร้างไม่ได้ · แอปไม่มีสิทธิ์ตาราง
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
let ownerDb: Db;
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

const createOrg = (tag: string, h: string | null) =>
  db.execute<{ org_id: string; user_id: string }>(sql`select * from auth.create_org(${`${tag}-${s}`}, ${`Shop ${tag}`}, ${`${tag}.o.${s}`}, 'เจ้าของ', null, 'h', ${h})`);
const lookup = async (h: string) => (await db.execute<{ org_id: string; slug: string }>(sql`select * from auth.signup_attempt_lookup(${h})`)).rows;
const resolve = async (h: string) =>
  (await db.execute<{ state: string; org_id: string | null; slug: string | null; username: string | null; password_hash: string | null }>(sql`select * from auth.signup_attempt_resolve(${h})`)).rows[0]!;

async function waitBlocked(pattern: string) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const r = await ownerDb.$client.query<{ n: string }>(`select count(*) as n from pg_stat_activity where wait_event_type = 'Lock' and query ilike $1`, [pattern]);
    if (Number(r.rows[0]!.n) >= 1) return;
    if (Date.now() > deadline) throw new Error('timeout waiting for blocked ' + pattern);
    await new Promise((res) => setImmediate(res));
  }
}

beforeAll(async () => {
  db = createDb(APP_URL, 6);
  ownerDb = createDb(OWNER_URL, 2);
});
afterAll(async () => {
  await db.$client.end();
  await ownerDb.$client.end();
});

describe('สร้างและถามผล', () => {
  it('สร้างร้านด้วยรหัสคำขอ → lookup เจอ · resolve ตอบ created พร้อมชื่อย่อร้าน/ชื่อผู้ใช้', async () => {
    const h = newHash();
    const o = (await createOrg('sa', h)).rows[0]!;
    expect((await lookup(h))[0]).toMatchObject({ org_id: o.org_id, slug: `sa-${s}` });
    expect(await resolve(h)).toMatchObject({ state: 'created', org_id: o.org_id, slug: `sa-${s}`, username: `sa.o.${s}`, password_hash: 'h' });
  });

  it('รหัสที่ไม่เคยใช้ → resolve ปักว่า abandoned · คำขอเดิมที่มาทีหลังสร้างร้านไม่ได้ (ไม่มีร้านค้าง)', async () => {
    const h = newHash();
    expect((await resolve(h)).state).toBe('abandoned');
    await rejects(createOrg('sb', h), /signup_attempts_pkey/);
    const n = await ownerDb.$client.query<{ n: string }>('select count(*) as n from orgs where slug = $1', [`sb-${s}`]);
    expect(Number(n.rows[0]!.n)).toBe(0);
    expect((await resolve(h)).state).toBe('abandoned');
  });

  it('รหัสคำขอเดียวกันสร้างร้านที่สองไม่ได้ · รหัสผิดรูป → ปฏิเสธ', async () => {
    const h = newHash();
    await createOrg('sc', h);
    await rejects(createOrg('sd', h), /signup_attempts_pkey/);
    await rejects(createOrg('sx', 'not-a-hash'), /signup_attempt_invalid/);
    await rejects(resolve('x'), /signup_attempt_invalid/);
  });

  it('เกิน 30 นาที → lookup (ทางกู้) ไม่เจอ แต่ resolve ยังตอบ created ตามจริง', async () => {
    const h = newHash();
    await createOrg('se', h);
    await ownerDb.$client.query(`update signup_attempts set created_at = now() - interval '31 minutes' where attempt_hash = $1`, [h]);
    expect(await lookup(h)).toHaveLength(0);
    expect((await resolve(h)).state).toBe('created');
  });
});

describe('resolve รอธุรกรรมที่ยังไม่ commit', () => {
  it('ธุรกรรมสร้างร้านยังเปิดอยู่ → resolve รอ · commit แล้ว → created', async () => {
    const h = newHash();
    const tx = await db.$client.connect();
    await tx.query('BEGIN');
    await tx.query(`select * from auth.create_org($1, 'Pending', $2, 'o', null, 'h', $3)`, [`sp-${s}`, `sp.o.${s}`, h]);
    let settled = false;
    const pending = resolve(h).finally(() => (settled = true));
    await waitBlocked('%signup_attempt_resolve%');
    expect(settled).toBe(false);
    await tx.query('COMMIT');
    tx.release();
    expect((await pending).state).toBe('created');
  });

  it('ธุรกรรมสร้างร้าน rollback → resolve ตอบ abandoned และปักไว้', async () => {
    const h = newHash();
    const tx = await db.$client.connect();
    await tx.query('BEGIN');
    await tx.query(`select * from auth.create_org($1, 'Rollback', $2, 'o', null, 'h', $3)`, [`sr-${s}`, `sr.o.${s}`, h]);
    const pending = resolve(h);
    await waitBlocked('%signup_attempt_resolve%');
    await tx.query('ROLLBACK');
    tx.release();
    expect((await pending).state).toBe('abandoned');
    await rejects(createOrg('sr2', h), /signup_attempts_pkey/);
  });
});

describe('สิทธิ์', () => {
  it('แอปอ่าน/เขียนตาราง signup_attempts ตรงไม่ได้', async () => {
    await rejects(db.execute(sql`select * from signup_attempts`), /permission denied/);
    await rejects(db.execute(sql`insert into signup_attempts (attempt_hash, state) values (${newHash()}, 'created')`), /permission denied/);
    await rejects(db.execute(sql`update signup_attempts set state = 'abandoned'`), /permission denied/);
  });
});
