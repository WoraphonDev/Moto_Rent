// B1b · Q8 (อนุมัติ 2026-11-23)
// FIX-DAY-05e ยกเลิกสัญญา → รูปพาสปอร์ตลบใน 30 วัน (เดิมไม่ตั้ง ค้างตามวันเก็บเอกสารของร้าน 90 วัน)
// เลข/ชื่อพาสปอร์ตแบบข้อความในสัญญาเหลือ 4 ตัวท้าย หลังคืนพาสปอร์ตเกิน 30 วัน (งานเบื้องหลัง)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb } from '@rental/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PurgeService } from '../src/p1/purge.service.js';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const xrw = { 'x-requested-with': 'fetch' };
let app: INestApplication;
let owner: Agent;
let staff: Agent;
const s = suffix();
let gearM = '';

async function customerWithPassport(name: string) {
  const c = (await staff.post('/v1/customers').set(json).send({ fullName: `${name} ${s}` })).body.id as string;
  const up = await staff.post('/v1/media').set(xrw).field('kind', 'document').field('slot', 'passport').field('customerId', c).attach('file', PNG, 'passport.png');
  expect(up.status).toBe(201);
  return { customerId: c, docId: up.body.id as string };
}
const passportRental = (customerId: string, slot: string) =>
  staff.post('/v1/rentals').set(json).send({
    id: randomUUID(),
    customerId,
    days: 1,
    items: [{ variantId: gearM, quantity: 1 }],
    depositMethod: 'passport',
    passport: { no: 'AB 1234567', name: 'Lukas Weber', drawerSlot: slot },
  });

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `pr.${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 20 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('FIX-DAY-05e ยกเลิกสัญญา → ลบรูปพาสปอร์ตใน 30 วัน', () => {
  it('ยกเลิกแล้ว กำหนดลบ = เวลายกเลิก + 30 วัน (ร้านตั้ง 90)', async () => {
    const { customerId, docId } = await customerWithPassport('Cancel');
    const before = (await staff.get(`/v1/media?customerId=${customerId}`)).body.find((m: { id: string }) => m.id === docId);
    const r = await passportRental(customerId, `C${s.slice(0, 3)}1`);
    expect(r.status).toBe(201);
    const c = await staff.post(`/v1/rentals/${r.body.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(c.status).toBe(200);
    const doc = (await staff.get(`/v1/media?customerId=${customerId}`)).body.find((m: { id: string }) => m.id === docId);
    const days = (new Date(doc.deleteAfter).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(new Date(doc.deleteAfter).getTime()).toBeLessThan(new Date(before.deleteAfter).getTime());
  });

  it('ลูกค้ายังมีสัญญาอื่นที่ใช้อยู่ → ยังไม่ย่นกำหนดลบ', async () => {
    const { customerId, docId } = await customerWithPassport('Other');
    const keep = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId, days: 1, items: [{ variantId: gearM, quantity: 1 }] });
    expect(keep.status).toBe(201);
    const before = (await staff.get(`/v1/media?customerId=${customerId}`)).body.find((m: { id: string }) => m.id === docId);
    const r = await passportRental(customerId, `C${s.slice(0, 3)}2`);
    await staff.post(`/v1/rentals/${r.body.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    const doc = (await staff.get(`/v1/media?customerId=${customerId}`)).body.find((m: { id: string }) => m.id === docId);
    expect(doc.deleteAfter).toBe(before.deleteAfter);
  });
});

describe('Q8 เลข/ชื่อพาสปอร์ตเหลือ 4 ตัวท้ายหลังคืนเกิน 30 วัน', () => {
  it('คืนพาสปอร์ตเกิน 30 วัน → เหลือ 4 ตัวท้าย · ยังไม่ครบ 30 วัน → ไม่แตะ · บันทึกประวัติ', async () => {
    const { customerId } = await customerWithPassport('Mask');
    const oldR = await passportRental(customerId, `M${s.slice(0, 3)}1`);
    await staff.post(`/v1/rentals/${oldR.body.id}/cancel`).set(json).send({ reason: 'ทดสอบ' });
    const newR = await passportRental(customerId, `M${s.slice(0, 3)}2`);
    await staff.post(`/v1/rentals/${newR.body.id}/cancel`).set(json).send({ reason: 'ทดสอบ' });
    // ย้อนเวลาคืนพาสปอร์ตของสัญญาเก่า 31 วัน (ฐานทดสอบเท่านั้น · บัญชีเจ้าของฐานข้อมูล)
    const ownerDb = createDb(process.env.DATABASE_OWNER_URL!, 1);
    try {
      await ownerDb.execute(sql`alter table rentals disable trigger rentals_status_guard`);
      // trigger กันอ้างข้ามร้านต้องรู้ร้านของแถว → ตั้ง app.org_id ในธุรกรรมเดียวกัน
      await ownerDb.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.org_id', (select org_id::text from rentals where id = ${oldR.body.id}), true)`);
        await tx.execute(sql`update rentals set deposit_returned_at = now() - interval '31 days' where id = ${oldR.body.id}`);
      });
    } finally {
      await ownerDb.execute(sql`alter table rentals enable trigger rentals_status_guard`);
      await ownerDb.$client.end();
    }
    const n = await app.get(PurgeService).maskPassports();
    expect(n).toBeGreaterThanOrEqual(1);
    const old = (await owner.get(`/v1/rentals/${oldR.body.id}`)).body;
    expect(old.passportNo).toBe('••••4567');
    expect(old.passportName).toBe('••••eber');
    const fresh = (await owner.get(`/v1/rentals/${newR.body.id}`)).body;
    expect(fresh.passportNo).toBe('AB1234567'); // ADR 0004: เก็บแบบตัวใหญ่ไม่มีช่องว่าง
    // ทำซ้ำไม่แตะซ้ำ
    const again = await app.get(PurgeService).maskPassports();
    const oldAgain = (await owner.get(`/v1/rentals/${oldR.body.id}`)).body;
    expect(oldAgain.passportNo).toBe('••••4567');
    expect(again).toBe(0);
    const audits = await owner.get('/v1/audit?action=rental.passport_masked');
    expect(JSON.stringify(audits.body)).toContain(oldR.body.id);
    expect(JSON.stringify(audits.body)).not.toContain('1234567');
  });
});
