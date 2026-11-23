// FIX-SET-06e · สถานะ cancelled ของคำขอเครื่อง: เจ้าของตั้งได้ · พนักงานแก้แถวเครื่องไม่ได้ (RLS เดิม) · ค่าอื่นนอกรายการไม่ได้
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;
let orgId = '';
let owner = '';
let staff = '';
let deviceId = '';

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

beforeAll(async () => {
  db = createDb(APP_URL, 2);
  const r = await db.execute<{ org_id: string; user_id: string }>(sql`select * from auth.create_org(${`dc-${s}`}, 'dc', ${`dc.o.${s}`}, 'o', null, 'h')`);
  ({ org_id: orgId, user_id: owner } = r.rows[0]!);
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: owner, orgId }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${orgId}, ${token}, ${`dc.s.${s}`}, 's', 'staff', ${owner}, now() + interval '1 day')`),
  );
  staff = (await db.execute<{ user_id: string }>(sql`select * from auth.accept_invitation(${token}, 'h')`)).rows[0]!.user_id;
  deviceId = (
    await withTenant(db, { userId: staff, orgId }, (tx) =>
      tx.execute<{ id: string }>(sql`insert into devices (org_id, secret_hash, name, approval_code, requested_by)
        values (${orgId}, ${`sh-${s}`}, 'มือถือ', 'ABCD', ${staff}) returning id`),
    )
  ).rows[0]!.id;
});
afterAll(async () => {
  await db.$client.end();
});

describe('devices.status cancelled', () => {
  it('พนักงานยกเลิกคำขอของตัวเองไม่ได้ (ไม่มีแถวถูกแก้)', async () => {
    const r = await withTenant(db, { userId: staff, orgId }, (tx) => tx.execute(sql`update devices set status = 'cancelled' where id = ${deviceId}`));
    expect(r.rowCount).toBe(0);
  });

  it('พนักงานรีเซ็ตตัวนับการเดารหัสของตัวเองไม่ได้ (approval_attempts · Codex B2/B3 ข้อ 2)', async () => {
    await withTenant(db, { userId: owner, orgId }, (tx) => tx.execute(sql`update devices set approval_attempts = 4 where id = ${deviceId}`));
    const r = await withTenant(db, { userId: staff, orgId }, (tx) => tx.execute(sql`update devices set approval_attempts = 0 where id = ${deviceId}`));
    expect(r.rowCount).toBe(0);
    const [row] = (await withTenant(db, { userId: owner, orgId }, (tx) => tx.execute<{ n: number }>(sql`select approval_attempts as n from devices where id = ${deviceId}`))).rows;
    expect(row!.n).toBe(4);
  });

  it('สถานะนอกรายการไม่ได้ · เจ้าของตั้ง cancelled ได้', async () => {
    await rejects(withTenant(db, { userId: owner, orgId }, (tx) => tx.execute(sql`update devices set status = 'expired' where id = ${deviceId}`)), /devices_status_check/);
    const r = await withTenant(db, { userId: owner, orgId }, (tx) => tx.execute(sql`update devices set status = 'cancelled' where id = ${deviceId}`));
    expect(r.rowCount).toBe(1);
  });
});
