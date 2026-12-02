// ADR 0004 ขั้น 4 · reason_options / drawer_slots: org_id + RLS · ทุกคนในร้านอ่าน · เจ้าของเพิ่ม/แก้ · ไม่มีลบ · ข้ามร้านไม่เห็น
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
type Shop = { orgId: string; owner: string; staff: string };
let a: Shop;
let b: Shop;
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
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
const asOwner = (x: Shop) => ({ orgId: x.orgId, userId: x.owner });
const asStaff = (x: Shop) => ({ orgId: x.orgId, userId: x.staff });

beforeAll(async () => {
  db = createDb(APP_URL, 1);
  a = await shop('rsa');
  b = await shop('rsb');
});
afterAll(async () => {
  await db.$client.end();
});

describe('reason_options', () => {
  it('ร้านใหม่ได้ชุดตั้งต้น 8 ชนิดทันที (trigger ตอนสร้างร้าน)', async () => {
    const r = await withTenant(db, asStaff(a), (tx) => tx.execute<{ n: number }>(sql`select count(distinct kind)::int as n from reason_options`));
    expect(r.rows[0]!.n).toBe(8);
  });
  it('ร้าน B มองไม่เห็นและแก้เหตุผลของร้าน A ไม่ได้', async () => {
    const id = (await withTenant(db, asOwner(a), (tx) => tx.execute<{ id: string }>(sql`select id from reason_options limit 1`))).rows[0]!.id;
    expect((await withTenant(db, asOwner(b), (tx) => tx.execute(sql`select 1 from reason_options where id = ${id}`))).rows).toEqual([]);
    const upd = await withTenant(db, asOwner(b), (tx) => tx.execute(sql`update reason_options set hidden = true where id = ${id}`));
    expect(upd.rowCount).toBe(0);
    await rejects(withTenant(db, asOwner(b), (tx) => tx.execute(sql`insert into reason_options (org_id, kind, label) values (${a.orgId}, 'refund', 'X')`)), /row-level security/);
  });
  it('พนักงานเพิ่ม/แก้ไม่ได้ · ไม่มีใครลบได้', async () => {
    await rejects(withTenant(db, asStaff(a), (tx) => tx.execute(sql`insert into reason_options (org_id, kind, label) values (${a.orgId}, 'refund', 'X')`)), /row-level security/);
    const upd = await withTenant(db, asStaff(a), (tx) => tx.execute(sql`update reason_options set hidden = true`));
    expect(upd.rowCount).toBe(0);
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`delete from reason_options`)), /permission denied/);
  });
  it('นับการใช้: พนักงานได้ว่าง (ประวัติเป็นของเจ้าของ/ผู้จัดการ)', async () => {
    expect((await withTenant(db, asStaff(a), (tx) => tx.execute(sql`select * from app.reason_usage(30)`))).rows).toEqual([]);
  });
});

describe('drawer_slots', () => {
  it('เจ้าของเพิ่มได้ · รูปแบบต้องเป็น A–Z 0–9 - · ซ้ำไม่ได้ (ไม่สนตัวพิมพ์)', async () => {
    await withTenant(db, asOwner(a), (tx) => tx.execute(sql`insert into drawer_slots (org_id, label) values (${a.orgId}, 'A1')`));
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`insert into drawer_slots (org_id, label) values (${a.orgId}, 'a 1')`)), /drawer_slots_label_format/);
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`insert into drawer_slots (org_id, label) values (${a.orgId}, 'A1')`)), /drawer_slots_org_label_key/);
  });
  it('พนักงานอ่านได้ เพิ่มไม่ได้ · ร้าน B ไม่เห็น · ลบไม่ได้', async () => {
    expect((await withTenant(db, asStaff(a), (tx) => tx.execute(sql`select label from drawer_slots`))).rows).toEqual([{ label: 'A1' }]);
    await rejects(withTenant(db, asStaff(a), (tx) => tx.execute(sql`insert into drawer_slots (org_id, label) values (${a.orgId}, 'A2')`)), /row-level security/);
    expect((await withTenant(db, asOwner(b), (tx) => tx.execute(sql`select 1 from drawer_slots`))).rows).toEqual([]);
    await rejects(withTenant(db, asOwner(a), (tx) => tx.execute(sql`delete from drawer_slots`)), /permission denied/);
  });
});
