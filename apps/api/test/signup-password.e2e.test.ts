import { LEGAL_VERSION } from '@rental/core';
// รหัสผ่านที่มีชื่อผู้ใช้แบบมีจุด (เดิมหลุด: ชื่อถูกตัดจุดก่อนเทียบ แต่รหัสไม่ถูกตัด)
// แยกไฟล์เพราะ auth.e2e สมัครร้านครบ 5 ครั้ง/ชม. แล้ว (startApp ล้างตัวนับให้ทุกไฟล์)
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, signupShop, startApp, suffix } from './helpers.js';

let app: INestApplication;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('รหัสผ่านมีชื่อผู้ใช้แบบมีจุด', () => {
  it('สมัครร้าน: ton.sairee + ton.sairee99 → weak_password', async () => {
    const r = await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send({
      shopName: 'Weak dot', slug: `weakdot-${s}`, username: `dot.${s}`, email: `dot.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'x', password: `dot.${s}99`,
    });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: 'weak_password', problems: ['password_contains_identity'] });
  });

  it('ตั้งรหัสจากลิงก์เชิญ: nok.xxx + Nok-xxx-77 → weak_password · รหัสอื่นผ่าน', async () => {
    const owner = await signupShop(app, s);
    const inv = await owner.post('/v1/invitations').set(json).send({ username: `nok.${s}`, displayName: 'Nok', role: 'staff' });
    expect(inv.status).toBe(201);
    const token = String(inv.body.url).split('/').pop();
    const staff = request.agent(app.getHttpServer());
    const bad = await staff.post(`/v1/invitations/${token}/accept`).set(json).send({ password: `Nok-${s}-77` });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: 'weak_password', problems: ['password_contains_identity'] });
    const ok = await staff.post(`/v1/invitations/${token}/accept`).set(json).send({ password: 'Staff-sunrise-77' });
    expect(ok.status).toBeLessThan(300);
  });
});
