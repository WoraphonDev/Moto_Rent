// B1 หลัง Codex review (mock V1B1PayFix / V1B1ExtendFix ที่ Zo อนุมัติ 2026-11-23)
// - เครื่องที่ไม่รู้ผลจบได้ 2 ทาง: ระบบยืนยันด้วยรหัสคำขอ หรือ "ปิดรหัส" (คำขอเดิมไปถึงทีหลังก็ไม่บันทึก)
// - ตรวจผลการต่อเวลาด้วยรหัสคำขอ ไม่ใช่ดูว่าวันคืนเปลี่ยน (อีกเครื่องต่อไปแล้วต้องไม่นับว่าคำขอนี้สำเร็จ)
// - Codex ข้อ 4: รหัสคำขอเดียวกันกับสองสัญญาพร้อมกัน → 409 request_id_reused (ไม่ใช่ duplicate)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, withTenant } from '@rental/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let staff2: Agent;
let other: Agent;
const s = suffix();
let typeId = '';
let orgId = '';
let ownerId = '';
const DAY = 86_400_000;

async function newAsset() {
  const r = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId });
  if (r.status !== 201) throw new Error(`asset failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; code: string };
}

async function newRental(days = 2) {
  const a = await newAsset();
  const c = await staff.post('/v1/customers').set(json).send({ fullName: `BC ${randomUUID().slice(0, 6)}` });
  const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c.body.id, days, items: [{ assetId: a.id }] });
  if (r.status !== 201) throw new Error(`rental failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; billId: string; dueAt: string };
}

async function count(q: ReturnType<typeof sql>) {
  const db = createDb(process.env.DATABASE_APP_URL!, 1);
  try {
    const r = await withTenant(db, { userId: ownerId, orgId }, (tx) => tx.execute<{ n: number }>(q));
    return Number(r.rows[0]!.n);
  } finally {
    await db.$client.end();
  }
}

const pay = (agent: Agent, billId: string, clientId: string, amount = 10_000) =>
  agent.post(`/v1/bills/${billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount, clientId }] });
const voidPay = (agent: Agent, billId: string, clientIds: string[]) => agent.post(`/v1/bills/${billId}/payments/void`).set(json).send({ clientIds });
const extend = (agent: Agent, rentalId: string, requestId: string, days = 1) => agent.post(`/v1/rentals/${rentalId}/extend`).set(json).send({ days, requestId });
const voidExt = (agent: Agent, rentalId: string, requestId: string) => agent.post(`/v1/rentals/${rentalId}/extend/void`).set(json).send({ requestId });
const extStatus = (agent: Agent, rentalId: string, requestId: string) => agent.get(`/v1/rentals/${rentalId}/extensions/${requestId}`);

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  const me = await owner.get('/v1/auth/me');
  orgId = me.body.org.id;
  ownerId = me.body.user.id;
  staff = await addStaff(app, owner, `bc.${s}`);
  staff2 = await addStaff(app, owner, `bc2.${s}`);
  other = await signupShop(app, `${s}y`);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('รับเงิน: ปิดรหัสรายการที่ไม่รู้ผล', () => {
  it('ยังไม่ถึงระบบ → ปิดรหัส = voided · คำขอเดิมไปถึงทีหลัง → 409 request_voided · ไม่มีเงินเข้า · audit การปิด 1', async () => {
    const r = await newRental();
    const clientId = randomUUID();
    const v = await voidPay(staff, r.billId, [clientId]);
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('voided');
    expect(v.body.bill.payments).toHaveLength(0);
    const late = await pay(staff, r.billId, clientId);
    expect(late.status).toBe(409);
    expect(late.body.error).toBe('request_voided');
    expect((await staff.get(`/v1/bills/${r.billId}`)).body.payments).toHaveLength(0);
    expect(await count(sql`select count(*)::int as n from audit_log where action = 'bill.payment_request_voided' and entity_id = ${r.billId}`)).toBe(1);
  });

  it('ถึงระบบแล้ว → ปิดรหัส = applied · ไม่ปิด · เงินยังอยู่ 1 รายการ', async () => {
    const r = await newRental();
    const clientId = randomUUID();
    expect((await pay(staff, r.billId, clientId)).status).toBe(200);
    const v = await voidPay(staff, r.billId, [clientId]);
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('applied');
    expect(v.body.bill.payments).toHaveLength(1);
    expect(await count(sql`select count(*)::int as n from request_voids where request_id = ${clientId}`)).toBe(0);
  });

  it('ปิดซ้ำ = voided เหมือนเดิม (ไม่ error) · audit ครั้งเดียว', async () => {
    const r = await newRental();
    const clientId = randomUUID();
    expect((await voidPay(staff, r.billId, [clientId])).body.status).toBe('voided');
    expect((await voidPay(staff, r.billId, [clientId])).body.status).toBe('voided');
    expect(await count(sql`select count(*)::int as n from audit_log where action = 'bill.payment_request_voided' and entity_id = ${r.billId}`)).toBe(1);
  });

  it('ปิดรหัสกับรับเงินมาพร้อมกัน → ผลตรงกันเสมอ: รับแล้ว+applied หรือ ปิดแล้ว+409', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await newRental();
      const clientId = randomUUID();
      const [p, v] = await Promise.all([pay(staff, r.billId, clientId), voidPay(staff2, r.billId, [clientId])]);
      const paid = (await staff.get(`/v1/bills/${r.billId}`)).body.payments.length;
      if (p.status === 200) {
        expect(v.body.status).toBe('applied');
        expect(paid).toBe(1);
      } else {
        expect(p.status).toBe(409);
        expect(p.body.error).toBe('request_voided');
        expect(v.body.status).toBe('voided');
        expect(paid).toBe(0);
      }
    }
  });

  it('Codex รอบ 2 ข้อ 4: รหัสชุดเดียวกันบางตัวถึงแล้วบางตัวไม่ (ชุดปน) → 409 request_ids_mixed ทั้งรับเงินและปิดรหัส · ไม่รับตัวที่เหลือ', async () => {
    const r = await newRental();
    const a = randomUUID();
    const b = randomUUID();
    expect((await pay(staff, r.billId, a)).status).toBe(200);
    const mixedPay = await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: a }, { method: 'cash', amount: 10_000, clientId: b }] });
    expect(mixedPay.status).toBe(409);
    expect(mixedPay.body.error).toBe('request_ids_mixed');
    // Codex รอบ 3 ข้อ 4: ปิดรหัสชุดปน = ปิดตัวที่ยังไม่ถึง (partial) ให้เครื่องจบได้ · ตัวที่เหลือมาทีหลังไม่บันทึก
    const mixedVoid = await voidPay(staff, r.billId, [a, b]);
    expect(mixedVoid.status).toBe(200);
    expect(mixedVoid.body.status).toBe('partial');
    expect(await count(sql`select count(*)::int as n from request_voids where request_id = ${b}`)).toBe(1);
    expect(await count(sql`select count(*)::int as n from request_voids where request_id = ${a}`)).toBe(0);
    const lateB = await pay(staff, r.billId, b);
    expect(lateB.status).toBe(409);
    expect(lateB.body.error).toBe('request_voided');
    expect((await staff.get(`/v1/bills/${r.billId}`)).body.payments).toHaveLength(1);
  });

  it('Codex รอบ 3 ข้อ 5: ชุดที่บางรายการมี clientId บางรายการไม่มี → 400 client_id_partial · ไม่บันทึก', async () => {
    const r = await newRental();
    const a = randomUUID();
    expect((await pay(staff, r.billId, a)).status).toBe(200);
    const res = await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: a }, { method: 'cash', amount: 5_000 }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('client_id_partial');
    expect((await staff.get(`/v1/bills/${r.billId}`)).body.payments).toHaveLength(1);
  });

  it('Codex รอบ 2 ข้อ 7: รหัสเดียวกัน รับเงินบิล A กับปิดรหัสบิล B พร้อมกัน → ผลตรงกันเสมอ', async () => {
    for (let i = 0; i < 4; i++) {
      const ra = await newRental();
      const rb = await newRental();
      const clientId = randomUUID();
      const [p, v] = await Promise.all([pay(staff, ra.billId, clientId), voidPay(staff2, rb.billId, [clientId])]);
      const paid = (await staff.get(`/v1/bills/${ra.billId}`)).body.payments.length;
      const voided = await count(sql`select count(*)::int as n from request_voids where request_id = ${clientId}`);
      if (p.status === 200) {
        expect(v.status).toBe(409);
        expect(v.body.error).toBe('request_id_reused');
        expect([paid, voided]).toEqual([1, 0]);
      } else {
        expect(p.body.error).toBe('request_voided');
        expect(v.body.status).toBe('voided');
        expect([paid, voided]).toEqual([0, 1]);
      }
    }
  });

  it('ร้านอื่นปิดรหัสบิลของร้านนี้ไม่ได้ (404) · รูปแบบผิด = 400', async () => {
    const r = await newRental();
    expect((await voidPay(other, r.billId, [randomUUID()])).status).toBe(404);
    expect((await voidPay(staff, r.billId, [])).status).toBe(400);
    expect((await voidPay(staff, r.billId, ['x'])).status).toBe(400);
  });
});

describe('ต่อเวลา: ตรวจผลด้วยรหัสคำขอ + ปิดรหัส', () => {
  it('ยังไม่มีคำขอนี้ → unknown · ต่อแล้ว → applied พร้อมวันคืนก่อน/หลัง และชื่อคนต่อ', async () => {
    const r = await newRental();
    const requestId = randomUUID();
    const u = await extStatus(staff, r.id, requestId);
    expect(u.status).toBe(200);
    expect(u.body.status).toBe('unknown');
    expect(u.body.extension).toBeNull();
    expect((await extend(staff, r.id, requestId)).status).toBe(200);
    const ap = await extStatus(staff, r.id, requestId);
    expect(ap.body.status).toBe('applied');
    expect(ap.body.extension.days).toBe(1);
    expect(new Date(ap.body.extension.dueAfter).getTime() - new Date(ap.body.extension.dueBefore).getTime()).toBe(DAY);
    expect(ap.body.extension.by).toBeTruthy();
    expect(new Date(ap.body.rental.dueAt).getTime()).toBe(new Date(ap.body.extension.dueAfter).getTime());
  });

  it('อีกเครื่องต่อไปแล้ว (คนละรหัส) → คำขอของเครื่องนี้ยังเป็น unknown · recent บอกว่าใครต่อ กี่วัน', async () => {
    const r = await newRental();
    const mine = randomUUID();
    expect((await extend(staff2, r.id, randomUUID())).status).toBe(200);
    const st = await extStatus(staff, r.id, mine);
    expect(st.body.status).toBe('unknown');
    expect(st.body.recent).toHaveLength(1);
    expect(st.body.recent[0].days).toBe(1);
    expect(st.body.recent[0].by).toBeTruthy();
    expect(st.body.recent[0].requestId).toBeUndefined();
  });

  it('ปิดรหัสก่อนคำขอไปถึง → voided · คำขอเดิมไปถึงทีหลัง → 409 request_voided · วันคืนไม่เปลี่ยน · status = voided', async () => {
    const r = await newRental();
    const requestId = randomUUID();
    const v = await voidExt(staff, r.id, requestId);
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('voided');
    const late = await extend(staff, r.id, requestId);
    expect(late.status).toBe(409);
    expect(late.body.error).toBe('request_voided');
    expect((await staff.get(`/v1/rentals/${r.id}`)).body.dueAt).toBe(r.dueAt);
    expect((await extStatus(staff, r.id, requestId)).body.status).toBe('voided');
    expect(await count(sql`select count(*)::int as n from audit_log where action = 'rental.extend_request_voided' and entity_id = ${r.id}`)).toBe(1);
  });

  it('ต่อไปแล้วค่อยปิดรหัส → applied · ไม่ปิด', async () => {
    const r = await newRental();
    const requestId = randomUUID();
    expect((await extend(staff, r.id, requestId)).status).toBe(200);
    const v = await voidExt(staff, r.id, requestId);
    expect(v.body.status).toBe('applied');
    expect(await count(sql`select count(*)::int as n from request_voids where request_id = ${requestId}`)).toBe(0);
  });

  it('ปิดรหัสกับต่อเวลามาพร้อมกัน → ผลตรงกันเสมอ', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await newRental();
      const requestId = randomUUID();
      const [e, v] = await Promise.all([extend(staff, r.id, requestId), voidExt(staff2, r.id, requestId)]);
      const due = (await staff.get(`/v1/rentals/${r.id}`)).body.dueAt;
      if (e.status === 200) {
        expect(v.body.status).toBe('applied');
        expect(new Date(due).getTime() - new Date(r.dueAt).getTime()).toBe(DAY);
      } else {
        expect(e.body.error).toBe('request_voided');
        expect(v.body.status).toBe('voided');
        expect(due).toBe(r.dueAt);
      }
    }
  });

  it('รหัสที่ใช้กับอีกสัญญาแล้ว → ปิดรหัส/ตรวจผลกับสัญญานี้ = 409 request_id_reused', async () => {
    const r1 = await newRental();
    const r2 = await newRental();
    const requestId = randomUUID();
    expect((await extend(staff, r1.id, requestId)).status).toBe(200);
    expect((await voidExt(staff, r2.id, requestId)).body.error).toBe('request_id_reused');
    expect((await extStatus(staff, r2.id, requestId)).body.error).toBe('request_id_reused');
  });

  it('Codex ข้อ 4: รหัสเดียวกันกับสองสัญญาพร้อมกัน → 200 หนึ่ง + 409 request_id_reused หนึ่ง (ไม่ใช่ duplicate)', async () => {
    for (let i = 0; i < 4; i++) {
      const r1 = await newRental();
      const r2 = await newRental();
      const requestId = randomUUID();
      const res = await Promise.all([extend(staff, r1.id, requestId), extend(staff2, r2.id, requestId)]);
      expect(res.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(res.find((x) => x.status === 409)!.body.error).toBe('request_id_reused');
    }
  });

  it('Codex รอบ 2 ข้อ 9: รหัสเดียวกันต่างตัวพิมพ์ (UUID ตัวใหญ่/เล็ก) กับสองสัญญาพร้อมกัน → 200 หนึ่ง + 409 request_id_reused', async () => {
    for (let i = 0; i < 4; i++) {
      const r1 = await newRental();
      const r2 = await newRental();
      const requestId = randomUUID();
      const res = await Promise.all([extend(staff, r1.id, requestId), extend(staff2, r2.id, requestId.toUpperCase())]);
      expect(res.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(res.find((x) => x.status === 409)!.body.error).toBe('request_id_reused');
    }
  });

  it('ร้านอื่นตรวจผล/ปิดรหัสสัญญาของร้านนี้ไม่ได้ (404)', async () => {
    const r = await newRental();
    expect((await extStatus(other, r.id, randomUUID())).status).toBe(404);
    expect((await voidExt(other, r.id, randomUUID())).status).toBe(404);
  });
});
