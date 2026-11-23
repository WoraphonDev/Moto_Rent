import { LEGAL_VERSION } from '@rental/core';
// OWNER_TOTP_REQUIRED=false (ใช้ชั่วคราวบนเครื่องทดลองของ Motocycle เท่านั้น)
// ล็อกผลของการปิดบังคับไว้ให้ชัด: เจ้าของที่ยังไม่เปิด 2 ชั้นเข้าจากเครื่องใหม่ได้ด้วยรหัสผ่าน (บันทึกเป็นรายการเสี่ยง)
// แต่ไม่ทำให้อย่างอื่นหลวมลง: งานสำคัญยังต้องเปิด 2 ชั้น · เปิด 2 ชั้นแล้วเครื่องใหม่ต้องใส่รหัสเหมือนเดิม
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enableTotp, json, startApp, suffix } from './helpers.js';

const PASSWORD = 'Owner-island-2026';
let app: INestApplication;
let prev: string | undefined;
const device = () => request.agent(app.getHttpServer());

beforeAll(async () => {
  prev = process.env.OWNER_TOTP_REQUIRED;
  process.env.OWNER_TOTP_REQUIRED = 'false';
  app = await startApp();
});
afterAll(async () => {
  await app.close();
  if (prev === undefined) delete process.env.OWNER_TOTP_REQUIRED;
  else process.env.OWNER_TOTP_REQUIRED = prev;
});

async function newOwner(tag: string) {
  const s = `${tag}${suffix()}`;
  const pc = device();
  const r = await pc.post('/v1/auth/signup').set(json).send({ shopName: `Ovr ${s}`, slug: `ovr-${s}`, username: `ovr.${s}`, email: `ovr.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'O', password: PASSWORD });
  expect(r.status).toBe(201);
  return { pc, username: `ovr.${s}` };
}

describe('OWNER_TOTP_REQUIRED=false (เครื่องทดลอง)', () => {
  it('เจ้าของที่ยังไม่เปิด 2 ชั้นเข้าจากเครื่องใหม่ได้ · บันทึก device.owner_self_approved เป็นรายการเสี่ยง', async () => {
    const { pc, username } = await newOwner('sa');
    const phone = device();
    const r = await phone.post('/v1/auth/login').set(json).send({ identifier: username, password: PASSWORD, deviceName: 'phone' });
    expect(r.status).toBe(200);
    expect((await phone.get('/v1/auth/me')).status).toBe(200);
    const risky = await pc.get('/v1/audit?risk=risky');
    expect(risky.body.items.map((i: { action: string }) => i.action)).toContain('device.owner_self_approved');
  });

  it('งานสำคัญยังต้องเปิด 2 ชั้น (เชิญพนักงานไม่ได้)', async () => {
    const { pc } = await newOwner('iv');
    const inv = await pc.post('/v1/invitations').set(json).send({ username: `x.${suffix()}`, displayName: 'x', role: 'staff' });
    expect(inv.status).toBe(403);
    expect(inv.body.error).toBe('totp_setup_required');
  });

  it('เปิด 2 ชั้นแล้ว: เครื่องใหม่ต้องใส่รหัส 6 หลักเหมือนเดิม', async () => {
    const { pc, username } = await newOwner('tt');
    await enableTotp(pc);
    const phone = device();
    const r = await phone.post('/v1/auth/login').set(json).send({ identifier: username, password: PASSWORD });
    expect(r.status).toBe(202);
    expect(r.body.status).toBe('totp_required');
    expect((await phone.get('/v1/auth/me')).status).toBe(401);
  });
});
