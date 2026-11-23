import { LEGAL_VERSION } from '@rental/core';
// F · ส่งคำขอสมัครเดิมพร้อมกันหลายครั้ง และส่งซ้ำหลัง timeout → ร้าน/เจ้าของ/เครื่องเดียว ผลตรงกันทุกคำขอ
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, startApp, suffix } from './helpers.js';

let app: INestApplication;
const s = suffix();

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED;
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('F · ส่งซ้ำพร้อมกัน', () => {
  it('3 คำขอเดิมพร้อมกัน (ไม่มี cookie) + ส่งซ้ำอีกครั้งภายหลัง → ร้านเดียว เจ้าของคนเดียว เครื่องเดียว', async () => {
    const k = randomBytes(32).toString('base64url');
    const payload = { shopName: `Race ${s}`, slug: `race-${s}`, username: `race.${s}`, email: `race.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: 'Coconut-Beach-77', attempt: k };
    const agents = [0, 1, 2].map(() => request.agent(app.getHttpServer()));
    const rs = await Promise.all(agents.map((a) => a.post('/v1/auth/signup').set(json).send(payload)));
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(rs.filter((r) => !r.body.recovered)).toHaveLength(1);
    const orgIds = new Set(rs.map((r) => r.body.orgId));
    const userIds = new Set(rs.map((r) => r.body.userId));
    expect(orgIds.size).toBe(1);
    expect(userIds.size).toBe(1);

    const late = request.agent(app.getHttpServer());
    const again = await late.post('/v1/auth/signup').set(json).send(payload);
    expect(again.status).toBe(201);
    expect(again.body.orgId).toBe([...orgIds][0]);

    for (const a of [...agents, late]) {
      const me = await a.get('/v1/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.org.slug).toBe(`race-${s}`);
    }
    const devices = await late.get('/v1/devices');
    expect(devices.body).toHaveLength(1);
    expect((await late.get('/v1/members')).body.members).toHaveLength(1);
  });
});
