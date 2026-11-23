import { LEGAL_VERSION } from '@rental/core';
// P2 · เพดานสมัครเต็มหลังสมัครสำเร็จแต่คำตอบหาย: ส่งซ้ำได้ 429 แต่ยังกู้ได้ทันทีผ่านการถามผล (โควตาแยก)
// แยกไฟล์เพราะใช้โควตาสมัครหมด (startApp ล้างตัวนับให้ทุกไฟล์)
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeOwner, owner } from './barrier.js';
import { json, startApp, suffix } from './helpers.js';

let app: INestApplication;
const s = suffix();
const PW = 'Coconut-Beach-77';

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED;
  app = await startApp();
});
afterAll(async () => {
  await app.close();
  await closeOwner();
});

describe('โควตาสมัครเต็ม', () => {
  it('สมัครสำเร็จแต่คำตอบหาย → โควตาเต็ม → ส่งซ้ำได้ 429 → ถามผล (โควตาแยก) → ได้ร้านเดิม · ไม่มีร้านที่สอง', async () => {
    const k = randomBytes(32).toString('base64url');
    const payload = { shopName: `Quota ${s}`, slug: `quota-${s}`, username: `quota.${s}`, email: `quota.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: PW, attempt: k };
    expect((await request.agent(app.getHttpServer()).post('/v1/auth/signup').set(json).send(payload)).status).toBe(201); // คำตอบหาย

    // ใช้โควตาที่เหลือ (รหัสผ่านอ่อน: ผ่านตัวนับแล้วถูกปฏิเสธ ไม่สร้างอะไร)
    for (let i = 0; i < 4; i++) {
      const w = await request.agent(app.getHttpServer()).post('/v1/auth/signup').set(json)
        .send({ shopName: `Q${i} ${s}`, slug: `q${i}-${s}`, username: `q${i}.${s}`, email: `q${i}.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'x', password: `q${i}.${s}99` });
      expect(w.status).toBe(400);
    }
    const b = request.agent(app.getHttpServer());
    const retry = await b.post('/v1/auth/signup').set(json).send(payload);
    expect(retry.status).toBe(429);
    expect(retry.body.error).toBe('rate_limited');

    const resolve = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: PW });
    expect(resolve.status).toBe(200);
    expect(resolve.body).toMatchObject({ status: 'ok', recovered: true });
    expect((await b.get('/v1/auth/me')).body.org.slug).toBe(`quota-${s}`);
    const n = await owner().$client.query<{ n: string }>(`select count(*) as n from orgs where slug like $1`, [`%${s}`]);
    expect(Number(n.rows[0]!.n)).toBe(1);
  });
});
