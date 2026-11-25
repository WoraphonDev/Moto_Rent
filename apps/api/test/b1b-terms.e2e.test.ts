// B1b · Q2-A คนนอกโรงแรม + ไม่มัดจำ + จ่ายทีหลัง = รายการเสี่ยง · ขึ้น "ต้องดู" ในหน้าภาพรวมร้านจนบิลจ่ายครบ
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
const s = suffix();
let gearM = '';

const rent = async (extra: Record<string, unknown>, hotelRoom?: string) => {
  const c = (await staff.post('/v1/customers').set(json).send({ fullName: `T ${randomUUID().slice(0, 6)}`, ...(hotelRoom ? { hotelRoom } : {}) })).body.id as string;
  const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: gearM, quantity: 1 }], ...extra });
  expect(r.status).toBe(201);
  return r.body as { id: string; billId: string };
};

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `tm.${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 20 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('Q2-A รายการเสี่ยง', () => {
  it('คนนอก + ไม่มัดจำ + จ่ายทีหลัง → audit เสี่ยงพร้อมเหตุผล · ขึ้นหน้าภาพรวมร้าน · จ่ายครบแล้วหาย', async () => {
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', termsReason: 'ลูกค้าประจำ' });
    const now = await owner.get('/v1/owner/now');
    const row = (now.body.riskyTerms as Array<{ rentalId: string; reason: string | null; balance: number; by: string }>).find((x) => x.rentalId === r.id);
    expect(row).toMatchObject({ reason: 'ลูกค้าประจำ', balance: 10_000 });
    const audits = await owner.get('/v1/audit?risky=1');
    expect(JSON.stringify(audits.body)).toContain('riskyTerms');
    await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] });
    const after = await owner.get('/v1/owner/now');
    expect((after.body.riskyTerms as Array<{ rentalId: string }>).some((x) => x.rentalId === r.id)).toBe(false);
  });

  it('แขกโรงแรม / คนนอกที่มีมัดจำ / คนนอกจ่ายเลย → ไม่ใช่รายการเสี่ยง', async () => {
    const guest = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, '305');
    const cash = await rent({ paymentMode: 'at_checkout', depositMethod: 'cash', deposit: 100_000 });
    const payNow = await rent({ paymentMode: 'pay_now', depositMethod: 'none' });
    const ids = ((await owner.get('/v1/owner/now')).body.riskyTerms as Array<{ rentalId: string }>).map((x) => x.rentalId);
    for (const r of [guest, cash, payNow]) expect(ids).not.toContain(r.id);
  });

  it('พนักงานไม่เห็นหน้าภาพรวมร้าน', async () => {
    expect((await staff.get('/v1/owner/now')).status).toBe(403);
  });
});
