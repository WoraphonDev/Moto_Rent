import { LEGAL_VERSION } from '@rental/core';
// ทางกู้การสมัครต้องไม่กลายเป็นทางเลี่ยงยืนยันตัวตน 2 ชั้น:
// เจ้าของที่เปิด 2 ชั้นแล้ว (= เข้าร้านได้แล้ว) กู้ด้วยรหัสคำขอเดิมไม่ได้ ต้องเข้าระบบ + รหัส 6 หลักตามปกติ
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enableTotp, json, startApp, suffix } from './helpers.js';

let app: INestApplication;
const s = suffix();

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED;
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('กู้การสมัครหลังเจ้าของเปิด 2 ชั้นแล้ว', () => {
  it('ส่งคำขอเดิมซ้ำ / resolve จากเบราว์เซอร์ใหม่ → สร้างแล้วแต่กู้ไม่ได้ ไม่ได้ session · เข้าระบบใหม่ต้องใส่รหัส 6 หลัก', async () => {
    const k = randomBytes(32).toString('base64url');
    const payload = { shopName: `Totp ${s}`, slug: `totp-${s}`, username: `totp.${s}`, email: `totp.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: 'Coconut-Beach-77', attempt: k };
    const owner = request.agent(app.getHttpServer());
    expect((await owner.post('/v1/auth/signup').set(json).send(payload)).status).toBe(201);
    await enableTotp(owner);

    const other = request.agent(app.getHttpServer());
    const again = await other.post('/v1/auth/signup').set(json).send(payload);
    expect(again.status).toBe(409);
    expect(again.body.recovered).toBeUndefined();
    expect(again.body.error).toBe('signup_attempt_unrecoverable');
    const resolve = await other.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: 'Coconut-Beach-77' });
    expect(resolve.status).toBe(409);
    expect(resolve.body).toMatchObject({ error: 'signup_attempt_unrecoverable', slug: `totp-${s}`, username: `totp.${s}` });
    expect((await other.get('/v1/auth/me')).status).toBe(401);

    const login = await other.post('/v1/auth/login').set(json).send({ identifier: `totp.${s}`, password: 'Coconut-Beach-77' });
    expect(login.status).toBe(202);
    expect(login.body.status).toBe('totp_required');
  });
});
