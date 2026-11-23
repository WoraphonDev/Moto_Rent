// B3 · หลักฐานย้อนกลับของเจ้าของ (FIX-DAY-14 · DAY-11a/b)
// ทุกตัวเลขบนตาเจ้าของร้านมีแถวที่รวมกันเท่าตัวเลขนั้น · ข้ามร้านไม่ได้ · พนักงานไม่ได้
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();
let typeId = '';

async function rent(agent: Agent, extra: Record<string, unknown> = {}) {
  const a = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId });
  const c = await agent.post('/v1/customers').set(json).send({ fullName: `Ev ${randomUUID().slice(0, 4)}` });
  const r = await agent.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c.body.id, days: 1, items: [{ assetId: a.body.id }], ...extra });
  if (r.status !== 201) throw new Error(`rent ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; billId: string };
}

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `ev.${s}`);
  other = await signupShop(app, `${s}o`);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 })).body.id;
  // พนักงานเปิดกะ · รับมัดจำเงินสด 2 สัญญา · รับเงินสด 1 บิล · ยกเลิก 1 สัญญา (ก่อนปล่อย)
  await staff.post('/v1/shifts').set(json).send({ openingFloat: 100_000 });
  const d1 = await rent(staff, { depositMethod: 'cash', deposit: 100_000 });
  await releaseRental(staff, d1.id);
  await rent(staff, { depositMethod: 'cash', deposit: 50_000 });
  await staff.post(`/v1/bills/${d1.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 25_000, clientId: randomUUID() }] });
  const cx = await rent(staff);
  expect((await staff.post(`/v1/rentals/${cx.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' })).status).toBe(200);
});
afterAll(async () => {
  await app.close();
});

describe('B3 /v1/owner/now หลักฐาน', () => {
  it('มัดจำเงินสด: แถวรวม = ยอด · จำนวนแถว = จำนวนสัญญา · มีรหัสรถ/ลูกค้า/คนรับ', async () => {
    const now = (await owner.get('/v1/owner/now')).body;
    const h = now.cashDepositsHeld;
    expect(h.count).toBe(2);
    expect(h.rows).toHaveLength(2);
    expect(h.rows.reduce((t: number, r: { amount: number }) => t + r.amount, 0)).toBe(h.total);
    expect(h.rows[0]).toMatchObject({ rentalId: expect.any(String), codes: expect.stringMatching(/^C-/), customer: expect.any(String), by: 'ev.' + s });
  });

  it('เงินที่ควรมี: รายการของกะที่เปิด (GET /v1/shifts/:id) รวมกัน = ตัวเลขบนการ์ด', async () => {
    const now = (await owner.get('/v1/owner/now')).body;
    expect(now.openShifts).toHaveLength(1);
    const shift = (await owner.get(`/v1/shifts/${now.openShifts[0].id}`)).body;
    const sum = (shift.lines as Array<{ amount: number }>).reduce((t, l) => t + l.amount, 0);
    expect(sum).toBe(now.openShifts[0].expectedCash);
    expect(sum).toBe(now.expectedCashNow);
  });

  it('ยกเลิกวันนี้: แถวมีลูกค้า + รหัสรถ', async () => {
    const now = (await owner.get('/v1/owner/now')).body;
    expect(now.cancellationsToday).toHaveLength(1);
    expect(now.cancellationsToday[0]).toMatchObject({ rentalId: expect.any(String), customer: expect.any(String), codes: expect.stringMatching(/^C-/), reason: 'ลูกค้าเปลี่ยนใจ' });
  });

  it('นับรถ: มี id ของรอบนับเพื่อเปิดดูผลรายคัน', async () => {
    const c = await staff.post('/v1/fleet-counts').set(json).send({ kind: 'evening' });
    await staff.post(`/v1/fleet-counts/${c.body.id}/complete`).set(json).send({});
    const now = (await owner.get('/v1/owner/now')).body;
    expect(now.fleet.evening.id).toBe(c.body.id);
  });

  it('ยอดไม่ตรง 7 วัน: กะที่ปิดไม่ตรงอยู่ในรายการ · รวมต่าง = ผลรวมของแถว', async () => {
    const cur = (await staff.get('/v1/shifts/current')).body.shift;
    await staff.post(`/v1/shifts/${cur.id}/close`).set(json).send({ countedCash: cur.expectedCash - 10_000, floatLeft: 100_000, note: 'ทอนผิด' });
    const now = (await owner.get('/v1/owner/now')).body;
    const m = (now.mismatches as Array<{ id: string; difference: number }>).find((x) => x.id === cur.id);
    expect(m?.difference).toBe(-10_000);
  });

  it('DAY-11a กะย้อนหลังตามวันที่ · พนักงานเปิดตาเจ้าของไม่ได้ · ร้านอื่นเปิดกะร้านนี้ไม่ได้', async () => {
    const today = (await owner.get('/v1/owner/now')).body.date as string;
    const list = await owner.get(`/v1/shifts?date=${today}`);
    expect(list.status).toBe(200);
    expect((list.body as unknown[]).length).toBeGreaterThan(0);
    expect((await owner.get('/v1/shifts?date=2020-01-01')).body).toEqual([]);
    expect((await staff.get('/v1/owner/now')).status).toBe(403);
    const id = (list.body as Array<{ id: string }>)[0]!.id;
    expect((await other.get(`/v1/shifts/${id}`)).status).toBe(404);
  });
});

describe('FIX-DAY-16 ตัวกรองประวัติ', () => {
  it('action=shift = ทุกเหตุการณ์ของกะ · rental.customer_mode_* = ขึ้นต้นด้วย · rental.released = ตรงตัว', async () => {
    const shifts = await owner.get('/v1/audit?action=shift');
    expect(shifts.status).toBe(200);
    expect((shifts.body.items as Array<{ action: string }>).length).toBeGreaterThan(0);
    expect((shifts.body.items as Array<{ action: string }>).every((i) => i.action.startsWith('shift.'))).toBe(true);
    const rel = await owner.get('/v1/audit?action=rental.released');
    expect((rel.body.items as Array<{ action: string }>).every((i) => i.action === 'rental.released')).toBe(true);
    expect((rel.body.items as unknown[]).length).toBeGreaterThan(0);
    // พนักงานยื่นเครื่องให้ลูกค้าเซ็น (session พนักงานถูกล็อกเข้าโหมดลูกค้า · เทสต์สุดท้ายของไฟล์)
    const r = await rent(staff);
    expect((await staff.post(`/v1/rentals/${r.id}/customer-mode`).set(json).send({})).status).toBeLessThan(300);
    const cm = await owner.get('/v1/audit?action=rental.customer_mode_*');
    expect(cm.status).toBe(200);
    expect((cm.body.items as unknown[]).length).toBeGreaterThan(0);
    expect((cm.body.items as Array<{ action: string }>).every((i) => i.action.startsWith('rental.customer_mode_'))).toBe(true);
    expect((await owner.get('/v1/audit?action=rental.*x')).status).toBe(400);
  });
});
