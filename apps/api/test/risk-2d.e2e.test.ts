// หน้าตาใหม่ ช่วง 2d: รายงานความเสี่ยง 19 เรื่อง + ตั้งเกณฑ์ + ตรวจแล้ว · เจ้าของเท่านั้น · ข้อมูลจริงของร้าน
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import request from 'supertest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
let manager: Agent;
const s = suffix();

/** ผู้จัดการ (เชิญ → ตั้งรหัส → เจ้าของอนุมัติเครื่อง) */
async function addManager(username: string): Promise<Agent> {
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: username, role: 'manager' });
  const token = String(inv.body.url).split('/').pop();
  const m = request.agent(app.getHttpServer());
  await m.post(`/v1/invitations/${token}/accept`).set(json).send({ password: 'Manager-sunrise-77' });
  const login = await m.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Manager-sunrise-77' });
  await owner.post(`/v1/devices/${login.body.deviceId}/approve`).set(json).send({ code: login.body.approvalCode });
  await m.get('/v1/auth/pending');
  return m;
}
let gearM = '';

type Rule = { id: string; level: string; count: number; total: number; enabled: boolean; items: Array<{ actorId: string | null; text: string; tag?: string; key: string }>; review: { stale: boolean } | null; params: Record<string, number>; unavailable: string | null };
const report = async (who: Agent = owner) => (await who.get('/v1/risk/report')).body as { rules: Rule[]; staff: Array<{ userId: string; shifts: number; counts: Record<string, number> }>; summary: { high: number; medium: number }; month: string };
const rule = async (id: string, who: Agent = owner) => (await report(who)).rules.find((r) => r.id === id)!;
const newCustomer = async (body: Record<string, unknown> = {}) => (await staff.post('/v1/customers').set(json).send({ fullName: `R ${randomUUID().slice(0, 6)}`, ...body })).body.id as string;
/** กะของพนักงาน: รับเงินสดในเทสต์ก่อนหน้าเปิดกะให้อัตโนมัติแล้ว → ใช้กะเดิม ไม่มีจึงเปิดใหม่ */
const openShift = async (float: number): Promise<{ id: string; expectedCash: number }> => {
  const cur = (await staff.get('/v1/shifts/current')).body.shift;
  if (cur?.id) return cur;
  return (await staff.post('/v1/shifts').set(json).send({ openingFloat: float })).body;
};
const rent = (customerId: string, extra: Record<string, unknown> = {}) =>
  staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId, days: 1, items: [{ variantId: gearM, quantity: 1 }], ...extra });

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `rk.${s}`);
  other = await signupShop(app, `y${s}`);
  manager = await addManager(`rm.${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 50_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 50 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('สิทธิ์ (ผู้จัดการ)', () => {
  it('ผู้จัดการเปิดรายงาน/เกณฑ์/ตรวจแล้วไม่ได้ (ไม่เพิ่มสิทธิ์ผู้จัดการ)', async () => {
    expect((await manager.get('/v1/auth/me')).body.role).toBe('manager');
    expect((await manager.get('/v1/risk/report')).status).toBe(403);
    expect((await manager.get('/v1/risk/rules')).status).toBe(403);
    expect((await manager.put('/v1/risk/rules/disc').set(json).send({ enabled: false })).status).toBe(403);
    expect((await manager.post('/v1/risk/reviews').set(json).send({ ruleId: 'disc', month: '2026-11' })).status).toBe(403);
  });
});

describe('สิทธิ์', () => {
  it('พนักงานเปิดรายงาน/เกณฑ์/ตรวจแล้วไม่ได้', async () => {
    expect((await staff.get('/v1/risk/report')).status).toBe(403);
    expect((await staff.get('/v1/risk/rules')).status).toBe(403);
    expect((await staff.put('/v1/risk/rules/disc').set(json).send({ enabled: false })).status).toBe(403);
    expect((await staff.post('/v1/risk/reviews').set(json).send({ ruleId: 'disc', month: '2026-11' })).status).toBe(403);
  });
});

describe('เกณฑ์', () => {
  it('ร้านใหม่ได้ 19 เรื่องพร้อมค่าตั้งต้น · ข้อความเกณฑ์ใส่ค่าแล้ว', async () => {
    const r = (await owner.get('/v1/risk/rules')).body;
    expect(r.rules).toHaveLength(19);
    expect(r.rules.find((x: { id: string }) => x.id === 'cash_short')).toMatchObject({ enabled: true, params: { mAmount: 10_000, hAmount: 20_000, hCount: 3 }, mediumText: 'ขาด ≥ ฿100 ในกะเดียว' });
  });
  it('แก้เกณฑ์: ผิดรูปแบบ = 400 · ถูก = บันทึก + เข้าประวัติ · ปิดเรื่อง = เสี่ยงในประวัติ · ร้านอื่นไม่เปลี่ยน', async () => {
    expect((await owner.put('/v1/risk/rules/late_cut').set(json).send({ params: { mCount: 9 } })).body).toEqual({ error: 'medium_above_high' });
    expect((await owner.put('/v1/risk/rules/late_cut').set(json).send({ params: { x: 1 } })).body).toEqual({ error: 'unknown_param' });
    expect((await owner.put('/v1/risk/rules/nope').set(json).send({ enabled: false })).status).toBe(404);
    const ok = await owner.put('/v1/risk/rules/late_cut').set(json).send({ params: { mCount: 2 } });
    expect(ok.body.params).toMatchObject({ mCount: 2, hCount: 8 });
    await owner.put('/v1/risk/rules/docs').set(json).send({ enabled: false });
    expect((await rule('docs')).enabled).toBe(false);
    const log = (await owner.get('/v1/audit?action=risk.threshold_updated')).body.items as Array<{ entityId: string; risk: string }>;
    expect(log.find((x) => x.entityId === 'docs')?.risk).toBe('risky');
    expect(((await other.get('/v1/risk/rules')).body.rules as Array<{ id: string; params: Record<string, number> }>).find((x) => x.id === 'late_cut')!.params.mCount).toBe(4);
    await owner.put('/v1/risk/rules/docs').set(json).send({ enabled: true });
  });
  it('แก้บางค่า = ค่าอื่นที่ตั้งไว้คงเดิม · ตรวจกลางไม่เกินสูงกับชุดที่รวมแล้ว (ผู้ตรวจ 2d ข้อ 1)', async () => {
    expect((await owner.put('/v1/risk/rules/refund').set(json).send({ params: { mCount: 6 } })).body.params).toMatchObject({ mCount: 6 });
    expect((await owner.put('/v1/risk/rules/refund').set(json).send({ params: { hSum: 500_000 } })).body.params).toEqual({ mCount: 6, hSum: 500_000 });
    await owner.put('/v1/risk/rules/count_miss').set(json).send({ params: { hHours: 48 } });
    expect((await owner.put('/v1/risk/rules/count_miss').set(json).send({ params: { mHours: 30 } })).body.params).toEqual({ mHours: 30, hHours: 48 });
    expect((await owner.put('/v1/risk/rules/count_miss').set(json).send({ params: { mHours: 60 } })).body).toEqual({ error: 'medium_above_high' });
    await owner.put('/v1/risk/rules/refund').set(json).send({ params: { mCount: 3, hSum: 300_000 } });
  });

  it('เรื่องที่ต้องตั้งค่าร้านก่อน: ยังไม่ตั้ง = ไม่คำนวณ บอกว่าต้องตั้งอะไร', async () => {
    expect((await rule('cash_high')).unavailable).toBe('cashDrawerCap');
    expect((await rule('after_hours')).unavailable).toBe('openHours');
  });
});

describe('รายงานจากข้อมูลจริง', () => {
  it('จ่ายภายหลัง ไม่มัดจำ ไม่ใช่คู่ค้า: นับราย + ยอด · ระดับตามเกณฑ์ · มีชื่อคนทำ', async () => {
    const c = await newCustomer();
    expect((await rent(c, { paymentMode: 'at_checkout', depositMethod: 'none', payLaterReasonText: 'รอโอน' })).status).toBe(201);
    const r = await rule('paylater');
    expect(r.count).toBe(1);
    expect(r.total).toBe(50_000);
    expect(r.level).toBe('normal');
    expect(r.items[0]!.text).toContain('รอโอน');
    expect(r.items[0]!.actorId).toBeTruthy();
    for (let i = 0; i < 3; i++) await rent(await newCustomer(), { paymentMode: 'at_checkout', depositMethod: 'none' });
    expect((await rule('paylater')).level).toBe('medium');
  });

  it('ลูกค้าติดธง: ระบบปฏิเสธการเปิดสัญญาแต่ยังบันทึกการพยายาม · 2 ครั้ง = กลาง', async () => {
    const c = await newCustomer();
    await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: true, doNotRentReason: 'ทำรถเสียหายไม่จ่าย' });
    expect((await rent(c)).body.error).toBe('customer_blocked');
    expect((await rule('flagged')).level).toBe('normal');
    expect((await rent(c)).body.error).toBe('customer_blocked');
    const r = await rule('flagged');
    expect(r.count).toBe(2);
    expect(r.level).toBe('medium');
  });

  it('คืนเงิน + ส่วนลด นับจากบิลจริง', async () => {
    const c = await newCustomer();
    const rt = (await rent(c, { paymentMode: 'pay_now' })).body as { id: string; billId: string };
    await owner.post(`/v1/bills/${rt.billId}/lines`).set(json).send({ kind: 'discount', description: 'ลด', amount: 5_000, reason: 'ลูกค้าประจำ' });
    await staff.post(`/v1/bills/${rt.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 45_000, clientId: randomUUID() }] });
    // จ่ายครบแล้วยกเลิกสัญญา → ยอดคืนไปอยู่บิลที่เปิด → คืนเงินจากบิลนั้น (ทางเดียวที่คืนเงินได้ตามกฎเดิม)
    const cancel = await owner.post(`/v1/rentals/${rt.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(cancel.body).not.toHaveProperty('error');
    const open = ((await owner.get('/v1/bills?status=open')).body as Array<{ id: string; customerId: string; balance: number }>).find((b) => b.customerId === c)!;
    expect(open.balance).toBeLessThan(0);
    const rf = await owner.post(`/v1/bills/${open.id}/refunds`).set(json).send({ method: 'cash', amount: 10_000, reason: 'คืนเงินลูกค้า', clientId: randomUUID() });
    expect(rf.body).not.toHaveProperty('error');
    expect(await rule('disc')).toMatchObject({ count: 1, total: 5_000, level: 'normal' });
    expect(await rule('refund')).toMatchObject({ count: 1, total: 10_000 });
  });

  it('ปิดกะยอดไม่ตรง: ขาด ฿200 ในกะเดียว = สูง · ตารางพนักงานนับกะของคนนั้น', async () => {
    const sh = await openShift(100_000);
    const close = await staff.post(`/v1/shifts/${sh.id}/close`).set(json).send({ countedCash: sh.expectedCash - 20_000, floatLeft: 0, note: 'ทอนผิด' });
    expect(close.body).not.toHaveProperty('error');
    const r = await rule('cash_short');
    expect(r).toMatchObject({ count: 1, total: 20_000, level: 'high' });
    const me = (await report()).staff.find((p) => p.counts.cash_short)!;
    expect(me.shifts).toBeGreaterThanOrEqual(1);
  });

  it('เงินสดในลิ้นชักเกินเพดาน: ตั้งเพดานแล้วจึงคำนวณ', async () => {
    await owner.patch('/v1/settings').set(json).send({ cashDrawerCap: 50_000 });
    const sh = await openShift(150_000);
    await staff.post(`/v1/shifts/${sh.id}/close`).set(json).send({ countedCash: sh.expectedCash, floatLeft: 0 });
    expect(await rule('cash_high')).toMatchObject({ unavailable: null, count: 1, level: 'normal' });
  });

  it('ยกเลิกสัญญาหลังปล่อยรถ 1 ครั้ง = กลาง', async () => {
    const rt = (await rent(await newCustomer(), { paymentMode: 'pay_now' })).body as { id: string };
    expect((await staff.post(`/v1/rentals/${rt.id}/release`).set(json).send({})).body).not.toHaveProperty('error');
    expect((await owner.post(`/v1/rentals/${rt.id}/cancel`).set(json).send({ reason: 'กดผิดคัน' })).body).not.toHaveProperty('error');
    expect(await rule('cancel_after')).toMatchObject({ count: 1, level: 'medium' });
  });

  it('ทำรายการนอกเวลาเปิดร้าน: ตั้งเวลาเปิดแล้วนับรายการที่บันทึกนอกเวลา (การเปิดดูไม่นับ)', async () => {
    const now = new Date();
    const hh = (h: number) => `${String(((h % 24) + 24) % 24).padStart(2, '0')}:00`;
    // เวลาร้านตั้งต้นเป็น Asia/Bangkok (UTC+7) · ตั้งให้ร้านเปิดช่วงที่ไม่ใช่ตอนนี้
    const localHour = (now.getUTCHours() + 7) % 24;
    await owner.patch('/v1/settings').set(json).send({ openTime: hh(localHour + 2), closeTime: hh(localHour + 3) });
    await newCustomer();
    const r = await rule('after_hours');
    expect(r.unavailable).toBeNull();
    expect(r.count).toBeGreaterThan(0);
    expect(r.items.every((i) => !i.text.includes('view'))).toBe(true);
    await owner.patch('/v1/settings').set(json).send({ openTime: null, closeTime: null });
  });

  it('ค่าเสียหาย: บิลเดียวหลายรายการไม่นับซ้ำ (ยอดขาด = ค่าเสียหายรวม ไม่เกินยอดค้างของบิล)', async () => {
    const c = await newCustomer();
    const rt = (await rent(c, { paymentMode: 'pay_now' })).body as { billId: string };
    for (const n of [1, 2]) await owner.post(`/v1/bills/${rt.billId}/lines`).set(json).send({ kind: 'damage', description: `รอย ${n}`, amount: 100_000, reason: `รอย ${n}` });
    await staff.post(`/v1/bills/${rt.billId}/payments`).set(json).send({ payments: [{ method: 'transfer', amount: 150_000, clientId: randomUUID() }] });
    const r = await rule('damage');
    expect(r.count).toBe(1);
    expect(r.total).toBe(100_000);
    expect(r.level).toBe('medium');
  });

  it('ลูกค้าติดธง: ส่งคำขอเดิมซ้ำ = พยายาม 1 ครั้ง · ติดธงใหม่ทีหลังไม่ย้อนนับการปล่อยรถที่ทำตอนไม่มีธง', async () => {
    const before = (await rule('flagged')).count;
    const c = await newCustomer();
    await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: true, doNotRentReason: 'ค้างเงิน' });
    const id = randomUUID();
    const send = () => staff.post('/v1/rentals').set(json).send({ id, customerId: c, days: 1, items: [{ variantId: gearM, quantity: 1 }] });
    expect((await send()).body.error).toBe('customer_blocked');
    expect((await send()).body.error).toBe('customer_blocked');
    expect((await rule('flagged')).count).toBe(before + 1);
    // ปลดธง → ปล่อยรถถูกต้อง → ติดธงอีกครั้ง
    await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: false });
    const ok = (await rent(c, { paymentMode: 'pay_now' })).body as { id: string };
    expect((await staff.post(`/v1/rentals/${ok.id}/release`).set(json).send({})).body).not.toHaveProperty('error');
    await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: true, doNotRentReason: 'ค้างเงินอีก' });
    expect((await rule('flagged')).items.some((i) => i.tag === 'released')).toBe(false);
  });

  it('ลูกค้าติดธง: นาฬิกาเครื่องพนักงานเดินเร็ว (เวลาปล่อยรถล้ำหน้า) แล้วติดธงทีหลัง = ไม่นับว่าปล่อยตอนติดธง', async () => {
    // เดิมเทียบเวลาปล่อยรถ (จากเครื่อง) กับเวลาติดธง (ฐานข้อมูล) · นาฬิกาเครื่องเร็ว 1 นาที → ธงที่ติดทีหลังดูเหมือนมาก่อน
    const c = await newCustomer();
    const ok = (await rent(c, { paymentMode: 'pay_now' })).body as { id: string };
    const ahead = new Date(Date.now() + 60_000).toISOString();
    expect((await staff.post(`/v1/rentals/${ok.id}/release`).set(json).send({ releasedAt: ahead })).body).not.toHaveProperty('error');
    await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: true, doNotRentReason: 'ค้างเงิน' });
    expect((await rule('flagged')).items.some((i) => i.tag === 'released' && i.key.includes(ok.id))).toBe(false);
  });

  it('ลูกค้าติดธง: ร่างเดียวกันเปลี่ยนเป็นลูกค้าติดธงอีกคน = นับ 2 ครั้ง (ผู้ตรวจ 2d รอบ 2 ข้อ 3)', async () => {
    const before = (await rule('flagged')).count;
    const a = await newCustomer();
    const b = await newCustomer();
    for (const c of [a, b]) await owner.patch(`/v1/customers/${c}`).set(json).send({ doNotRent: true, doNotRentReason: 'ค้างเงิน' });
    const id = randomUUID();
    for (const c of [a, b]) expect((await staff.post('/v1/rentals').set(json).send({ id, customerId: c, days: 1, items: [{ variantId: gearM, quantity: 1 }] })).body.error).toBe('customer_blocked');
    expect((await rule('flagged')).count).toBe(before + 2);
  });

  it('ตั้งเวลาเปิดเท่าเวลาปิดไม่ได้', async () => {
    expect((await owner.patch('/v1/settings').set(json).send({ openTime: '08:00', closeTime: '08:00' })).body).toEqual({ error: 'hours_same' });
  });

  it('ตารางพนักงาน: จำนวนรายการต่อเรื่องของแต่ละคน (ไม่ตัดสินว่าใครผิด)', async () => {
    const rep = await report();
    const totalPay = rep.staff.reduce((n, p) => n + (p.counts.paylater ?? 0), 0);
    expect(totalPay).toBe((await rule('paylater')).count);
  });

  it('ร้านอื่นไม่เห็นรายการของร้านนี้', async () => {
    const r = (await report(other)).rules.find((x) => x.id === 'paylater')!;
    expect(r.count).toBe(0);
  });
});

describe('ตรวจแล้ว', () => {
  it('กดตรวจแล้ว → เข้าประวัติ · มีรายการใหม่หลังกด = ต้องดูอีกครั้ง', async () => {
    const month = (await report()).month;
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'paylater', month })).status).toBe(200);
    expect((await rule('paylater')).review).toMatchObject({ stale: false });
    await new Promise((r) => setTimeout(r, 20));
    await rent(await newCustomer(), { paymentMode: 'at_checkout', depositMethod: 'none' });
    const after = await rule('paylater');
    expect(after.review).toMatchObject({ stale: true });
    const log = (await owner.get('/v1/audit?action=risk.reviewed')).body.items as Array<{ entityId: string }>;
    expect(log.some((x) => x.entityId === 'paylater')).toBe(true);
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'nope', month })).status).toBe(404);
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'paylater', month: '2026-13' })).status).toBe(400);
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'paylater', month: '2999-01' })).status).toBe(400);
  });
  it('รายการที่เข้าเกณฑ์ทีหลังแม้วันที่คำนวณจะก่อนเวลากดตรวจ = ต้องดูอีกครั้ง (ผู้ตรวจ 2d รอบ 2 ข้อ 1)', async () => {
    const today = (await owner.get('/v1/today')).body.date as string;
    const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: `Tax ${s}`, tracking: 'unit', codePrefix: 'TX-', pricePerDay: 20_000 })).body.id;
    const add = async (expires: string) => {
      const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t })).body.id as string;
      expect((await owner.patch(`/v1/assets/${a}/service-info`).set(json).send({ insuranceExpiresOn: expires })).status).toBe(200);
    };
    await add(plus(5));
    const month = (await report()).month;
    await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'tax', month });
    expect((await rule('tax')).review).toMatchObject({ stale: false });
    // รถคันใหม่หมดในอีก 5 วัน: วันเริ่มเตือน (−30 วัน) อยู่ก่อนเวลากดตรวจ แต่ไม่เคยเห็น
    await add(plus(5));
    expect((await rule('tax')).review).toMatchObject({ stale: true });
    // ขยายวันเตือน → รถที่หมดอีก 45 วันเข้าเกณฑ์ = ใหม่
    await add(plus(45));
    await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'tax', month });
    expect((await rule('tax')).review).toMatchObject({ stale: false });
    const warnBefore = (await owner.get('/v1/settings')).body.expiryWarnDays as number;
    onTestFinished(async () => {
      await owner.patch('/v1/settings').set(json).send({ expiryWarnDays: warnBefore });
    });
    expect((await owner.patch('/v1/settings').set(json).send({ expiryWarnDays: 60 })).status).toBe(200);
    expect((await rule('tax')).review).toMatchObject({ stale: true });
    // ส่งรายการที่เห็นบนหน้า: รายการที่ไม่ได้แสดงตอนกด ยังนับว่าใหม่
    const shown = Object.fromEntries((await rule('tax')).items.map((i) => [i.key, 0]));
    await add(plus(3));
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'tax', month, shown })).status).toBe(200);
    expect((await rule('tax')).review).toMatchObject({ stale: true });
    // เกินจำนวนที่รับได้ = 400 (หน้าเว็บไม่ต้องส่ง)
    const many = Object.fromEntries(Array.from({ length: 1_501 }, (_, i) => [`k${i}`, 0]));
    expect((await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'tax', month, shown: many })).status).toBe(400);
  });

  it('ยอดเพิ่มระหว่างดูกับกดตรวจ = ยังต้องดูอีก (ผู้ตรวจ 2d รอบ 4)', async () => {
    const month = (await report()).month;
    const c = await newCustomer();
    await rent(c, { paymentMode: 'at_checkout', depositMethod: 'none' });
    const seenNow = (await rule('paylater')).items.map((i) => [i.key, (i as { amount?: number }).amount ?? 0] as const);
    // หน้าเว็บเห็นยอดน้อยกว่าตอนนี้ 1 สตางค์ (จำลองยอดที่เพิ่มหลังเปิดดู)
    const shown = Object.fromEntries(seenNow.map(([k, a], i) => [k, i === 0 ? a - 1 : a]));
    await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'paylater', month, shown });
    expect((await rule('paylater')).review).toMatchObject({ stale: true });
    await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'paylater', month, shown: Object.fromEntries(seenNow) });
    expect((await rule('paylater')).review).toMatchObject({ stale: false });
  });

  it('ส่วนลดเดิม: เปลี่ยนเพดานทีหลังจนป้ายเกินเพดานขึ้น ไม่นับเป็นรายการใหม่ (ผู้ตรวจ 2d รอบ 3)', async () => {
    const cap = (await owner.get('/v1/settings')).body.staffDiscountCap as number;
    onTestFinished(async () => {
      await owner.patch('/v1/settings').set(json).send({ staffDiscountCap: cap });
    });
    await owner.patch('/v1/settings').set(json).send({ staffDiscountCap: 10_000 });
    const rt = (await rent(await newCustomer(), { paymentMode: 'pay_now' })).body as { billId: string };
    const line = await staff.post(`/v1/bills/${rt.billId}/lines`).set(json).send({ kind: 'discount', description: 'ลด', amount: 5_000, reason: 'ลูกค้าประจำ' });
    expect(line.body).not.toHaveProperty('error');
    const month = (await report()).month;
    await owner.post('/v1/risk/reviews').set(json).send({ ruleId: 'disc', month });
    expect((await rule('disc')).items.some((i) => i.tag === 'over_cap_unapproved')).toBe(false);
    await owner.patch('/v1/settings').set(json).send({ staffDiscountCap: 1_000 });
    const after = await rule('disc');
    expect(after.items.some((i) => i.tag === 'over_cap_unapproved')).toBe(true);
    expect(after.review).toMatchObject({ stale: false });
  });

  it('เดือนในอนาคต / รูปแบบผิด = 400', async () => {
    expect((await owner.get('/v1/risk/report?month=2999-01')).status).toBe(400);
    expect((await owner.get('/v1/risk/report?month=2026-1')).status).toBe(400);
  });
});
