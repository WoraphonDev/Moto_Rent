// อีเมลระบบ (ops › ตั้งค่า): ร้านอ่าน/แก้ตารางตรงไม่ได้ · อ่านค่าที่ใช้ส่งผ่าน auth.mail_settings() · ทีมงานแก้ได้ ลบไม่ได้ · แถวเดียว · บัญชีต้องครบชุด
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const PLATFORM_URL = process.env.DATABASE_PLATFORM_URL ?? 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
let app: Db;
let platform: Db;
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
const clear = () =>
  platform.execute(sql`update platform.mail_settings set enabled = true, host = null, port = null, username = null, password_sealed = null, from_name = null, from_email = null, last_test_at = null, last_test_ok = null, updated_by = null`);

beforeAll(async () => {
  app = createDb(APP_URL, 1);
  platform = createDb(PLATFORM_URL, 1);
  await platform.execute(sql`insert into platform.mail_settings (id) values (true) on conflict do nothing`);
  await clear();
});
afterAll(async () => {
  await clear();
  await app.$client.end();
  await platform.$client.end();
});

describe('อีเมลระบบ · สิทธิ์', () => {
  it('ร้าน (rental_app) อ่าน/แก้ตารางตรงไม่ได้', async () => {
    await rejects(app.execute(sql`select * from platform.mail_settings`), /permission denied/);
    await rejects(app.execute(sql`update platform.mail_settings set enabled = false`), /permission denied/);
  });
  it('ร้านอ่านค่าที่ใช้ส่งผ่าน auth.mail_settings()', async () => {
    await platform.execute(
      sql`update platform.mail_settings set host = 'smtp.x.com', port = 465, username = 'u@x.com', password_sealed = 'v1.a.b.c', from_name = 'ร้าน', from_email = 'u@x.com'`,
    );
    const r = await app.execute<{ host: string; port: number; enabled: boolean }>(sql`select * from auth.mail_settings()`);
    expect(r.rows[0]).toMatchObject({ host: 'smtp.x.com', port: 465, enabled: true });
  });
  it('ทีมงานลบไม่ได้ · เพิ่มแถวที่สองไม่ได้', async () => {
    await rejects(platform.execute(sql`delete from platform.mail_settings`), /permission denied/);
    await rejects(platform.execute(sql`insert into platform.mail_settings (id) values (false)`), /mail_settings_single_row/);
  });
  it('บัญชีต้องครบชุด (ไม่มีรหัสผ่าน = ไม่ได้)', async () => {
    await rejects(platform.execute(sql`update platform.mail_settings set password_sealed = null`), /mail_settings_account_complete/);
  });
});
