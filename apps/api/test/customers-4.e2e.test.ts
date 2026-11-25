// หน้าตาใหม่ ช่วง 4 · หน้าลูกค้า: ตัวกรองด่วน + ป้ายในรายชื่อ · โปรไฟล์มีทริป สถิติ 4 ช่อง ที่พักต่อทริป (API กับฐานข้อมูลจริง)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();
let gearM = '';
let today = '';
const day = 86_400_000;

type Row = { id: string; activeCount: number; overdue: boolean; checkoutToday: boolean; trips: number; lastStay: string | null; balance: number; doNotRent: boolean };
const list = async (q: string, who: Agent = owner) => (await who.get(`/v1/customers${q}`)).body as Row[];

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `cu.${s}`);
  other = await signupShop(app, `z${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 50 })).body.id;
  today = (await owner.get('/v1/today')).body.date;
});
afterAll(async () => {
  await app.close();
});

const rent = (customerId: string, extra: Record<string, unknown> = {}, who: Agent = staff) =>
  who.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId, days: 1, items: [{ variantId: gearM, quantity: 1 }], paymentMode: 'at_checkout', depositMethod: 'none', ...extra });

describe('รายชื่อลูกค้า: ตัวกรองด่วนและป้าย', () => {
  it('เช็คเอาท์วันนี้ · ค้างเงิน · ไม่ให้เช่า · ทริปเดียว = 1 · ร้านอื่นไม่เห็น', async () => {
    const a = (await staff.post('/v1/customers').set(json).send({ fullName: `Out Today ${s}` })).body.id as string;
    expect((await rent(a, { stay: { name: 'Sairee Hut', room: '7', checkoutDate: today } })).status).toBe(201);
    const b = (await staff.post('/v1/customers').set(json).send({ fullName: `Flagged ${s}` })).body.id as string;
    await owner.patch(`/v1/customers/${b}`).set(json).send({ doNotRent: true, doNotRentReason: 'ค้างเงิน' });

    const out = await list('?f=checkout_today');
    expect(out.map((r) => r.id)).toContain(a);
    expect(out.map((r) => r.id)).not.toContain(b);
    const ra = out.find((r) => r.id === a)!;
    expect(ra).toMatchObject({ checkoutToday: true, trips: 1, lastStay: 'Sairee Hut · ห้อง 7', activeCount: 0 });
    expect(ra.balance).toBeGreaterThan(0);
    expect((await list('?f=owing')).map((r) => r.id)).toContain(a);
    expect((await list('?f=blocked')).map((r) => r.id)).toEqual([b]);
    expect(await list('?f=active')).toEqual([]);
    expect((await owner.get('/v1/customers?f=nope')).status).toBe(400);
    expect(await list('?f=checkout_today', other)).toEqual([]);
  });
});

describe('โปรไฟล์: ทริป สถิติ ที่พัก', () => {
  it('สัญญาห่างกันไม่เกิน 7 วัน = ทริปเดียว · ยกเลิกไม่นับ · สถิติ 4 ช่อง', async () => {
    const c = (await staff.post('/v1/customers').set(json).send({ fullName: `Trips ${s}` })).body.id as string;
    const at = (d: number) => new Date(Date.now() - d * day).toISOString();
    // ทริปเก่า: 2 สัญญาห่างกัน 3 วัน (เจ้าของบันทึกย้อนหลังได้)
    expect((await rent(c, { startAt: at(30), days: 2, stay: { name: 'Mango Bay', room: '3' } }, owner)).status).toBe(201);
    expect((await rent(c, { startAt: at(25), days: 2, stay: { name: 'Mango Bay', room: '4' } }, owner)).status).toBe(201);
    // ทริปใหม่: วันนี้
    expect((await rent(c, { stay: { name: 'Sairee Hut', room: '7' } })).status).toBe(201);
    const x = (await rent(c)).body as { id: string };
    expect((await owner.post(`/v1/rentals/${x.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' })).status).toBe(200);

    const d = (await staff.get(`/v1/customers/${c}`)).body as {
      trips: Array<{ rentalIds: string[]; stays: string[] }>;
      stats: { trips: number; rentals: number; days: number; spent: number };
      rentals: Array<{ id: string; status: string; days: number; codes: string | null; stayName: string | null; amount: number }>;
    };
    expect(d.stats).toEqual({ trips: 2, rentals: 3, days: 5, spent: 0 });
    expect(d.trips).toHaveLength(2);
    expect(d.trips[0]!.stays).toEqual(['Sairee Hut · ห้อง 7']);
    expect(d.trips[1]!.rentalIds).toHaveLength(2);
    expect(d.trips[1]!.stays).toEqual(['Mango Bay · ห้อง 4', 'Mango Bay · ห้อง 3']);
    expect(d.rentals.find((r) => r.status === 'cancelled')).toBeTruthy();
    expect(d.rentals[0]!.codes).toBe('M');
    expect(d.rentals.every((r) => r.amount >= 0)).toBe(true);
    expect((await list(`?q=${encodeURIComponent(`Trips ${s}`)}`)).find((r) => r.id === c)!.trips).toBe(2);
    expect((await other.get(`/v1/customers/${c}`)).status).toBe(404);
  });
});

describe('ประวัติการแก้ลูกค้า (ผู้ตรวจช่วง 6)', () => {
  it('customer.updated มีค่าเดิม→ใหม่เฉพาะช่องที่เปลี่ยน · เลขเอกสารเก็บแค่ 4 ตัวท้าย', async () => {
    const c = (await staff.post('/v1/customers').set(json).send({ fullName: `Audit ${s}`, docNo: 'AB1234567' })).body.id as string;
    await staff.patch(`/v1/customers/${c}`).set(json).send({ fullName: `Audit ${s}`, lineId: 'mylineid', docNo: 'XY7654321' });
    const log = (await owner.get(`/v1/audit?entityType=customer&entityId=${c}`)).body.items as Array<{ action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>;
    const upd = log.find((x) => x.action === 'customer.updated')!;
    expect(upd.after).toEqual({ lineId: 'mylineid', docNo: '••••4321' });
    expect(upd.before).toEqual({ lineId: null, docNo: '••••4567' });
    expect(JSON.stringify(log)).not.toContain('XY7654321');
  });
});
