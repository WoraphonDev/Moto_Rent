import { LEGAL_VERSION } from '@rental/core';
// สมัครร้านสำเร็จแต่คำตอบหาย (Set-Cookie ไปไม่ถึงเบราว์เซอร์) · OWNER_TOTP_REQUIRED=true (ค่าเริ่มต้น)
// เจ้าของเดิมกู้ผลได้ด้วยรหัสคำขอเดิม (attempt) + ข้อมูลชุดเดิม + รหัสผ่าน · ห้ามผ่อน TOTP/การอนุมัติเครื่อง
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
const s = suffix();
const attempt = () => randomBytes(32).toString('base64url');
const browser = (): Agent => request.agent(app.getHttpServer());
const body = (tag: string, k?: string) => ({
  shopName: `Lost ${tag} ${s}`,
  slug: `lost-${tag}-${s}`,
  username: `lost${tag}.${s}`, email: `lost${tag}.${s}@example.test`, termsVersion: LEGAL_VERSION,
  displayName: 'เจ้าของ',
  password: 'Coconut-Beach-77',
  ...(k ? { attempt: k } : {}),
});

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED; // ค่าเริ่มต้น = true
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('A · สมัครสำเร็จแต่คำตอบหาย → กู้ผลเดิม', () => {
  it('เบราว์เซอร์ใหม่เข้าระบบเองไม่ได้ (เจ้าของยังไม่เปิด 2 ชั้น) · ส่งคำขอเดิมซ้ำ → ได้ร้านเดิม ไม่สร้างร้าน/เครื่องซ้ำ', async () => {
    const k = attempt();
    // คำขอแรกถึง server และ commit แล้ว แต่ทิ้งคำตอบ (ไม่ใช้ cookie ของ agent นี้อีก)
    const lost = await browser().post('/v1/auth/signup').set(json).send(body('a', k));
    expect(lost.status).toBe(201);

    // เบราว์เซอร์เดิมแต่ไม่มี cookie ใด ๆ: เข้าระบบด้วยรหัสผ่านไม่ได้ เพราะบังคับ 2 ชั้นและเจ้าของยังไม่เปิด
    const fresh = browser();
    const login = await fresh.post('/v1/auth/login').set(json).send({ identifier: `losta.${s}`, password: 'Coconut-Beach-77' });
    expect(login.status).toBe(403);
    expect(login.body.error).toBe('totp_setup_required');

    // กดสร้างร้านซ้ำด้วยข้อมูลชุดเดิม (รหัสคำขอเดิม) → ได้ผลของร้านเดิม
    const retry = await fresh.post('/v1/auth/signup').set(json).send(body('a', k));
    expect(retry.status).toBe(201);
    expect(retry.body).toMatchObject({ status: 'ok', recovered: true });
    const me = await fresh.get('/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('owner');
    expect(me.body.org.slug).toBe(`lost-a-${s}`);
    expect(me.body.org.id).toBe(lost.body.orgId);

    // เครื่องเดียว (รหัสเครื่องผูกกับคำขอ) ไม่มีเครื่องอนุมัติเพิ่มจากการกู้
    const devices = await fresh.get('/v1/devices');
    expect(devices.body).toHaveLength(1);
    expect(devices.body[0].status).toBe('approved');
    // ร้านยังมีเจ้าของคนเดียว
    const members = await fresh.get('/v1/members');
    expect(members.body.members).toHaveLength(1);
  });

  it('ส่งคำขอเดิมซ้ำจากเบราว์เซอร์ที่ยังมีรหัสเครื่องเดิมอยู่ → ใช้เครื่องเดิม', async () => {
    const k = attempt();
    const b = browser();
    const first = await b.post('/v1/auth/signup').set(json).send(body('b', k));
    expect(first.status).toBe(201);
    const again = await b.post('/v1/auth/signup').set(json).send(body('b', k));
    expect(again.status).toBe(201);
    expect(again.body.recovered).toBe(true);
    const devices = await b.get('/v1/devices');
    expect(devices.body).toHaveLength(1);
  });

  it('ถามผล (resolve) ไม่สร้างร้าน: ร้านจากคำขอเดิมมีอยู่ → เข้าร้านนั้น · คำขอที่ไม่เคยถึง server → not_created', async () => {
    const k = attempt();
    await browser().post('/v1/auth/signup').set(json).send(body('c', k));
    const b = browser();
    const r = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: 'Coconut-Beach-77' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', recovered: true });
    expect((await b.get('/v1/auth/me')).body.org.slug).toBe(`lost-c-${s}`);

    const none = await browser().post('/v1/auth/signup/resolve').set(json).send({ attempt: attempt(), password: 'Coconut-Beach-77' });
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ status: 'not_created' });
  });
});
