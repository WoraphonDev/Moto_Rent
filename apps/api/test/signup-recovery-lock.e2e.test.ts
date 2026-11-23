import { LEGAL_VERSION } from '@rental/core';
// การกู้การสมัคร vs เปิด 2 ชั้น/เปลี่ยนรหัสผ่าน/ปิดบัญชี พร้อมกัน (Friday re-review 2026-11-23 · P1 TOCTOU)
// จุดตัดสินลำดับ = lock แถว users ของเจ้าของ (migration 0022) · ตัวกั้นแบบ lock ตาราง/แถว + รอ pg_stat_activity (ไม่ใช้ sleep)
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { closeOwner, hold, holdTx, owner, start, waitBlocked } from './barrier.js';
import { json, nobody, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
const s = suffix();
const PW = 'Coconut-Beach-77';
const agent = () => request.agent(app.getHttpServer());
/** เบราว์เซอร์อื่นที่มีรหัสเครื่องของตัวเอง (การกู้ต้องเพิ่มเครื่องใหม่) */
const otherBrowser = () => ({ a: agent(), cookie: `rd=${randomBytes(24).toString('base64url')}` });

async function newShop(tag: string) {
  const k = randomBytes(32).toString('base64url');
  const o = agent();
  const r = await o.post('/v1/auth/signup').set(json).send({ shopName: `Lock ${tag} ${s}`, slug: `lock-${tag}-${s}`, username: `lock${tag}.${s}`, email: `lock${tag}.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: PW, attempt: k });
  expect(r.status).toBe(201);
  return { k, o, orgId: r.body.orgId as string, userId: r.body.userId as string, username: `lock${tag}.${s}` };
}
const q = async <T>(text: string, params: unknown[]) => (await owner().$client.query(text, params)).rows as T[];
const deviceCount = async (orgId: string) => Number((await q<{ n: string }>('select count(*) as n from devices where org_id = $1', [orgId]))[0]!.n);
const recoveredAudits = async (orgId: string) => Number((await q<{ n: string }>(`select count(*) as n from audit_log where org_id = $1 and action = 'auth.signup_recovered'`, [orgId]))[0]!.n);
async function totpSetup(o: Agent) {
  const r = await o.post('/v1/auth/2fa/setup').set(nobody);
  expect(r.status).toBe(200);
  return r.body.secret as string;
}

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED;
  app = await startApp();
});
afterAll(async () => {
  await app.close();
  await closeOwner();
});

describe('การกู้ถือ lock แล้ว · เปิด 2 ชั้นมาทีหลัง (ลำดับตามรายงาน)', () => {
  it('การกู้ตรวจผ่านแล้วถูกหยุดก่อนเพิ่มเครื่อง → เปิด 2 ชั้นต้องรอ (ทำไม่ได้กลางทาง) → ปล่อย → การกู้จบก่อน แล้ว 2 ชั้นจึงเปิด', async () => {
    const shop = await newShop('t1');
    const secret = await totpSetup(shop.o);
    const gate = await hold('devices IN SHARE MODE');
    const x = otherBrowser();
    const rec = start(x.a.post('/v1/auth/signup/resolve').set(json).set('Cookie', x.cookie).send({ attempt: shop.k, password: PW }));
    await waitBlocked('%insert into "devices"%', 1);
    const enable = start(shop.o.post('/v1/auth/2fa/enable').set(json).send({ code: totpCode(secret, currentStep()) }));
    // เปิด 2 ชั้นถูกกั้นด้วย lock แถวผู้ใช้ที่การกู้ถืออยู่ ไม่ใช่สำเร็จไปก่อน (ต่างจาก 89d09fe ที่ enable ได้ 200 ระหว่างนี้)
    await waitBlocked('%totp_check%', 1);
    expect(enable.settled()).toBe(false);
    await gate.release();
    const [r, e] = await Promise.all([rec.result, enable.result]);
    expect(r.status).toBe(200);
    expect(r.body.recovered).toBe(true);
    expect(e.status).toBe(200);
    // ลำดับที่เกิดจริง: session ของการกู้ถูกสร้างก่อน 2 ชั้นเปิด
    const [t] = await q<{ ok: boolean }>(
      `select (select max(created_at) from sessions where user_id = $1 and device_id <> (select id from devices where org_id = $2 order by created_at limit 1))
              < (select enabled_at from user_totp where user_id = $1) as ok`,
      [shop.userId, shop.orgId],
    );
    expect(t!.ok).toBe(true);
    // หลัง 2 ชั้นเปิด ทางกู้ปิด
    const y = otherBrowser();
    const after = await y.a.post('/v1/auth/signup/resolve').set(json).set('Cookie', y.cookie).send({ attempt: shop.k, password: PW });
    expect(after.status).toBe(409);
    expect(after.body.error).toBe('signup_attempt_unrecoverable');
  });
});

describe('เปิด 2 ชั้นถือ lock แล้ว · การกู้มาทีหลัง', () => {
  it('เปิด 2 ชั้นถูกหยุดหลังล็อกแถวผู้ใช้ → การกู้ต้องรอ → ปล่อย → 2 ชั้นเปิด → การกู้เห็นค่าใหม่ ไม่เพิ่มเครื่อง ไม่ออก session', async () => {
    const shop = await newShop('t2');
    const secret = await totpSetup(shop.o);
    const devicesBefore = await deviceCount(shop.orgId);
    const gate = await hold('user_totp IN EXCLUSIVE MODE');
    const enable = start(shop.o.post('/v1/auth/2fa/enable').set(json).send({ code: totpCode(secret, currentStep()) }));
    await waitBlocked('%totp_check%', 1);
    const x = otherBrowser();
    const rec = start(x.a.post('/v1/auth/signup/resolve').set(json).set('Cookie', x.cookie).send({ attempt: shop.k, password: PW }));
    await waitBlocked('%signup_recovery_claim%', 1);
    expect(rec.settled()).toBe(false);
    await gate.release();
    const [e, r] = await Promise.all([enable.result, rec.result]);
    expect(e.status).toBe(200);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('signup_attempt_unrecoverable');
    expect((await x.a.get('/v1/auth/me').set('Cookie', x.cookie)).status).toBe(401);
    expect(await deviceCount(shop.orgId)).toBe(devicesBefore);
    expect(await recoveredAudits(shop.orgId)).toBe(0);
  });
});

describe('เปลี่ยนรหัสผ่าน / ปิดบัญชี ระหว่างการกู้', () => {
  it('รหัสผ่านเปลี่ยน (commit หลังการกู้ตรวจรหัสแล้ว) → การกู้รอ lock แล้วเห็นว่า hash เปลี่ยน → ไม่ได้สิทธิ์', async () => {
    const shop = await newShop('t3');
    const gate = await holdTx([`update users set password_hash = $1 where id = $2`, ['changed-elsewhere', shop.userId]]);
    const x = otherBrowser();
    const rec = start(x.a.post('/v1/auth/signup/resolve').set(json).set('Cookie', x.cookie).send({ attempt: shop.k, password: PW }));
    await waitBlocked('%signup_recovery_claim%', 1);
    await gate.release();
    const r = await rec.result;
    expect(r.status).toBe(409);
    expect((await x.a.get('/v1/auth/me').set('Cookie', x.cookie)).status).toBe(401);
    expect(await recoveredAudits(shop.orgId)).toBe(0);
  });

  it('บัญชีถูกปิด (commit ระหว่างการกู้) → ไม่ได้สิทธิ์', async () => {
    const shop = await newShop('t4');
    const gate = await holdTx([`update users set disabled_at = now() where id = $1`, [shop.userId]]);
    const x = otherBrowser();
    const rec = start(x.a.post('/v1/auth/signup/resolve').set(json).set('Cookie', x.cookie).send({ attempt: shop.k, password: PW }));
    await waitBlocked('%signup_recovery_claim%', 1);
    await gate.release();
    const r = await rec.result;
    expect(r.status).toBe(409);
    expect((await x.a.get('/v1/auth/me').set('Cookie', x.cookie)).status).toBe(401);
    expect(await recoveredAudits(shop.orgId)).toBe(0);
  });
});
