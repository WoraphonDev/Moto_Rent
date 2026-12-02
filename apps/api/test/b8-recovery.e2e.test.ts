import { LEGAL_VERSION } from '@rental/core';
// B8 · อีเมลเจ้าของ + กู้บัญชีด้วยอีเมล (AUTH-06/07/08 · SET อีเมล · Q1-B อนุมัติ 2026-11-23)
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { DEV_MAIL_KEY } from '../src/mail/mailer.js';
import { NotifyService } from '../src/notify/notify.service.js';
import { addStaff, json, nobody, signupShop, startApp, suffix, totpSecretOf, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let ownerDb: Db;
let valkey: Redis;
const s = suffix();
const user = `own.${s}`;
const email = `own.${s}@example.test`;
let password = 'Owner-island-2026';

/** อีเมลล่าสุดถึงที่อยู่นี้ (เครื่องทดสอบเก็บไว้ใน Valkey · ไม่ส่งออก) */
async function mailTo(to: string, subjectPart?: string, since = 0) {
  // คำขอกู้ส่งอีเมลแบบไม่รอผล (เวลาตอบเท่ากัน) → รอสั้น ๆ · since = เอาเฉพาะฉบับที่ส่งหลังเวลานี้ (หัวเรื่องเดียวกับฉบับก่อน)
  for (let i = 0; i < 20; i++) {
    const all = (await valkey.lrange(DEV_MAIL_KEY, 0, 199)).map((x) => JSON.parse(x) as { to: string; subject: string; text: string; at: string });
    const m = all.find((x) => x.to === to && (!subjectPart || x.subject.includes(subjectPart)) && new Date(x.at).getTime() >= since);
    if (m) return m;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}
const tokenIn = (text: string, path: string) => new RegExp(`${path}/([A-Za-z0-9_-]{20,})`).exec(text)?.[1] ?? null;
/** เข้าระบบจากเครื่องใหม่ (เจ้าของ = รหัสผ่าน + รหัส 6 หลัก) */
async function ownerLogin(secret: string, pw = password) {
  const a = request.agent(app.getHttpServer());
  const r = await a.post('/v1/auth/login').set(json).send({ identifier: user, password: pw });
  if (r.body.status !== 'totp_required') return { a, r };
  await ownerDb.execute(sql`update user_totp set last_step = null where user_id = (select id from users where username = ${user})`);
  const ok = await a.post('/v1/auth/login/totp').set(json).send({ code: totpCode(secret, currentStep()) });
  return { a, r: ok };
}

beforeAll(async () => {
  app = await startApp();
  valkey = new Redis(process.env.VALKEY_URL!);
  ownerDb = createDb(process.env.DATABASE_OWNER_URL!, 1);
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `rc.${s}`);
});
afterAll(async () => {
  await valkey.quit();
  await ownerDb.$client.end();
  await app.close();
});

describe('AUTH-08 อีเมลตอนสมัคร + ยืนยัน', () => {
  it('สมัครไม่มีอีเมล/อีเมลผิดรูปแบบไม่ได้ · อีเมลซ้ำไม่ได้', async () => {
    const base = { shopName: `E ${s}`, slug: `e-${s}`, username: `e.${s}`, displayName: 'x', password: 'Owner-island-2026', termsVersion: LEGAL_VERSION };
    expect((await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send(base)).status).toBe(400);
    expect((await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send({ ...base, email: 'not-an-email' })).status).toBe(400);
    const dup = await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send({ ...base, email: email.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('email_taken');
  });

  it('สมัครแล้วได้ลิงก์ยืนยัน · ยังไม่ยืนยัน = ขอกู้ไม่ได้ (ตอบเหมือนกัน ไม่ส่งอีเมล) · ยืนยันแล้วลิงก์ใช้ซ้ำไม่ได้', async () => {
    expect((await owner.get('/v1/auth/email')).body).toMatchObject({ verified: false, masked: 'o••@example.test' });
    // แถบบัญชีมากับ me (แสดงพร้อมหน้าแรก): เจ้าของเห็นสถานะ · พนักงานไม่มีช่องนี้
    expect((await owner.get('/v1/auth/me')).body.account).toEqual({ emailVerified: false, mailEnabled: true, recoveryPending: null });
    expect((await staff.get('/v1/auth/me')).body.account).toBeUndefined();
    const before = await valkey.llen(DEV_MAIL_KEY);
    const req0 = await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: user });
    expect(req0.status).toBe(202);
    expect(req0.body).toEqual({ status: 'sent' });
    expect(await valkey.llen(DEV_MAIL_KEY)).toBe(before);
    const m = await mailTo(email, 'ยืนยันอีเมล');
    const token = tokenIn(m!.text, '/verify-email')!;
    expect((await request(app.getHttpServer()).post('/v1/auth/email/verify').set(json).send({ token })).status).toBe(200);
    expect((await owner.get('/v1/auth/email')).body.verified).toBe(true);
    expect((await owner.get('/v1/auth/me')).body.account.emailVerified).toBe(true);
    expect((await request(app.getHttpServer()).post('/v1/auth/email/verify').set(json).send({ token })).status).toBe(404);
  });
});

describe('AUTH-06/07 ลืมรหัสผ่าน (ยังมี 2 ชั้น)', () => {
  it('ชื่อที่ไม่มีอยู่ตอบเหมือนกัน · ลิงก์ → ตั้งรหัสใหม่ → ทุกเครื่องออก · เข้าใหม่ยังต้องใช้ 2 ชั้น · ลิงก์ใช้ซ้ำไม่ได้', async () => {
    expect((await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: `nobody.${s}` })).body).toEqual({ status: 'sent' });
    await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: email });
    const token = tokenIn((await mailTo(email, 'ลิงก์กู้บัญชี'))!.text, '/recover')!;
    const look = await request(app.getHttpServer()).get(`/v1/auth/recovery/${token}`);
    expect(look.body).toMatchObject({ stage: 'choose', username: user });
    const weak = await request(app.getHttpServer()).post(`/v1/auth/recovery/${token}/password`).set(json).send({ password: `${user}99` });
    expect(weak.status).toBe(400);
    password = 'Owner-lagoon-2027';
    expect((await request(app.getHttpServer()).post(`/v1/auth/recovery/${token}/password`).set(json).send({ password })).status).toBe(200);
    expect((await owner.get('/v1/auth/me')).status).toBe(401);
    expect((await request(app.getHttpServer()).get(`/v1/auth/recovery/${token}`)).status).toBe(404);
    const { r } = await ownerLogin(totpSecretOf(owner));
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ok');
  });
});

describe('มือถือ 2 ชั้นหาย: รอ 72 ชม.', () => {
  let session: Agent;
  beforeAll(async () => {
    session = (await ownerLogin(totpSecretOf(owner))).a;
  });

  it('เริ่มรอ → อีเมลมีลิงก์ยกเลิก · เครื่องที่เข้าอยู่เห็นแถบ + กล่องแจ้งเตือน · ยกเลิกจากเครื่อง → ลิงก์ใช้ไม่ได้', async () => {
    await valkey.del(`rl:recovery-id:${user}`);
    const since = Date.now();
    await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: user });
    const token = tokenIn((await mailTo(email, 'ลิงก์กู้บัญชี', since))!.text, '/recover')!;
    const w = await request(app.getHttpServer()).post(`/v1/auth/recovery/${token}/wait`).set(nobody);
    expect(w.body.status).toBe('waiting');
    expect(new Date(w.body.waitUntil).getTime() - Date.now()).toBeGreaterThan(71.9 * 3_600_000);
    expect((await request(app.getHttpServer()).get(`/v1/auth/recovery/${token}`)).body.stage).toBe('waiting');
    expect(await mailTo(email, 'รอ 72', since)).toBeTruthy();
    expect((await session.get('/v1/auth/recovery-pending')).body.pending).toMatchObject({ status: 'waiting' });
    await app.get(NotifyService).runOnce();
    expect((await session.get('/v1/notifications')).body.rows[0].title).toBe('มีคำขอกู้บัญชีเจ้าของ');
    expect((await session.post('/v1/auth/recovery-pending/cancel').set(nobody)).status).toBe(200);
    expect((await request(app.getHttpServer()).get(`/v1/auth/recovery/${token}`)).status).toBe(404);
    expect((await session.get('/v1/auth/recovery-pending')).body.pending).toBeNull();
  });

  it('ครบ 72 ชม. → ลิงก์ใหม่ทางอีเมล → ตั้งรหัส + 2 ชั้น + รหัสสำรองใหม่ · secret เดิมใช้ไม่ได้ · เครื่องเก่าออก', async () => {
    await valkey.del(`rl:recovery-id:${user}`);
    const since = Date.now();
    await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: user });
    const token = tokenIn((await mailTo(email, 'ลิงก์กู้บัญชี', since))!.text, '/recover')!;
    await request(app.getHttpServer()).post(`/v1/auth/recovery/${token}/wait`).set(nobody);
    // ยังไม่ครบ: ตัวส่งไม่ออกลิงก์ใหม่
    expect((await app.get(NotifyService).runOnce()).recovery).toBe(0);
    await ownerDb.execute(sql`update recovery_requests set wait_until = now() - interval '1 minute' where status = 'waiting' and user_id = (select id from users where username = ${user})`);
    expect((await app.get(NotifyService).runOnce()).recovery).toBe(1);
    const ready = tokenIn((await mailTo(email, 'ครบ 72', since))!.text, '/recover')!;
    expect((await request(app.getHttpServer()).get(`/v1/auth/recovery/${ready}`)).body.stage).toBe('ready');
    const begin = await request(app.getHttpServer()).post(`/v1/auth/recovery/${ready}/begin`).set(nobody);
    expect(begin.body.uri).toMatch(/^otpauth:/);
    const bad = await request(app.getHttpServer()).post(`/v1/auth/recovery/${ready}/complete`).set(json).send({ password: 'Owner-reef-2028', code: '000000' });
    expect(bad.body.error).toBe('totp_invalid');
    const done = await request(app.getHttpServer()).post(`/v1/auth/recovery/${ready}/complete`).set(json).send({ password: 'Owner-reef-2028', code: totpCode(begin.body.secret, currentStep()) });
    expect(done.status).toBe(200);
    expect(done.body.backupCodes).toHaveLength(8);
    password = 'Owner-reef-2028';
    expect((await session.get('/v1/auth/me')).status).toBe(401);
    const old = await ownerLogin(totpSecretOf(owner));
    expect(old.r.status).not.toBe(200);
    const fresh = await ownerLogin(begin.body.secret);
    expect(fresh.r.body.status).toBe('ok');
    const audits = await fresh.a.get('/v1/audit?risky=1');
    expect(JSON.stringify(audits.body)).toContain('auth.owner_recovered');
    expect((await request(app.getHttpServer()).post(`/v1/auth/recovery/${ready}/complete`).set(json).send({ password: 'Owner-reef-2029', code: '123456' })).status).toBe(404);
  });
});

describe('เปลี่ยนอีเมล', () => {
  it('ต้องใช้รหัสผ่าน + 2 ชั้น · ยืนยันอีเมลใหม่ → อีเมลเดิมได้ลิงก์ยกเลิก · 72 ชม. ขอกู้ไม่ได้ · ยกเลิก → คืนอีเมลเดิม + ออกทุกเครื่อง · พนักงานเปลี่ยนไม่ได้', async () => {
    const s2 = `${s}m`;
    const o2 = await signupShop(app, s2);
    const mail2 = `own.${s2}@example.test`;
    const verify = tokenIn((await mailTo(mail2, 'ยืนยันอีเมล'))!.text, '/verify-email')!;
    await request(app.getHttpServer()).post('/v1/auth/email/verify').set(json).send({ token: verify });
    const code = async () => {
      await ownerDb.execute(sql`update user_totp set last_step = null where user_id = (select id from users where username = ${`own.${s2}`})`);
      return totpCode(totpSecretOf(o2), currentStep());
    };
    expect((await staff.post('/v1/auth/email/change').set(json).send({ email: `x.${s}@example.test`, password: 'Staff-sunrise-77', code: '123456' })).status).toBe(403);
    const wrongPw = await o2.post('/v1/auth/email/change').set(json).send({ email: `new.${s2}@example.test`, password: 'wrong-password-1', code: await code() });
    expect(wrongPw.status).toBe(401);
    const taken = await o2.post('/v1/auth/email/change').set(json).send({ email, password: 'Owner-island-2026', code: await code() });
    expect(taken.body.error).toBe('email_taken');
    const ch = await o2.post('/v1/auth/email/change').set(json).send({ email: `new.${s2}@example.test`, password: 'Owner-island-2026', code: await code() });
    expect(ch.status).toBe(200);
    expect(ch.body.to).toBe('n••@example.test');
    const confirm = tokenIn((await mailTo(`new.${s2}@example.test`, 'อีเมลใหม่'))!.text, '/email-change')!;
    expect((await request(app.getHttpServer()).post('/v1/auth/email/change/confirm').set(json).send({ token: confirm })).status).toBe(200);
    expect((await o2.get('/v1/auth/email')).body).toMatchObject({ verified: true, masked: 'n••@example.test' });
    // เพิ่งเปลี่ยน: ขอกู้ไปอีเมลใหม่ไม่ได้ (ไม่มีอีเมลส่ง)
    const before = await valkey.llen(DEV_MAIL_KEY);
    await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: `own.${s2}` });
    expect(await valkey.llen(DEV_MAIL_KEY)).toBe(before);
    const cancel = tokenIn((await mailTo(mail2, 'ถูกเปลี่ยน'))!.text, '/email-cancel')!;
    expect((await request(app.getHttpServer()).post('/v1/auth/email/change/cancel').set(json).send({ token: cancel })).status).toBe(200);
    expect((await o2.get('/v1/auth/email')).status).toBe(401);
    const back = (await ownerDb.execute<{ email: string }>(sql`select email from users where username = ${`own.${s2}`}`)).rows[0]!;
    expect(back.email).toBe(mail2);
  });

  it('แอปแก้อีเมลตรง ๆ ไม่ได้ (ข้ามการยืนยัน)', async () => {
    const appDb = createDb(process.env.DATABASE_APP_URL!, 1);
    try {
      await expect(appDb.execute(sql`update users set email = 'x@example.test' where false`)).rejects.toThrow();
    } finally {
      await appDb.$client.end();
    }
  });

  it('ขอกู้ถี่เกินไป → ถูกจำกัด', async () => {
    const id = `ratelimit.${s}`;
    for (let i = 0; i < 3; i++) await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: id });
    const r = await request(app.getHttpServer()).post('/v1/auth/recovery').set(json).send({ identifier: id });
    expect(r.status).toBe(429);
  });
});
