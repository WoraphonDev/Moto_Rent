// ADR 0004 ขั้น 5 · เลขอ้างอิงการรับเงิน (โอน/PromptPay = เลขสลิป · บัตร = รหัสอนุมัติ) + เงินเข้าบัญชีให้เจ้าของเทียบ
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, payRef, signupShop, startApp, suffix, type Agent } from './helpers.js';

const s = suffix();
let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
let variant = '';
let otherVariant = '';
async function bill(agent: Agent = staff, v = variant) {
  const c = (await agent.post('/v1/customers').set(json).send({ fullName: `P ${randomUUID().slice(0, 5)}` })).body.id;
  return (await agent.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: v, quantity: 1 }] })).body.billId as string;
}
const pay = (billId: string, p: Record<string, unknown>, agent: Agent = staff) => agent.post(`/v1/bills/${billId}/payments`).set(json).send({ payments: [{ amount: 10_000, clientId: randomUUID(), ...p }] });

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, `pr${s}`);
  other = await signupShop(app, `po${s}`);
  staff = await addStaff(app, owner, `pr.st.${s}`);
  const g = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  variant = (await owner.post(`/v1/asset-types/${g}/variants`).set(json).send({ label: 'M', quantity: 99 })).body.id;
  const og = (await other.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  otherVariant = (await other.post(`/v1/asset-types/${og}/variants`).set(json).send({ label: 'M', quantity: 99 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('รับเงิน: เลขอ้างอิง', () => {
  it('โอน/PromptPay/บัตร ต้องมีเลข · รูปแบบผิด = 400 · เงินสดใส่เลขไม่ได้', async () => {
    const b = await bill();
    expect((await pay(b, { method: 'promptpay' })).body).toMatchObject({ error: 'payment_reference_required' });
    expect((await pay(b, { method: 'card', reference: 'ก12' })).body).toMatchObject({ error: 'payment_reference_format' });
    expect((await pay(b, { method: 'cash', reference: '1234' })).body).toMatchObject({ error: 'payment_reference_unexpected' });
  });
  it('เว้นวรรค/ขีดตัดให้ · เก็บตัวใหญ่ · แสดงในบิล', async () => {
    const b = await bill();
    const ref = `ab-${s} 99`;
    const r = await pay(b, { method: 'transfer', reference: ref });
    expect(r.status).toBe(200);
    expect(r.body.payments[0]).toMatchObject({ method: 'transfer', reference: `AB${s.toUpperCase()}99` });
  });
  it('สลิปเดียวปิด 2 บิลไม่ได้ (บอกบิลเดิม) · คนละวิธีจ่ายได้ · ร้านอื่นใช้เลขเดียวกันได้', async () => {
    const ref = payRef();
    const b1 = await bill();
    expect((await pay(b1, { method: 'promptpay', reference: ref })).status).toBe(200);
    const b2 = await bill();
    const dup = await pay(b2, { method: 'promptpay', reference: ref.toLowerCase() });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: 'payment_reference_used', billId: b1 });
    // PromptPay กับโอน = สลิปแบบเดียวกัน → สลับช่องก็ใช้ซ้ำไม่ได้
    expect((await pay(b2, { method: 'transfer', reference: ref })).body).toMatchObject({ error: 'payment_reference_used', billId: b1 });
    expect((await pay(b2, { method: 'card', reference: ref })).status).toBe(200);
    const ob = await bill(other, otherVariant);
    expect((await pay(ob, { method: 'promptpay', reference: ref }, other)).status).toBe(200);
  });
  it('เลขซ้ำในคำขอเดียวกัน = 400 · บิลที่ยกเลิกแล้วไม่กันเลข', async () => {
    const b = await bill();
    const ref = payRef();
    const twice = await staff.post(`/v1/bills/${b}/payments`).set(json).send({ payments: [{ method: 'promptpay', reference: ref, amount: 5_000 }, { method: 'promptpay', reference: ref, amount: 5_000 }] });
    expect(twice.body).toMatchObject({ error: 'payment_reference_repeated' });
    // บิลที่ปิดด้วยเลขนี้ถูกยกเลิก (เจ้าของ) → รับเลขนี้กับบิลใหม่ได้
    const old = await bill();
    await pay(old, { method: 'transfer', reference: ref, amount: 5_000 });
    expect((await owner.post(`/v1/bills/${old}/void`).set(json).send({ reason: 'ออกบิลผิด' })).status).toBe(200);
    expect((await pay(b, { method: 'transfer', reference: ref })).status).toBe(200);
    // บิลที่ยกเลิกยังขึ้นในเงินเข้าบัญชี (เงินเข้าธนาคารจริง) แต่ไม่นับในยอดรวม
    const bank = (await owner.get(`/v1/owner/bank-payments?q=${ref}`)).body as { rows: Array<{ billId: string; voided: boolean }> };
    expect(bank.rows.find((r) => r.billId === old)).toMatchObject({ voided: true });
  });
});

describe('บัตร: รหัสอนุมัติวนซ้ำได้', () => {
  it('รหัสเดียวกันคนละยอด = รับได้ · รหัสเดียวกัน + ยอดเดียวกัน = ซ้ำ', async () => {
    const code = `C${s.toUpperCase()}`;
    const b1 = await bill();
    expect((await pay(b1, { method: 'card', reference: code, amount: 10_000 })).status).toBe(200);
    const b2 = await bill();
    expect((await pay(b2, { method: 'card', reference: code, amount: 6_000 })).status).toBe(200);
    expect((await pay(b2, { method: 'card', reference: code, amount: 4_000 })).status).toBe(200);
    const b3 = await bill();
    expect((await pay(b3, { method: 'card', reference: code, amount: 10_000 })).body).toMatchObject({ error: 'payment_reference_used', billId: b1 });
  });
});

describe('เงินเข้าบัญชี (เทียบกับแอปธนาคาร)', () => {
  it('รายการวันนี้ + ยอดรวมช่องทาง · ค้นเลข/ยอด · เงินสดไม่อยู่ · พนักงานดูไม่ได้ · ร้านอื่นไม่เห็น', async () => {
    const ref = payRef();
    const b = await bill();
    await staff.post(`/v1/bills/${b}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 3_000 }, { method: 'promptpay', reference: ref, amount: 7_000 }] });
    const all = (await owner.get('/v1/owner/bank-payments')).body as { rows: Array<{ reference: string; method: string; amount: number; billId: string }>; totals: Record<string, number>; count: number };
    expect(all.rows.some((r) => r.method === 'cash')).toBe(false);
    expect(all.rows.find((r) => r.reference === ref)).toMatchObject({ amount: 7_000, billId: b });
    expect(all.totals.promptpay).toBeGreaterThanOrEqual(7_000);
    const hit = (await owner.get(`/v1/owner/bank-payments?q=${ref.slice(2, 8).toLowerCase()}`)).body;
    expect(hit.rows.map((r: { reference: string }) => r.reference)).toContain(ref);
    expect(hit.count).toBe(all.count);
    expect(hit.totals).toEqual(all.totals);
    expect((await owner.get('/v1/owner/bank-payments?q=70')).body.rows.some((r: { reference: string }) => r.reference === ref)).toBe(true);
    // ยอดแบบที่คัดลอกจากแอปธนาคาร (มีจุลภาค/ทศนิยม)
    expect((await owner.get(`/v1/owner/bank-payments?q=${encodeURIComponent('฿70.00')}`)).body.rows.some((r: { reference: string }) => r.reference === ref)).toBe(true);
    expect(all.rows.find((r) => r.reference === ref)).toMatchObject({ time: expect.stringMatching(/^\d{2}:\d{2}$/) });
    // วันที่ไม่มีจริง = 400 (ไม่ใช่ 500)
    expect((await owner.get('/v1/owner/bank-payments?date=2026-02-30')).status).toBe(400);
    expect((await staff.get('/v1/owner/bank-payments')).status).toBe(403);
    expect(((await other.get('/v1/owner/bank-payments')).body.rows as Array<{ reference: string }>).some((r) => r.reference === ref)).toBe(false);
  });
});
