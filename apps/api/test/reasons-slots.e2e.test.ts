// ADR 0004 ขั้น 4 · เหตุผลแบบรายการ 8 ชนิด + ช่องลิ้นชักพาสปอร์ต
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, nobody, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

const s = suffix();
let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
let variant = '';
let foreign = '';
type Reason = { id: string; kind: string; label: string; hidden: boolean; uses30d: number | null };
const byLabel = async (agent: Agent, kind: string, label: string) => ((await agent.get('/v1/reasons')).body as Reason[]).find((r) => r.kind === kind && r.label === label)!;
const rent = (agent: Agent, extra: Record<string, unknown> = {}) =>
  agent.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: foreign, days: 1, items: [{ variantId: variant, quantity: 1 }], ...extra });

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, `rs${s}`);
  other = await signupShop(app, `ro${s}`);
  staff = await addStaff(app, owner, `rs.st.${s}`);
  const g = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 5_000 })).body.id;
  variant = (await owner.post(`/v1/asset-types/${g}/variants`).set(json).send({ label: 'M', quantity: 50 })).body.id;
  foreign = (await staff.post('/v1/customers').set(json).send({ fullName: `Lena ${s}`, kind: 'foreign' })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('รายการเหตุผล', () => {
  it('ทุกร้านได้ชุดตั้งต้น 8 ชนิด · พนักงานเห็นรายการแต่ไม่เห็นจำนวนครั้ง', async () => {
    const rows = (await staff.get('/v1/reasons')).body as Reason[];
    expect(new Set(rows.map((r) => r.kind)).size).toBe(8);
    expect(rows.find((r) => r.label === 'ลูกค้าเปลี่ยนใจ')).toMatchObject({ kind: 'rental_cancel', uses30d: null });
  });
  it('ยกเลิกสัญญาด้วยเหตุผลจากรายการ (+ รายละเอียด) · ประวัติเก็บข้อความ + reasonId · เจ้าของเห็นนับเพิ่ม', async () => {
    const changed = await byLabel(owner, 'rental_cancel', 'ลูกค้าเปลี่ยนใจ');
    expect(changed.uses30d).toBe(0);
    const id = (await rent(staff)).body.id;
    const r = await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reasonId: changed.id, reason: 'โทรมาแจ้ง' });
    expect(r.status).toBe(200);
    const log = (await owner.get(`/v1/audit?entityType=rental&entityId=${id}`)).body.items as Array<{ action: string; reason: string | null; after: { reasonId?: string } | null }>;
    expect(log.find((x) => x.action === 'rental.cancelled')).toMatchObject({ reason: 'ลูกค้าเปลี่ยนใจ · โทรมาแจ้ง', after: expect.objectContaining({ reasonId: changed.id }) });
    expect((await byLabel(owner, 'rental_cancel', 'ลูกค้าเปลี่ยนใจ')).uses30d).toBe(1);
  });
  it('พิมพ์เองยังได้ ("อื่น ๆ") · ว่าง = reason_required · เหตุผลผิดชนิด/ร้านอื่น = reason_not_found', async () => {
    const id = (await rent(staff)).body.id;
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({})).body).toMatchObject({ error: 'reason_required' });
    const wrongKind = await byLabel(owner, 'discount', 'ลูกค้าประจำ');
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reasonId: wrongKind.id })).body).toMatchObject({ error: 'reason_not_found' });
    const theirs = await byLabel(other, 'rental_cancel', 'ลูกค้าเปลี่ยนใจ');
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reasonId: theirs.id })).body).toMatchObject({ error: 'reason_not_found' });
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reason: 'ลูกค้าย้ายเกาะ' })).status).toBe(200);
  });
  it('เจ้าของเพิ่ม/ซ่อน · พนักงานแก้ไม่ได้ · ชื่อซ้ำในชนิดเดียวกัน = 409 · เหตุผลที่ซ่อนใช้ไม่ได้', async () => {
    expect((await staff.post('/v1/reasons').set(json).send({ kind: 'refund', label: 'X' })).status).toBe(403);
    const add = await owner.post('/v1/reasons').set(json).send({ kind: 'rental_cancel', label: `ฝนตก ${s}` });
    expect(add.status).toBe(201);
    expect((await owner.post('/v1/reasons').set(json).send({ kind: 'rental_cancel', label: ` ฝนตก ${s.toUpperCase()} ` })).status).toBe(409);
    expect((await owner.patch(`/v1/reasons/${add.body.id}`).set(json).send({ hidden: true })).body).toMatchObject({ hidden: true });
    const id = (await rent(staff)).body.id;
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reasonId: add.body.id })).body).toMatchObject({ error: 'reason_not_found' });
  });
  it('ร้านอื่นแก้เหตุผลของร้านนี้ไม่ได้', async () => {
    const mine = await byLabel(owner, 'refund', 'คิดเงินเกิน');
    expect((await other.patch(`/v1/reasons/${mine.id}`).set(json).send({ hidden: true })).status).toBe(404);
  });
});

describe('ทุกจุดที่ใส่เหตุผล: เลือกจากรายการ → ประวัติเก็บ reasonId · เจ้าของเห็นนับเพิ่ม', () => {
  const audited = async (entityType: string, entityId: string, action: string) =>
    ((await owner.get(`/v1/audit?entityType=${entityType}&entityId=${entityId}`)).body.items as Array<{ action: string; reason: string | null; after: { reasonId?: string } | null }>).find(
      (x) => x.action === action,
    );
  const uses = async (kind: string, label: string) => (await byLabel(owner, kind, label)).uses30d;

  it('ส่วนลด · ยกเลิกบิล', async () => {
    const r = (await rent(staff)).body;
    const disc = await byLabel(owner, 'discount', 'ลูกค้าประจำ');
    expect((await staff.post(`/v1/bills/${r.billId}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: 1_000, reasonId: disc.id })).status).toBe(201);
    expect((await audited('bill', r.billId, 'bill.discount'))?.after?.reasonId).toBe(disc.id);
    expect(await uses('discount', 'ลูกค้าประจำ')).toBe(1);
    // ส่วนลดไม่มีเหตุผล = ไม่ได้ (เหมือนเดิม)
    expect((await staff.post(`/v1/bills/${r.billId}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: 1_000 })).body).toMatchObject({ error: 'reason_required' });
    const v = await byLabel(owner, 'bill_void', 'ออกบิลผิด/ซ้ำ');
    expect((await owner.post(`/v1/bills/${r.billId}/void`).set(json).send({ reasonId: v.id })).status).toBe(200);
    expect(await audited('bill', r.billId, 'bill.voided')).toMatchObject({ reason: 'ออกบิลผิด/ซ้ำ', after: expect.objectContaining({ reasonId: v.id }) });
  });
  it('คืนเงิน (จ่ายแล้วยกเลิกก่อนปล่อย)', async () => {
    const r = (await rent(staff)).body;
    await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 5_000, clientId: randomUUID() }] });
    // บิลเดิมจ่ายปิดแล้ว · ยกเลิกทีหลัง → ยอดคืนอยู่บิลเปิดของลูกค้า
    const refundBill = (await staff.post(`/v1/rentals/${r.id}/cancel`).set(json).send({ reason: 'ทดสอบคืนเงิน' })).body.billId as string;
    const ref = await byLabel(owner, 'refund', 'ลูกค้ายกเลิก');
    const res = await owner.post(`/v1/bills/${refundBill}/refunds`).set(json).send({ method: 'cash', amount: 5_000, reasonId: ref.id, reason: 'คืนครบ', clientId: randomUUID() });
    expect(res.body).toMatchObject({ id: refundBill });
    expect(await audited('bill', refundBill, 'bill.refund')).toMatchObject({ reason: 'ลูกค้ายกเลิก · คืนครบ', after: expect.objectContaining({ reasonId: ref.id }) });
    expect(await uses('refund', 'ลูกค้ายกเลิก')).toBe(1);
  });
  it('แก้ค่าคืนช้า', async () => {
    const id = randomUUID();
    const start = new Date(Date.now() - 86_400_000 - 3 * 3600_000).toISOString();
    expect((await owner.post('/v1/rentals').set(json).send({ id, customerId: foreign, days: 1, startAt: start, items: [{ variantId: variant, quantity: 1 }] })).status).toBe(201);
    await releaseRental(owner, id, start);
    const late = await byLabel(owner, 'late_fee', 'ร้านอนุโลม');
    const res = await owner.post(`/v1/rentals/${id}/return`).set(json).send({ lateFeeOverride: { amount: 0, reasonId: late.id } });
    expect(res.status).toBe(200);
    expect((await audited('rental', id, 'rental.returned'))?.after?.reasonId).toBe(late.id);
    expect(await uses('late_fee', 'ร้านอนุโลม')).toBe(1);
  });
  it('ปรับสต็อก', async () => {
    const st = await byLabel(owner, 'stock_adjust', 'ซื้อเพิ่ม');
    expect((await owner.post(`/v1/asset-variants/${variant}/adjust`).set(json).send({ delta: 2, reasonId: st.id })).status).toBe(201);
    expect((await audited('asset_variant', variant, 'stock.adjusted'))?.after?.reasonId).toBe(st.id);
  });
  it('ยอดกะไม่ตรง · เปิดกะใหม่ · ยอดตรงไม่ต้องมีเหตุผล', async () => {
    const sh = (await staff.post('/v1/shifts').set(json).send({ openingFloat: 50_000 })).body;
    const cur = (await staff.get('/v1/shifts/current')).body.shift;
    const mm = await byLabel(owner, 'shift_mismatch', 'นับเงินผิด');
    expect((await staff.post(`/v1/shifts/${cur.id}/close`).set(json).send({ countedCash: cur.expectedCash - 1_000, floatLeft: 0 })).body).toMatchObject({ error: 'reason_required' });
    expect((await staff.post(`/v1/shifts/${cur.id}/close`).set(json).send({ countedCash: cur.expectedCash - 1_000, floatLeft: 0, reasonId: mm.id, note: 'ข' })).status).toBe(200);
    expect(await audited('cash_shift', cur.id, 'shift.closed')).toMatchObject({ reason: 'นับเงินผิด · ข', after: expect.objectContaining({ reasonId: mm.id }) });
    const ro = await byLabel(owner, 'shift_reopen', 'นับเงินผิด');
    expect((await owner.post(`/v1/shifts/${cur.id}/reopen`).set(json).send({ reasonId: ro.id })).status).toBe(200);
    expect((await audited('cash_shift', cur.id, 'shift.reopened'))?.after?.reasonId).toBe(ro.id);
    const again = (await staff.get('/v1/shifts/current')).body.shift;
    expect((await staff.post(`/v1/shifts/${again.id}/close`).set(json).send({ countedCash: again.expectedCash, floatLeft: 0 })).status).toBe(200);
    expect(sh).toBeTruthy();
  });
  it('เหตุผล + รายละเอียดยาวเกิน = reason_too_long (ไม่ตัดทิ้งเงียบ)', async () => {
    const id = (await rent(staff)).body.id;
    const c = await byLabel(owner, 'rental_cancel', 'ลูกค้าเปลี่ยนใจ');
    expect((await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reasonId: c.id, reason: 'ก'.repeat(299) })).body).toMatchObject({ error: 'reason_too_long' });
  });
});

describe('ช่องลิ้นชักพาสปอร์ต', () => {
  const passport = (slot: string) => ({ depositMethod: 'passport', passport: { no: `P${s.toUpperCase()}1`, name: 'LENA', drawerSlot: slot } });
  it('ร้านที่ยังไม่ตั้งช่อง = พิมพ์ช่องได้เหมือนเดิม', async () => {
    const r = await rent(staff, passport('x-9'));
    expect(r.status).toBe(201);
    await staff.post(`/v1/rentals/${r.body.id}/cancel`).set(json).send({ reason: 'ทดสอบช่องพิมพ์' });
  });
  it('เจ้าของเพิ่ม A1–A5 ทีเดียว · พนักงานเพิ่มไม่ได้ · ซ้ำ = ข้าม', async () => {
    expect((await staff.post('/v1/drawer-slots').set(json).send({ prefix: 'A', from: 1, to: 5 })).status).toBe(403);
    expect((await owner.post('/v1/drawer-slots').set(json).send({ prefix: 'a', from: 1, to: 5 })).body).toEqual({ added: ['A1', 'A2', 'A3', 'A4', 'A5'], skipped: 0 });
    expect((await owner.post('/v1/drawer-slots').set(json).send({ label: 'a1' })).body).toEqual({ added: [], skipped: 1 });
  });
  it('ตั้งช่องแล้ว: ช่องที่ไม่มี = 400 · ช่องที่มี = ได้ · ช่องนั้นขึ้นว่ามีพาสปอร์ต (ชื่อลูกค้า) · ปิดช่องนั้นไม่ได้', async () => {
    expect((await rent(staff, passport('Z9'))).body).toMatchObject({ error: 'drawer_slot_unknown' });
    const okRent = await rent(staff, passport('a2'));
    expect(okRent.body).toMatchObject({ depositMethod: 'passport' });
    const d = (await staff.get('/v1/drawer-slots')).body as { slots: Array<{ id: string; label: string }>; held: Array<{ slot: string; customerName: string }> };
    expect(d.held).toEqual(expect.arrayContaining([expect.objectContaining({ slot: 'A2', customerName: `Lena ${s}` })]));
    const a2 = d.slots.find((x) => x.label === 'A2')!;
    expect((await owner.patch(`/v1/drawer-slots/${a2.id}`).set(json).send({ active: false })).body).toMatchObject({ error: 'slot_in_use' });
    expect((await rent(staff, passport('A2'))).body).toMatchObject({ error: 'drawer_slot_taken' });
  });
  it('ช่องที่ปิดแล้วเลือกไม่ได้ · ร้านอื่นไม่เห็นช่องของร้านนี้', async () => {
    const a5 = ((await owner.get('/v1/drawer-slots')).body.slots as Array<{ id: string; label: string }>).find((x) => x.label === 'A5')!;
    expect((await owner.patch(`/v1/drawer-slots/${a5.id}`).set(json).send({ active: false })).body).toMatchObject({ active: false });
    expect((await rent(staff, passport('A5'))).body).toMatchObject({ error: 'drawer_slot_unknown' });
    expect((await other.get('/v1/drawer-slots')).body.slots).toEqual([]);
  });
  it('ปิดทุกช่อง = กลับไปพิมพ์ช่องได้เหมือนร้านที่ยังไม่ตั้ง (ไม่ล็อกการยึดพาสปอร์ต)', async () => {
    const { slots } = (await other.get('/v1/drawer-slots')).body as { slots: unknown[] };
    expect(slots).toEqual([]);
    const all = ((await owner.get('/v1/drawer-slots')).body.slots as Array<{ id: string; label: string; active: boolean }>).filter((x) => x.active && x.label !== 'A2');
    for (const x of all) await owner.patch(`/v1/drawer-slots/${x.id}`).set(json).send({ active: false });
    // A2 มีพาสปอร์ตอยู่ ปิดไม่ได้ · คืนพาสปอร์ตก่อนแล้วปิด
    const held = ((await owner.get('/v1/drawer-slots')).body.held as Array<{ slot: string; rentalId: string }>).find((h) => h.slot === 'A2')!;
    await owner.post(`/v1/rentals/${held.rentalId}/cancel`).set(json).send({ reason: 'ทดสอบปิดทุกช่อง' });
    const a2 = ((await owner.get('/v1/drawer-slots')).body.slots as Array<{ id: string; label: string }>).find((x) => x.label === 'A2')!;
    expect((await owner.patch(`/v1/drawer-slots/${a2.id}`).set(json).send({ active: false })).status).toBe(200);
    expect((await rent(staff, passport('Q-1'))).status).toBe(201);
    expect(nobody).toBeTruthy();
  });
});
