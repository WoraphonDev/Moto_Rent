import { LEGAL_VERSION } from '@rental/core';
// การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" (P02 · ร้านสมัครเอง): GET /v1/owner/setup
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, enableTotp, json, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  // สมัครเองแบบที่หน้าเว็บทำ (ยังไม่เปิด 2 ชั้น · signupShop ใน helpers เปิดให้เลย จึงไม่ใช้ตรงนี้)
  owner = request.agent(app.getHttpServer());
  const r = await owner.post('/v1/auth/signup').set(json).send({ shopName: `Setup ${s}`, slug: `setup-${s}`, username: `setup.${s}`, email: `setup.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: 'Owner-island-2026' });
  expect(r.status).toBe(201);
});
afterAll(async () => {
  await app.close();
});

describe('GET /v1/owner/setup', () => {
  it('ร้านเพิ่งสมัคร → ยังไม่มีอะไร ยังไม่เคยปล่อยรถ', async () => {
    const r = await owner.get('/v1/owner/setup');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ released: false, typesCount: 0, assetsCount: 0, stickersPending: 0, totpEnabled: false, staffCount: 0 });
  });

  it('ตั้งราคา เพิ่มรถ เปิด 2 ชั้น เชิญพนักงาน → นับตามจริง · ปล่อยรถแล้ว released = true', async () => {
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Honda Click 125', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 });
    const a = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
    await enableTotp(owner);
    // ลิงก์เชิญที่ยังไม่ตอบรับก็นับ (เชิญแล้ว)
    await owner.post('/v1/invitations').set(json).send({ username: `wait.${s}`, displayName: 'Wait', role: 'staff' });
    let r = await owner.get('/v1/owner/setup');
    expect(r.body).toEqual({ released: false, typesCount: 1, assetsCount: 1, stickersPending: 1, totpEnabled: true, staffCount: 1 });

    const staff = await addStaff(app, owner, `staff.${s}`);
    const c = await staff.post('/v1/customers').set(json).send({ fullName: 'Emma Larsen', hotelRoom: '204' });
    const id = randomUUID();
    const rent = await staff.post('/v1/rentals').set(json).send({ id, customerId: c.body.id, days: 1, items: [{ assetId: a.body.id }] });
    expect(rent.status).toBe(201);
    r = await owner.get('/v1/owner/setup');
    expect(r.body.released).toBe(false); // สร้างสัญญาแล้วแต่ยังไม่กดปล่อย
    await releaseRental(staff, id);
    r = await owner.get('/v1/owner/setup');
    expect(r.body).toMatchObject({ released: true, staffCount: 2 });
  });

  it('พนักงานเรียกไม่ได้ · ข้อมูลร้านอื่นไม่ถูกนับรวม', async () => {
    const staff = await addStaff(app, owner, `staff2.${s}`);
    expect((await staff.get('/v1/owner/setup')).status).toBe(403);
    const other = await signupShop(app, `o${s}`);
    const r = await other.get('/v1/owner/setup');
    expect(r.body).toEqual({ released: false, typesCount: 0, assetsCount: 0, stickersPending: 0, totpEnabled: true, staffCount: 0 });
  });
});
