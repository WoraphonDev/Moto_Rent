// โหมดฝึกปล่อยรถ (migration 0103–0104): กติกาที่ฐานข้อมูลบังคับเอง
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db, type Tx } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;

interface Shop {
  orgId: string;
  owner: string;
  staff: string;
  staff2: string;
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
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
const as = <T>(sh: Shop, who: 'owner' | 'staff' | 'staff2', fn: (tx: Tx) => Promise<T>) => withTenant(db, { userId: sh[who], orgId: sh.orgId }, fn);

async function setupShop(tag: string): Promise<Shop> {
  const o = await one<{ org_id: string; user_id: string }>(db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  const invite = async (u: string) => {
    const token = randomBytes(8).toString('hex');
    await withTenant(db, { userId: o.user_id, orgId: o.org_id }, (tx) =>
      tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
        values (${o.org_id}, ${token}, ${`${tag}.${u}.${s}`}, ${u}, 'staff', ${o.user_id}, now() + interval '1 day')`),
    );
    return (await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`))).user_id;
  };
  return { orgId: o.org_id, owner: o.user_id, staff: await invite('s'), staff2: await invite('t') };
}

let a: Shop;
let b: Shop;
beforeAll(async () => {
  db = createDb(APP_URL, 4);
  a = await setupShop('fa');
  b = await setupShop('fb');
});
afterAll(async () => {
  await db.$client.end();
});

const insert = (sh: Shop, who: 'owner' | 'staff' | 'staff2', userId: string, step: string, orgId = sh.orgId) =>
  as(sh, who, (tx) => tx.execute(sql`insert into practice_steps (org_id, user_id, step) values (${orgId}, ${userId}, ${step})`));

describe('practice_steps', () => {
  it('พนักงานบันทึกได้เฉพาะของตัวเอง · ขั้นนอกรายการไม่ได้', async () => {
    await insert(a, 'staff', a.staff, 'scan');
    await rejects(insert(a, 'staff', a.staff2, 'scan'), /row-level security/);
    await rejects(insert(a, 'owner', a.staff, 'photos'), /row-level security/);
    await rejects(insert(a, 'staff', a.staff, 'release'), /practice_steps_step_check/);
  });

  it('พนักงานเห็นแค่ของตัวเอง · เจ้าของเห็นทั้งร้าน · ร้านอื่นไม่เห็น', async () => {
    await insert(a, 'staff2', a.staff2, 'scan');
    const mine = await as(a, 'staff', (tx) => tx.execute<{ user_id: string }>(sql`select user_id from practice_steps`));
    expect(mine.rows.map((r) => r.user_id)).toEqual([a.staff]);
    const all = await as(a, 'owner', (tx) => tx.execute(sql`select 1 from practice_steps`));
    expect(all.rows).toHaveLength(2);
    const other = await withTenant(db, { userId: b.owner, orgId: b.orgId }, (tx) => tx.execute(sql`select 1 from practice_steps`));
    expect(other.rows).toHaveLength(0);
  });

  it('บันทึกลงร้านอื่นไม่ได้ (ใช้ org_id ร้าน B ขณะอยู่ร้าน A)', async () => {
    await rejects(insert(a, 'staff', a.staff, 'deposit', b.orgId), /row-level security/);
  });

  it('ฝึกซ้ำ: แก้ได้แค่เวลาล่าสุด · เปลี่ยนขั้น/เวลาแรกไม่ได้ · คนอื่นแก้ของเราไม่ได้ · ลบไม่ได้', async () => {
    const up = await as(a, 'staff', (tx) => tx.execute(sql`update practice_steps set last_done_at = now() where user_id = ${a.staff} and step = 'scan'`));
    expect(up.rowCount).toBe(1);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update practice_steps set step = 'shift' where user_id = ${a.staff}`)), /forbidden_field/);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update practice_steps set first_done_at = now() - interval '1 day' where user_id = ${a.staff}`)), /forbidden_field/);
    const owner = await as(a, 'owner', (tx) => tx.execute(sql`update practice_steps set last_done_at = now() where user_id = ${a.staff}`));
    expect(owner.rowCount).toBe(0);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`delete from practice_steps where user_id = ${a.staff}`)), /permission denied/);
  });
  it('บัญชีที่ปิดแล้ว อ่าน/บันทึกไม่ได้', async () => {
    await withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) => tx.execute(sql`update memberships set status = 'closed' where org_id = ${a.orgId} and user_id = ${a.staff2}`));
    await rejects(insert(a, 'staff2', a.staff2, 'photos'), /row-level security/);
    const r = await as(a, 'staff2', (tx) => tx.execute(sql`select 1 from practice_steps`));
    expect(r.rows).toHaveLength(0);
  });
});
