import { LEGAL_VERSION } from '@rental/core';
// E · คนอื่น/เบราว์เซอร์อื่นยึดร้านที่เพิ่งสมัครไม่ได้ ด้วย slug, ชื่อผู้ใช้ หรือรหัสคำขอเพียงอย่างเดียว
// แยกไฟล์เพราะเพดานสมัคร 5 ครั้ง/ชม./IP (startApp ล้างตัวนับให้ทุกไฟล์)
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
const s = suffix();
const k = randomBytes(32).toString('base64url');
const browser = (): Agent => request.agent(app.getHttpServer());
const payload = { shopName: `Claim ${s}`, slug: `claim-${s}`, username: `claim.${s}`, email: `claim.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: 'Coconut-Beach-77' };

async function noSession(b: Agent) {
  expect((await b.get('/v1/auth/me')).status).toBe(401);
}
/** คำขอที่ไม่สำเร็จต้องไม่ได้รหัสเครื่อง (cookie rd) ของร้านกลับไป */
function noDeviceCookie(r: { headers: Record<string, unknown> }) {
  const cookies = ([] as string[]).concat((r.headers['set-cookie'] as string[] | string | undefined) ?? []);
  expect(cookies.some((c) => c.startsWith('rd='))).toBe(false);
}

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED;
  app = await startApp();
  const r = await browser().post('/v1/auth/signup').set(json).send({ ...payload, attempt: k });
  expect(r.status).toBe(201);
});
afterAll(async () => {
  await app.close();
});

describe('E · ยึดร้านด้วยหลักฐานไม่ครบไม่ได้', () => {
  it('ข้อมูลเดิมทุกช่อง + รหัสผ่านถูก แต่ไม่มีรหัสคำขอ → ชื่อย่อซ้ำ ไม่ได้ session', async () => {
    const b = browser();
    const r = await b.post('/v1/auth/signup').set(json).send(payload);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('slug_taken');
    noDeviceCookie(r);
    await noSession(b);
  });

  it('เดารหัสคำขอ → ชื่อย่อซ้ำ ไม่ได้ session', async () => {
    const b = browser();
    const r = await b.post('/v1/auth/signup').set(json).send({ ...payload, attempt: randomBytes(32).toString('base64url') });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('slug_taken');
    noDeviceCookie(r);
    await noSession(b);
  });

  it('รู้รหัสคำขอแต่รหัสผ่านผิด → ชื่อย่อซ้ำ ไม่ได้ session', async () => {
    const b = browser();
    const r = await b.post('/v1/auth/signup').set(json).send({ ...payload, password: 'Other-Island-2026', attempt: k });
    expect(r.status).toBe(409);
    // ผู้ถือรหัสคำขอรู้ว่าร้านถูกสร้างแล้ว แต่กู้ไม่ได้ (ไม่ใช่ "ไม่มีร้าน")
    expect(r.body.error).toBe('signup_attempt_unrecoverable');
    noDeviceCookie(r);
    await noSession(b);
  });

  it('รหัสคำขอเดิมแต่ข้อมูลไม่ใช่ชุดเดิม → ไม่กู้ ไม่ได้ session', async () => {
    const b = browser();
    const r = await b.post('/v1/auth/signup').set(json).send({ ...payload, displayName: 'คนอื่น', attempt: k });
    expect(r.status).toBe(409);
    expect(r.body.recovered).toBeUndefined();
    noDeviceCookie(r);
    await noSession(b);
  });

  it('resolve: รหัสผ่านผิด → สร้างแล้วแต่กู้ไม่ได้ (ไม่ได้ session) · รหัสคำขอผิดรูป → 400', async () => {
    const b = browser();
    const wrong = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: 'Other-Island-2026' });
    expect(wrong.status).toBe(409);
    expect(wrong.body.error).toBe('signup_attempt_unrecoverable');
    const bad = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: 'short', password: 'Coconut-Beach-77' });
    expect(bad.status).toBe(400);
    noDeviceCookie(wrong);
    noDeviceCookie(bad);
    await noSession(b);
  });

  it('รหัสคำขอผิดรูปตอนสมัคร → 400 ไม่สร้างร้าน', async () => {
    const r = await browser().post('/v1/auth/signup').set(json).send({ ...payload, slug: `claim2-${s}`, username: `claim2.${s}`, attempt: 'not-a-key' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('invalid_input');
  });
});
