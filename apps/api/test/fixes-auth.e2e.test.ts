// regression จากการตรวจความปลอดภัย: โหมดลูกค้า (หน้าเซ็นสัญญา) ถูกบังคับที่เซิร์ฟเวอร์
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let rentalId = '';
let otherCustomerId = '';

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, suffix());
  const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 });
  const a = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
  const c = await owner.post('/v1/customers').set(json).send({ fullName: 'Emma Larsen' });
  const other = await owner.post('/v1/customers').set(json).send({ fullName: 'Other Guest', phone: '+4511112222' });
  otherCustomerId = other.body.id;
  rentalId = randomUUID();
  await owner.post('/v1/rentals').set(json).send({ id: rentalId, customerId: c.body.id, days: 1, items: [{ assetId: a.body.id }] });
});
afterAll(async () => {
  await app.close();
});

describe('โหมดลูกค้า (ยื่นเครื่องให้ลูกค้าเซ็น)', () => {
  it('เข้าโหมดแล้ว: เห็นเฉพาะสัญญานี้ · หน้าอื่นและลูกค้าคนอื่นถูกปฏิเสธที่เซิร์ฟเวอร์', async () => {
    expect((await owner.post(`/v1/rentals/${rentalId}/customer-mode`).set(nobody)).status).toBe(204);
    expect((await owner.get(`/v1/rentals/${rentalId}`)).status).toBe(200);
    expect((await owner.get(`/v1/media?rentalId=${rentalId}`)).status).toBe(200);
    expect((await owner.get('/v1/auth/me')).body.customerModeRentalId).toBe(rentalId);
    // ช่วง 5: เครื่องที่ลูกค้าถือได้แค่กฎคืนช้า + ช่องทางติดต่อ · ไม่มีเพดานส่วนลด/เงินสดในลิ้นชัก/ค่าความปลอดภัย
    const st = (await owner.get('/v1/auth/me')).body.settings as Record<string, unknown>;
    expect(Object.keys(st).sort()).toEqual(['contactInstagram', 'contactLine', 'contactMessenger', 'contactPhone', 'contactWhatsapp', 'lateGraceMinutes', 'lateHalfDayUntilMinutes']);
    // ช่วง 6: สัญญาที่ลูกค้าเห็นไม่มีข้อความภายในร้าน
    const d = (await owner.get(`/v1/rentals/${rentalId}`)).body as Record<string, unknown> & { lines: Array<Record<string, unknown>> };
    for (const k of ['notes', 'payLaterReasonLabel', 'payLaterReasonText', 'payLaterReasonId']) expect(d).not.toHaveProperty(k);
    expect(d.lines.every((l) => !('reason' in l))).toBe(true);
    for (const path of ['/v1/customers', `/v1/customers/${otherCustomerId}`, '/v1/bills', '/v1/today', `/v1/media?customerId=${otherCustomerId}`]) {
      const r = await owner.get(path);
      expect(r.status, path).toBe(403);
      expect(r.body.error).toBe('customer_mode');
    }
    expect((await owner.post('/v1/customers').set(json).send({ fullName: 'x' })).status).toBe(403);
  });

  it('รีโหลดหน้าเซ็น = เข้าโหมดสัญญาเดิมซ้ำได้ · สลับไปสัญญาอื่นไม่ได้', async () => {
    expect((await owner.post(`/v1/rentals/${rentalId}/customer-mode`).set(nobody)).status).toBe(204);
    expect((await owner.post(`/v1/rentals/${randomUUID()}/customer-mode`).set(nobody)).status).toBe(403);
  });

  it('รหัสผิดออกจากโหมดไม่ได้ · รหัสถูกกลับมาใช้งานปกติ', async () => {
    expect((await owner.post('/v1/auth/confirm-staff').set(json).send({ password: 'wrong-password' })).status).toBe(401);
    expect((await owner.get('/v1/customers')).status).toBe(403);
    expect((await owner.post('/v1/auth/confirm-staff').set(json).send({ password: 'Owner-island-2026' })).status).toBe(200);
    expect((await owner.get('/v1/customers')).status).toBe(200);
    expect((await owner.get('/v1/auth/me')).body.customerModeRentalId).toBeNull();
  });

  it('ลูกค้าเดารหัสพนักงานผิดครบ 5 ครั้ง (นับต่อ session ใน 10 นาที) = เครื่องนี้ออกจากระบบ', async () => {
    expect((await owner.post(`/v1/rentals/${rentalId}/customer-mode`).set(nobody)).status).toBe(204);
    for (let i = 0; i < 3; i++) expect((await owner.post('/v1/auth/confirm-staff').set(json).send({ password: `guess-${i}` })).status).toBe(401);
    expect((await owner.get('/v1/auth/me')).status).toBe(200);
    for (let i = 3; i < 5; i++) expect((await owner.post('/v1/auth/confirm-staff').set(json).send({ password: `guess-${i}` })).status).toBe(401);
    expect((await owner.get('/v1/auth/me')).status).toBe(401);
    // รหัสถูกหลังถูกล็อกก็ไม่คืน session เดิม (ต้องเข้าระบบใหม่)
    expect((await owner.post('/v1/auth/confirm-staff').set(json).send({ password: 'Owner-island-2026' })).status).toBe(401);
  });
});
