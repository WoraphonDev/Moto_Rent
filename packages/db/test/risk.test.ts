// ช่วง 2d: เกณฑ์ความเสี่ยง + "ตรวจแล้ว" · เจ้าของเท่านั้น · ข้ามร้านไม่ได้
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;

interface Shop {
  orgId: string;
  owner: string;
  manager: string;
  staff: string;
}
type Who = 'owner' | 'manager' | 'staff';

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
async function one<T>(p: Promise<{ rows: T[] }>): Promise<T> {
  return (await p).rows[0]!;
}
const as = <T>(shop: Shop, who: Who, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, { userId: shop[who], orgId: shop.orgId }, fn);

async function member(orgId: string, owner: string, username: string, role: 'manager' | 'staff') {
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: owner, orgId }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${orgId}, ${token}, ${username}, 'm', ${role}, ${owner}, now() + interval '1 day')`),
  );
  return (await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`))).user_id;
}

async function setupShop(tag: string): Promise<Shop> {
  const { org_id: orgId, user_id: owner } = await one<{ org_id: string; user_id: string }>(
    db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`),
  );
  return { orgId, owner, manager: await member(orgId, owner, `${tag}.m.${s}`, 'manager'), staff: await member(orgId, owner, `${tag}.s.${s}`, 'staff') };
}

let a: Shop;
let b: Shop;
beforeAll(async () => {
  db = createDb(APP_URL);
  a = await setupShop('rk-a');
  b = await setupShop('rk-b');
});
afterAll(async () => {
  await db.$client.end();
});

describe('เกณฑ์ความเสี่ยง', () => {
  it('เจ้าของตั้งได้ · ผู้จัดการ/พนักงานอ่านไม่เห็นและเขียนไม่ได้', async () => {
    await as(a, 'owner', (tx) => tx.execute(sql`insert into risk_settings (org_id, rule_id, params, updated_by) values (${a.orgId}, 'cash_short', '{"mAmount": 5000}', ${a.owner})`));
    for (const who of ['manager', 'staff'] as const) {
      const seen = await as(a, who, (tx) => tx.execute(sql`select * from risk_settings`));
      expect(seen.rows).toHaveLength(0);
      await rejects(as(a, who, (tx) => tx.execute(sql`insert into risk_settings (org_id, rule_id, updated_by) values (${a.orgId}, 'late_cut', ${a[who]})`)), /row-level security/);
      const upd = await as(a, who, (tx) => tx.execute(sql`update risk_settings set enabled = false`));
      expect(upd.rowCount).toBe(0);
    }
  });
  it('ร้านอื่นไม่เห็น · บันทึกในชื่อคนอื่นไม่ได้ · ลบไม่ได้', async () => {
    expect((await as(b, 'owner', (tx) => tx.execute(sql`select * from risk_settings where org_id = ${a.orgId}`))).rows).toHaveLength(0);
    await rejects(as(b, 'owner', (tx) => tx.execute(sql`insert into risk_settings (org_id, rule_id, updated_by) values (${a.orgId}, 'disc', ${b.owner})`)), /row-level security/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`insert into risk_settings (org_id, rule_id, updated_by) values (${a.orgId}, 'disc', ${a.staff})`)), /row-level security/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`delete from risk_settings where org_id = ${a.orgId}`)), /permission denied/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`insert into risk_settings (org_id, rule_id, params, updated_by) values (${a.orgId}, 'refund', '[1]', ${a.owner})`)), /risk_settings_params_object/);
  });
});

describe('ตรวจแล้ว ต่อเรื่องต่อเดือน', () => {
  it('เจ้าของกดได้ · วันที่ต้องเป็นวันแรกของเดือน · ผู้จัดการ/ร้านอื่นไม่เห็น', async () => {
    await as(a, 'owner', (tx) => tx.execute(sql`insert into risk_reviews (org_id, rule_id, month, reviewed_by) values (${a.orgId}, 'cash_short', '2026-11-01', ${a.owner})`));
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`insert into risk_reviews (org_id, rule_id, month, reviewed_by) values (${a.orgId}, 'late_cut', '2026-11-15', ${a.owner})`)), /risk_reviews_month_first/);
    expect((await as(a, 'manager', (tx) => tx.execute(sql`select * from risk_reviews`))).rows).toHaveLength(0);
    await rejects(as(a, 'manager', (tx) => tx.execute(sql`insert into risk_reviews (org_id, rule_id, month, reviewed_by) values (${a.orgId}, 'disc', '2026-11-01', ${a.manager})`)), /row-level security/);
    expect((await as(b, 'owner', (tx) => tx.execute(sql`select * from risk_reviews where org_id = ${a.orgId}`))).rows).toHaveLength(0);
  });
});
