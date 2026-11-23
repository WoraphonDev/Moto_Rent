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

describe('auth.signup_recovery_claim (ตรวจภายใต้ lock แถวผู้ใช้ · migration 0022)', () => {
  const claim = async (h: string, pw = 'h') => (await db.execute<{ org_id: string; user_id: string }>(sql`select * from auth.signup_recovery_claim(${h}, ${pw})`)).rows;
  async function shopWith(tag: string) {
    const h = newHash();
    const o = (await createOrg(tag, h)).rows[0]!;
    return { h, ...o };
  }

  it('ครบทุกเงื่อนไข → คืนร้าน/เจ้าของ', async () => {
    const x = await shopWith('ca');
    expect(await claim(x.h)).toEqual([{ org_id: x.org_id, user_id: x.user_id }]);
  });

  it('hash รหัสผ่านไม่ใช่ตัวที่ตรวจผ่าน → ไม่คืน', async () => {
    const x = await shopWith('cb');
    expect(await claim(x.h, 'other-hash')).toHaveLength(0);
  });

  it('เปิด 2 ชั้นแล้ว / บัญชีถูกปิด / สมาชิกถูกปิด / ร้านถูกระงับ / เกิน 30 นาที / ปักว่าไม่สร้าง → ไม่คืน', async () => {
    const t = await shopWith('cc');
    await ownerDb.$client.query(`insert into user_totp (user_id, secret_enc, enabled_at) values ($1, 'x', now())`, [t.user_id]);
    expect(await claim(t.h)).toHaveLength(0);

    const d = await shopWith('cd');
    await ownerDb.$client.query('update users set disabled_at = now() where id = $1', [d.user_id]);
    expect(await claim(d.h)).toHaveLength(0);

    const m = await shopWith('ce');
    await ownerDb.$client.query(`update memberships set status = 'closed', closed_at = now() where user_id = $1`, [m.user_id]);
    expect(await claim(m.h)).toHaveLength(0);

    const o = await shopWith('cf');
    await ownerDb.$client.query(`update orgs set status = 'suspended' where id = $1`, [o.org_id]);
    expect(await claim(o.h)).toHaveLength(0);

    const e = await shopWith('cg');
    await ownerDb.$client.query(`update signup_attempts set created_at = now() - interval '31 minutes' where attempt_hash = $1`, [e.h]);
    expect(await claim(e.h)).toHaveLength(0);

    const n = newHash();
    await resolve(n);
    expect(await claim(n)).toHaveLength(0);
  });

  it('claim ถือ lock แถวผู้ใช้จนธุรกรรมจบ → เปิด 2 ชั้น (totp_check enable) ต้องรอ', async () => {
    const x = await shopWith('ch');
    await ownerDb.$client.query(`insert into user_totp (user_id, secret_enc) values ($1, 'x')`, [x.user_id]);
    const tx = await db.$client.connect();
    await tx.query('BEGIN');
    expect((await tx.query('select * from auth.signup_recovery_claim($1, $2)', [x.h, 'h'])).rows).toHaveLength(1);
    let settled = false;
    const enable = db.execute(sql`select auth.totp_check(${x.user_id}, true, 1, true, null, 5, 15) as r`).finally(() => (settled = true));
    await waitBlocked('%totp_check%');
    expect(settled).toBe(false);
    await tx.query('COMMIT');
    tx.release();
    expect((await enable).rows[0]).toEqual({ r: 'ok' });
  });
});

describe('สิทธิ์ของฟังก์ชัน', () => {
  it('ฟังก์ชันรหัสคำขอ: rental_app เรียกได้ · PUBLIC เรียกไม่ได้ · เป็น SECURITY DEFINER และกำหนด search_path', async () => {
    const r = await ownerDb.$client.query<{ fn: string; app: boolean; public_exec: boolean; definer: boolean; path_set: boolean }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('rental_app', p.oid, 'EXECUTE') as app,
              coalesce(exists(select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'), true) as public_exec,
              p.prosecdef as definer,
              exists(select 1 from unnest(p.proconfig) c where c like 'search_path=%') as path_set
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'auth' and p.proname in ('create_org', 'signup_attempt_resolve', 'signup_attempt_lookup', 'signup_recovery_claim', 'totp_check')`,
    );
    expect(r.rows.map((x) => x.fn).sort()).toEqual([
      'auth.create_org(text,text,text,text,text,text,text)',
      // B8 (0042) · ตัวรับอีเมลเจ้าของ เรียกตัว 7 ช่องข้างใน · ต้องปิด PUBLIC/เป็น DEFINER เหมือนกัน
      'auth.create_org(text,text,text,text,text,text,text,text)',
      // B9 (0046) · + เลขฉบับที่ยินยอม · บันทึก consents ในธุรกรรมเดียวกัน
      'auth.create_org(text,text,text,text,text,text,text,text,text)',
      'auth.signup_attempt_lookup(text)',
      'auth.signup_attempt_resolve(text)',
      'auth.signup_recovery_claim(text,text)',
      'auth.totp_check(uuid,boolean,bigint,boolean,uuid,integer,integer)',
    ]);
    for (const f of r.rows) expect(f, f.fn).toMatchObject({ app: true, public_exec: false, definer: true, path_set: true });
  });
});

describe('สิทธิ์', () => {
  it('แอปอ่าน/เขียนตาราง signup_attempts ตรงไม่ได้', async () => {
    await rejects(db.execute(sql`select * from signup_attempts`), /permission denied/);
    await rejects(db.execute(sql`insert into signup_attempts (attempt_hash, state) values (${newHash()}, 'created')`), /permission denied/);
    await rejects(db.execute(sql`update signup_attempts set state = 'abandoned'`), /permission denied/);
  });
});
