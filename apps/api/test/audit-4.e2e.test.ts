// หน้าตาใหม่ ช่วง 4 · ประวัติการใช้งาน: กรองเรื่องเดียวกัน (เส้นเวลาก่อน–หลัง) · จำนวนรายการเสี่ยงบนปุ่ม (API กับฐานข้อมูลจริง)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `au.${s}`);
  other = await signupShop(app, `v${s}`);
});
afterAll(async () => {
  await app.close();
});

describe('ประวัติ: เรื่องเดียวกัน + จำนวนเสี่ยง', () => {
  it('entityType+entityId = เฉพาะรายการของสัญญานั้น · ส่งไม่ครบคู่/ผิดรูปแบบ = 400 · ร้านอื่นไม่เห็น · พนักงาน 403', async () => {
    const g = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 5_000 })).body.id;
    const v = (await owner.post(`/v1/asset-types/${g}/variants`).set(json).send({ label: 'M', quantity: 5 })).body.id;
    const c = (await staff.post('/v1/customers').set(json).send({ fullName: `A ${s}` })).body.id;
    const id = randomUUID();
    expect((await staff.post('/v1/rentals').set(json).send({ id, customerId: c, days: 1, items: [{ variantId: v, quantity: 1 }] })).status).toBe(201);
    expect((await owner.post(`/v1/rentals/${id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' })).status).toBe(200);

    const r = (await owner.get(`/v1/audit?entityType=rental&entityId=${id}`)).body as { items: Array<{ entityId: string; action: string }>; riskyCount: number | null };
    expect(r.items.length).toBeGreaterThanOrEqual(2);
    expect(r.items.every((i) => i.entityId === id)).toBe(true);
    expect(r.items.map((i) => i.action)).toEqual(expect.arrayContaining(['rental.created', 'rental.cancelled']));
    // เส้นเวลาของเรื่องเดียวไม่คำนวณจำนวนเสี่ยง (ผู้ตรวจช่วง 4)
    expect(r.riskyCount).toBeNull();
    const all = (await owner.get('/v1/audit')).body as { riskyCount: number };
    const risky = (await owner.get('/v1/audit?risk=risky')).body as { riskyCount: number };
    expect(risky.riskyCount).toBe(all.riskyCount);

    expect((await owner.get(`/v1/audit?entityType=rental`)).status).toBe(400);
    expect((await owner.get(`/v1/audit?entityType=Rental;drop&entityId=${id}`)).status).toBe(400);
    expect(((await other.get(`/v1/audit?entityType=rental&entityId=${id}`)).body as { items: unknown[] }).items).toEqual([]);
    expect((await staff.get(`/v1/audit?entityType=rental&entityId=${id}`)).status).toBe(403);
  });
});
