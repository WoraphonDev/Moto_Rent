// B1b · Q9 คืนเงินลูกค้า: บันทึกเป็นรายการ (วิธี จำนวน เหตุผล) · ไม่เกินยอดต้องคืน · ส่งซ้ำไม่คืนซ้ำ
// เงินสดหักจากกะของคนคืน · เจ้าของ/ผู้จัดการทุกบิล · พนักงานเฉพาะยกเลิกก่อนปล่อย/ภายใน 15 นาที · รายการเสี่ยงในประวัติ
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, releaseRental, signupShop, startApp, suffix, type Agent, payRef } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let manager: Agent;
const s = suffix();
const ids = {} as Record<'atv' | 'gear' | 'gearM', string>;
const units: string[] = [];

async function addManager(username: string): Promise<Agent> {
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: username, role: 'manager' });
  const token = String(inv.body.url).split('/').pop();
  const m = request.agent(app.getHttpServer());
  await m.post(`/v1/invitations/${token}/accept`).set(json).send({ password: 'Manager-lagoon-88' });
  const login = await m.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Manager-lagoon-88' });
  const ap = await owner.post(`/v1/devices/${login.body.deviceId}/approve`).set(json).send({ code: login.body.approvalCode });
  const ok = await m.get('/v1/auth/pending');
  if (ok.body.status !== 'ok') throw new Error(`manager login failed: ${JSON.stringify(login.body)} ${ap.status} ${JSON.stringify(ap.body)} ${JSON.stringify(ok.body)}`);
  return m;
}
async function customer(name: string) {
  return (await staff.post('/v1/customers').set(json).send({ fullName: `${name} ${s}` })).body.id as string;
}
/** สัญญาอุปกรณ์ 1 ชิ้น (100 บาท) จ่ายเงินสดครบ → คืน id สัญญา + บิล */
async function paidGearRental(by: Agent) {
  const r = await by.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: await customer('G'), days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] });
  expect(r.status).toBe(201);
  const pay = await by.post(`/v1/bills/${r.body.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] });
  expect(pay.status).toBe(200);
  return { rentalId: r.body.id as string, billId: r.body.billId as string };
}
/** ยกเลิกสัญญา → บิลที่มียอดต้องคืน (บิลเดิมถ้ายังเปิด · บิลเปิดใหม่ของลูกค้าถ้าบิลเดิมจ่ายปิดไปแล้ว) */
async function cancel(by: Agent, rentalId: string, reason = 'ลูกค้าเปลี่ยนใจ') {
  const r = await by.post(`/v1/rentals/${rentalId}/cancel`).set(json).send({ reason });
  if (r.status !== 200) throw new Error(`cancel ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.billId as string;
}
const refund = (by: Agent, billId: string, body: Record<string, unknown>) =>
  by.post(`/v1/bills/${billId}/refunds`).set(json).send({ method: 'cash', reason: 'ลูกค้ายกเลิก', clientId: randomUUID(), ...body });

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `rf.${s}`);
  manager = await addManager(`rfm.${s}`);
  ids.atv = (await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  for (let i = 0; i < 3; i++) units.push((await owner.post('/v1/assets').set(json).send({ assetTypeId: ids.atv })).body.id);
  ids.gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  ids.gearM = (await owner.post(`/v1/asset-types/${ids.gear}/variants`).set(json).send({ label: 'M', quantity: 20 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('Q9 คืนเงินลูกค้า', () => {
  it('ยกเลิกก่อนปล่อย (พนักงานยกเลิกได้) → พนักงานบันทึกคืนเงินสดได้ · คืนครบบิลปิด · เงินสดออกจากกะพนักงาน', async () => {
    const before = (await staff.get('/v1/shifts/current')).body.shift?.expectedCash ?? 0;
    const { rentalId, billId: paidBill } = await paidGearRental(staff);
    // จ่ายครบแล้วบิลปิด · ยกเลิกทีหลัง → ยอดคืนไปอยู่บิลเปิดของลูกค้า (บิลเดิมไม่ถูกแก้)
    expect((await staff.get(`/v1/bills/${paidBill}`)).body.status).toBe('paid');
    const billId = await cancel(staff, rentalId);
    expect(billId).not.toBe(paidBill);
    const b = await staff.get(`/v1/bills/${billId}`);
    expect(b.body).toMatchObject({ status: 'open', refundDue: 10_000, staffMayRefund: true });
    const r = await refund(staff, billId, { amount: 10_000 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'paid', balance: 0, refundDue: 0, refunded: 10_000 });
    expect(r.body.refunds).toHaveLength(1);
    expect(r.body.refunds[0]).toMatchObject({ method: 'cash', amount: 10_000, reason: 'ลูกค้ายกเลิก' });
    const shift = (await staff.get('/v1/shifts/current')).body.shift;
    expect(shift.expectedCash - before).toBe(0); // +100 รับ −100 คืน
    expect(JSON.stringify(shift)).toContain('คืนเงินลูกค้า');
  });

  it('ยกเลิกหลังปล่อยเกิน 15 นาที (เจ้าของ) → พนักงานคืนไม่ได้ · ผู้จัดการคืนได้', async () => {
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: await customer('L'), days: 1, items: [{ assetId: units[0] }] });
    expect(r.status).toBe(201);
    await releaseRental(owner, r.body.id, new Date(Date.now() - 3_600_000).toISOString());
    // จ่ายบางส่วน (บิลยังเปิด) แล้วเจ้าของยกเลิกหลังปล่อยเกิน 15 นาที → ยอดคืนอยู่บิลเดิม
    await owner.post(`/v1/bills/${r.body.billId}/payments`).set(json).send({ payments: [{ method: 'transfer', reference: payRef(), amount: 50_000, clientId: randomUUID() }] });
    const billId = await cancel(owner, r.body.id, 'รถเสีย เปลี่ยนคันไม่ได้');
    expect(billId).toBe(r.body.billId);
    const b = await staff.get(`/v1/bills/${billId}`);
    expect(b.body).toMatchObject({ refundDue: 50_000, staffMayRefund: false });
    const denied = await refund(staff, billId, { amount: 50_000, method: 'transfer' });
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe('refund_owner_or_manager');
    const ok = await refund(manager, billId, { amount: 30_000, method: 'transfer' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'open', refundDue: 20_000 });
  });

  it('เกินยอดต้องคืนไม่ได้ · ไม่มีเหตุผลไม่ได้ · บิลที่ไม่ต้องคืน = 409', async () => {
    const { rentalId, billId: paidBill } = await paidGearRental(owner);
    const closed = await refund(owner, paidBill, { amount: 100 });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe('bill_closed');
    const billId = await cancel(owner, rentalId, 'ทดสอบ');
    const over = await refund(owner, billId, { amount: 10_001 });
    expect(over.body).toEqual({ error: 'refund_over_due', refundDue: 10_000 });
    expect((await refund(owner, billId, { amount: 100, reason: '  ' })).status).toBe(400);
  });

  it('ส่งซ้ำ clientId เดิม (คำตอบหาย) → ผลเดิม ไม่คืนซ้ำ · clientId เดิมแต่จำนวนต่าง = 409', async () => {
    const { rentalId } = await paidGearRental(owner);
    const billId = await cancel(owner, rentalId, 'ทดสอบ');
    const clientId = randomUUID();
    const [a, b] = await Promise.all([refund(owner, billId, { amount: 4_000, clientId }), refund(owner, billId, { amount: 4_000, clientId })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bill = await owner.get(`/v1/bills/${billId}`);
    expect(bill.body.refunds).toHaveLength(1);
    expect(bill.body.refundDue).toBe(6_000);
    const diff = await refund(owner, billId, { amount: 5_000, clientId });
    expect(diff.status).toBe(409);
    expect(diff.body.error).toBe('refund_duplicate');
  });

  it('ประวัติ: bill.refund เป็นรายการเสี่ยง พร้อมเหตุผล', async () => {
    const audits = await owner.get('/v1/audit?risky=1');
    const list = (audits.body.items) as Array<{ action: string; reason: string | null }>;
    const row = list.find((x) => x.action === 'bill.refund');
    expect(row).toBeTruthy();
    expect(row!.reason).toBe('ลูกค้ายกเลิก');
  });

  it('บิลมีส่วนลดทั้งบิลแล้วจ่ายปิด · ยกเลิกทีหลัง → คืนได้ไม่เกินเงินที่จ่ายจริง', async () => {
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: await customer('D'), days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] });
    await owner.post(`/v1/bills/${r.body.billId}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: 3_000, reason: 'ลูกค้าประจำ' });
    await owner.post(`/v1/bills/${r.body.billId}/payments`).set(json).send({ payments: [{ method: 'transfer', reference: payRef(), amount: 7_000, clientId: randomUUID() }] });
    const billId = await cancel(owner, r.body.id, 'ทดสอบ');
    expect((await owner.get(`/v1/bills/${billId}`)).body.refundDue).toBe(7_000);
  });

  it('รายงาน/ปิดยอดวัน: เงินเข้าสุทธิหลังคืน', async () => {
    const today = await owner.get('/v1/today');
    const cash = (today.body.moneyToday as Array<{ method: string; total: number }>).find((m) => m.method === 'cash');
    // รับเงินสด 3 สัญญา × 100 = 300 · คืนเงินสด 100 + 40 = 140 → สุทธิ 160 บาท
    expect(cash?.total).toBe(16_000);
  });
});
