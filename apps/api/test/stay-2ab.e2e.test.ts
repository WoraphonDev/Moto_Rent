// หน้าตาใหม่ ช่วง 2a/2b: ที่พักคู่ค้า · ที่พักติดสัญญา · เหตุผลจ่ายภายหลัง · ลูกค้าไทย/ต่างชาติ (API กับฐานข้อมูลจริง)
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

const newCustomer = async (body: Record<string, unknown> = {}) =>
  (await staff.post('/v1/customers').set(json).send({ fullName: `S ${randomUUID().slice(0, 6)}`, ...body })).body.id as string;

const rent = async (extra: Record<string, unknown>, customerId?: string) => {
  const c = customerId ?? (await newCustomer());
  return staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: gearM, quantity: 1 }], ...extra });
};
const riskyIds = async () => ((await owner.get('/v1/owner/now')).body.riskyTerms as Array<{ rentalId: string }>).map((x) => x.rentalId);
const addStay = async (name: string, payLater: boolean, noDeposit: boolean) => {
  const r = await owner.post('/v1/accommodations').set(json).send({ name, payLater, noDeposit });
  expect(r.status).toBe(201);
  return r.body.id as string;
};

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `st.${s}`);
  other = await signupShop(app, `o${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 50 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('ที่พักคู่ค้า: เจ้าของตั้ง · พนักงานเลือก', () => {
  it('พนักงานเพิ่ม/แก้ไม่ได้ แต่ดูรายการได้ · ร้านอื่นไม่เห็น', async () => {
    const id = await addStay('Sairee Cottage', true, true);
    expect((await staff.post('/v1/accommodations').set(json).send({ name: 'X' })).status).toBe(403);
    expect((await staff.patch(`/v1/accommodations/${id}`).set(json).send({ payLater: false })).status).toBe(403);
    expect(((await staff.get('/v1/accommodations')).body as Array<{ id: string }>).some((x) => x.id === id)).toBe(true);
    expect(((await other.get('/v1/accommodations')).body as Array<{ id: string }>).some((x) => x.id === id)).toBe(false);
    expect((await other.patch(`/v1/accommodations/${id}`).set(json).send({ payLater: false })).status).toBe(404);
  });

  it('ชื่อซ้ำ = 409 · เปลี่ยนสิทธิ์คู่ค้าเข้าประวัติแบบเสี่ยง', async () => {
    const id = await addStay('Mango Bay', false, false);
    expect((await owner.post('/v1/accommodations').set(json).send({ name: 'mango bay' })).body).toEqual({ error: 'accommodation_name_taken' });
    await owner.patch(`/v1/accommodations/${id}`).set(json).send({ payLater: true });
    const audits = await owner.get('/v1/audit?risky=1');
    expect(JSON.stringify(audits.body)).toContain('accommodation.updated');
  });
});

describe('เงื่อนไขเช่าและรายการเสี่ยงจากที่พักที่ติดสัญญา', () => {
  it('คู่ค้าทั้งสองข้อ + จ่ายภายหลัง + ไม่มัดจำ = ไม่เสี่ยง · ชื่อ/สิทธิ์ติดสัญญาแม้เจ้าของแก้ทีหลัง', async () => {
    const stay = await addStay('Partner Both', true, true);
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '112', checkoutDate: '2026-12-01' } });
    expect(r.status).toBe(201);
    expect(await riskyIds()).not.toContain(r.body.id);
    await owner.patch(`/v1/accommodations/${stay}`).set(json).send({ name: 'Partner Renamed', payLater: false });
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d).toMatchObject({ stayName: 'Partner Both', stayRoom: '112', stayCheckoutDate: '2026-12-01', stayPayLater: true, stayNoDeposit: true });
    expect(d.customer).toMatchObject({ hotelRoom: '112', checkoutDate: '2026-12-01' });
  });

  it('คู่ค้าที่จ่ายภายหลังได้แต่ต้องมัดจำ ถ้าไม่เก็บมัดจำ = เสี่ยง', async () => {
    const stay = await addStay('Pay Later Only', true, false);
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay } });
    expect(await riskyIds()).toContain(r.body.id);
  });

  it('พิมพ์ชื่อที่พักเอง = ไม่ใช่คู่ค้า (มีเลขห้องก็ไม่นับ) · ห้องเก่าของลูกค้าไม่ปนมา', async () => {
    const c = await newCustomer({ hotelRoom: '999', checkoutDate: '2026-01-01' });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { name: 'Hostel พิมพ์เอง', room: '7' } }, c);
    expect(await riskyIds()).toContain(r.body.id);
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d).toMatchObject({ stayName: 'Hostel พิมพ์เอง', stayAccommodationId: null, stayPayLater: null });
    expect(d.customer).toMatchObject({ hotelRoom: '7', checkoutDate: null });
  });

  it('เครื่องรุ่นเก่า (ไม่ส่งที่พัก) + ลูกค้ามีเลขห้อง = คู่ค้าจากข้อมูลเดิม ผลเท่าเดิม', async () => {
    const c = await newCustomer({ hotelRoom: '305', checkoutDate: '2026-12-02' });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, c);
    expect(await riskyIds()).not.toContain(r.body.id);
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d).toMatchObject({ stayName: 'ที่พักคู่ค้า', stayRoom: '305', stayPayLater: true, stayNoDeposit: true });
  });

  it('ที่พักที่ปิดแล้ว / ของร้านอื่น เลือกไม่ได้', async () => {
    const stay = await addStay('Closed Inn', true, true);
    await owner.patch(`/v1/accommodations/${stay}`).set(json).send({ active: false });
    expect((await rent({ stay: { accommodationId: stay } })).body).toEqual({ error: 'accommodation_inactive' });
    const foreign = (await other.post('/v1/accommodations').set(json).send({ name: 'Other Shop Hotel', payLater: true, noDeposit: true })).body.id;
    expect((await rent({ stay: { accommodationId: foreign } })).body).toEqual({ error: 'accommodation_not_found' });
  });

  it('เช็คเอาท์วันนี้ + ค้างจ่าย มาจากที่พักของสัญญา', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const stay = await addStay('Checkout Today Resort', true, true);
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '21', checkoutDate: today } });
    const unpaid = (await staff.get('/v1/today')).body.unpaidCheckouts as Array<{ billId: string; hotelRoom: string | null }>;
    expect(unpaid.find((u) => u.billId === r.body.billId)).toMatchObject({ hotelRoom: '21' });
  });
});

describe('Codex 2a/2b รอบ 1', () => {
  it('ส่งที่พักมาแบบว่าง = ไม่ระบุที่พัก · ห้อง/เช็คเอาท์เก่าของลูกค้าไม่ปนมา และไม่ขึ้นเช็คเอาท์วันนี้', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const c = await newCustomer({ hotelRoom: '305', checkoutDate: today });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: {} }, c);
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d.customer).toMatchObject({ hotelRoom: null, checkoutDate: null });
    expect(d.stayRecorded).toBe(true);
    const unpaid = (await staff.get('/v1/today')).body.unpaidCheckouts as Array<{ billId: string }>;
    expect(unpaid.some((u) => u.billId === r.body.billId)).toBe(false);
  });

  it('บิลเดียวมีสัญญาที่คืนแล้ว (เช็คเอาท์สัปดาห์หน้า) + สัญญาที่เปิด (เช็คเอาท์วันนี้) → ใช้ของสัญญาที่เปิด', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const next = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    const c = await newCustomer();
    const stay = await addStay(`Two Rentals ${s}`, true, true);
    const r1 = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '1', checkoutDate: next } }, c);
    expect((await staff.post(`/v1/rentals/${r1.body.id}/release`).set(json).send({})).status).toBeLessThan(300);
    const ret = await staff.post(`/v1/rentals/${r1.body.id}/return`).set(json).send({});
    expect(ret.status).toBeLessThan(300);
    const r2 = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '2', checkoutDate: today } }, c);
    expect(r2.body.billId).toBe(r1.body.billId);
    const unpaid = (await staff.get('/v1/today')).body.unpaidCheckouts as Array<{ billId: string; hotelRoom: string | null }>;
    expect(unpaid.find((u) => u.billId === r2.body.billId)).toMatchObject({ hotelRoom: '2' });
  });
});

describe('Codex 2a/2b รอบ 2', () => {
  it('บิลเดียวมีสัญญาเปิด 2 ใบ (เช็คเอาท์วันนี้ + สัปดาห์หน้า/ไม่ระบุ) → ขึ้นเช็คเอาท์วันนี้', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const next = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    const c = await newCustomer();
    const stay = await addStay(`Two Open ${s}`, true, true);
    const r1 = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '1', checkoutDate: today } }, c);
    const r2 = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '2', checkoutDate: next } }, c);
    await rent({ paymentMode: 'at_checkout', depositMethod: 'none', stay: { accommodationId: stay, room: '3' } }, c);
    expect(r2.body.billId).toBe(r1.body.billId);
    const unpaid = (await staff.get('/v1/today')).body.unpaidCheckouts as Array<{ billId: string }>;
    expect(unpaid.some((u) => u.billId === r1.body.billId)).toBe(true);
    const bill = (await staff.get(`/v1/bills/${r1.body.billId}`)).body;
    expect(bill.customer.checkoutDate).toBe(today);
  });

  it('เลขเอกสาร (ADR 0004): ยังไม่ระบุกลุ่ม = รับพาสปอร์ต A–Z 0–9 หรือเลขบัตร 13 หลักที่ผ่านสูตร · อักขระอื่น = ผิด', async () => {
    const bad = await staff.post('/v1/customers').set(json).send({ fullName: 'X', docNo: 'abſ1' });
    expect(bad.status).toBe(400);
    expect((await staff.post('/v1/customers').set(json).send({ fullName: 'X', docNo: 'AB-12/34' })).body).toMatchObject({ error: 'doc_no_format' });
    expect((await staff.post('/v1/customers').set(json).send({ fullName: 'Y', docNo: 'ab-1234' })).body.docNoMasked).toBe('••••1234');
    expect((await staff.post('/v1/customers').set(json).send({ fullName: 'Z', docNo: '1101700230709' })).body).toMatchObject({ error: 'thai_id_invalid' });
  });

  it('ลูกค้าไทย: เลขบัตรต้อง 13 หลักผ่านสูตร · เบอร์ 10 หลักขึ้นต้น 0 · จังหวัดจากรายการ · ต่างชาติ: เบอร์ต้องมี + · สัญชาติเป็นรหัสประเทศ', async () => {
    const t = (b: Record<string, unknown>) => staff.post('/v1/customers').set(json).send({ fullName: 'ทดสอบ', kind: 'thai', ...b });
    expect((await t({ docNo: 'AB1234567' })).body).toMatchObject({ error: 'doc_no_format' });
    expect((await t({ docNo: '1-1017-00230-70-9' })).body).toMatchObject({ error: 'thai_id_invalid' });
    expect((await t({ phone: '812345678' })).body).toMatchObject({ error: 'phone_format' });
    expect((await t({ province: 'สุราษ' })).status).toBe(400);
    const ok = (await t({ docNo: '1-1017-00230-70-8', phone: '081 234 5678', province: 'สุราษฎร์ธานี' })).body;
    expect(ok).toMatchObject({ docNoMasked: '••••0708', phone: '0812345678', province: 'สุราษฎร์ธานี' });
    const f = (b: Record<string, unknown>) => staff.post('/v1/customers').set(json).send({ fullName: 'Test', kind: 'foreign', ...b });
    expect((await f({ phone: '4915123456' })).body).toMatchObject({ error: 'phone_format' });
    expect((await f({ nationality: 'Germany' })).status).toBe(400);
    expect((await f({ nationality: 'de', phone: '+49 151 2345678', docNo: 'c01x-9876' })).body).toMatchObject({ nationality: 'DE', phone: '+491512345678', docNoMasked: '••••9876' });
    // แก้ไข: ตรวจตามกลุ่มที่ยืนยันไว้แล้ว (ลูกค้าไทยใส่พาสปอร์ตไม่ได้)
    expect((await staff.patch(`/v1/customers/${ok.id}`).set(json).send({ docNo: 'AB12345' })).body).toMatchObject({ error: 'doc_no_format' });
    // แก้ไข: จังหวัดนอกรายการไม่ได้ · เบอร์ที่ส่งกลับมาเหมือนเดิมไม่ถูกตรวจซ้ำ · สร้างด้วยเบอร์ว่างไม่ได้
    expect((await staff.patch(`/v1/customers/${ok.id}`).set(json).send({ province: 'สุราษ' })).status).toBe(400);
    expect((await staff.post('/v1/customers').set(json).send({ fullName: 'ว่าง', phone: '' })).status).toBe(400);
  });

  it('เครื่องรุ่นเก่า: เจ้าของปิดที่พักคู่ค้าของระบบจากรายการเลือก → ยังไม่เสี่ยงเหมือนเดิม', async () => {
    const c = await newCustomer({ hotelRoom: '410' });
    const first = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, c);
    const legacyId = (await staff.get(`/v1/rentals/${first.body.id}`)).body.stayAccommodationId as string;
    await owner.patch(`/v1/accommodations/${legacyId}`).set(json).send({ active: false });
    const c2 = await newCustomer({ hotelRoom: '411' });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, c2);
    expect(r.status).toBe(201);
    expect(await riskyIds()).not.toContain(r.body.id);
    await owner.patch(`/v1/accommodations/${legacyId}`).set(json).send({ active: true });
  });

  it('เครื่องรุ่นเก่า: ลูกค้ามีวันเช็คเอาท์แต่ไม่มีห้อง → วันเช็คเอาท์ติดสัญญา (ยังขึ้นเตือนค้างจ่าย) · ไม่ใช่คู่ค้า (Codex รอบ 4)', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const c = await newCustomer({ checkoutDate: today });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, c);
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d).toMatchObject({ stayCheckoutDate: today, stayAccommodationId: null, stayPayLater: null });
    const unpaid = (await staff.get('/v1/today')).body.unpaidCheckouts as Array<{ billId: string }>;
    expect(unpaid.some((u) => u.billId === r.body.billId)).toBe(true);
    expect(await riskyIds()).toContain(r.body.id);
  });

  it('เจ้าของเปลี่ยนชื่อ + ปิดสิทธิ์ที่พักข้อมูลเดิม → เครื่องรุ่นเก่าใช้ที่พักเดิมตามที่เจ้าของตั้ง (ไม่สร้างใหม่ที่มีสิทธิ์เต็ม)', async () => {
    const c = await newCustomer({ hotelRoom: '420' });
    const first = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, c);
    const legacyId = (await staff.get(`/v1/rentals/${first.body.id}`)).body.stayAccommodationId as string;
    await owner.patch(`/v1/accommodations/${legacyId}`).set(json).send({ name: `พันธมิตรเดิม ${s}`, noDeposit: false });
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none' }, await newCustomer({ hotelRoom: '421' }));
    const d = (await staff.get(`/v1/rentals/${r.body.id}`)).body;
    expect(d).toMatchObject({ stayAccommodationId: legacyId, stayName: `พันธมิตรเดิม ${s}`, stayNoDeposit: false });
    expect(await riskyIds()).toContain(r.body.id);
    await owner.patch(`/v1/accommodations/${legacyId}`).set(json).send({ noDeposit: true });
  });

  it('เปลี่ยนค่าตั้งต้นของคู่ค้า → เหตุผลข้อเดิมที่ถูกเอาออกเข้าประวัติด้วย', async () => {
    // ใช้ร้านที่สอง ไม่ให้รายการเหตุผลของร้านแรกเปลี่ยน (เทสต์อื่นเช็ครายการตั้งต้น)
    const before = ((await other.get('/v1/pay-later-reasons')).body as Array<{ id: string; partnerDefault: boolean }>).find((x) => x.partnerDefault)!;
    const fresh = (await other.post('/v1/pay-later-reasons').set(json).send({ label: `ค่าตั้งต้นใหม่ ${s}` })).body.id;
    await other.patch(`/v1/pay-later-reasons/${fresh}`).set(json).send({ partnerDefault: true });
    const log = (await other.get('/v1/audit?action=pay_later_reason.updated')).body;
    const rows = log.items as Array<{ entityId: string; before: { partnerDefault?: boolean } | null; after: { partnerDefault?: boolean } | null }>;
    expect(rows.some((r) => r.entityId === before.id && r.before?.partnerDefault === true && r.after?.partnerDefault === false)).toBe(true);
  });
});

describe('เหตุผลจ่ายภายหลัง', () => {
  it('ร้านใหม่มีเหตุผลตั้งต้น · เลือกจากรายการแล้วติดสัญญา', async () => {
    const reasons = (await staff.get('/v1/pay-later-reasons')).body as Array<{ id: string; label: string; partnerDefault: boolean }>;
    expect(reasons.map((x) => x.label)).toEqual(['แขกที่พักคู่ค้า · จ่ายตอนเช็คเอาท์', 'ลูกค้าประจำ', 'รอโอนจากต่างประเทศ', 'ลืมกระเป๋าเงิน']);
    const regular = reasons.find((x) => x.label === 'ลูกค้าประจำ')!;
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', payLaterReasonId: regular.id });
    expect((await staff.get(`/v1/rentals/${r.body.id}`)).body.payLaterReasonLabel).toBe('ลูกค้าประจำ');
  });

  it('"อื่นๆ" กรอกเอง · จ่ายเลยใส่เหตุผลไม่ได้ · ใส่สองแบบพร้อมกันไม่ได้ · เหตุผลที่ซ่อนแล้วใช้ไม่ได้', async () => {
    const r = await rent({ paymentMode: 'at_checkout', depositMethod: 'none', payLaterReasonText: 'รอญาติโอนให้' });
    expect((await staff.get(`/v1/rentals/${r.body.id}`)).body.payLaterReasonLabel).toBe('รอญาติโอนให้');
    expect((await rent({ paymentMode: 'pay_now', payLaterReasonText: 'x' })).body).toEqual({ error: 'pay_later_reason_unexpected' });
    const [first] = (await staff.get('/v1/pay-later-reasons')).body as Array<{ id: string }>;
    expect((await rent({ paymentMode: 'at_checkout', payLaterReasonId: first!.id, payLaterReasonText: 'x' })).body).toEqual({ error: 'pay_later_reason_ambiguous' });
    const hidden = (await owner.post('/v1/pay-later-reasons').set(json).send({ label: 'เลิกใช้แล้ว' })).body.id;
    await owner.patch(`/v1/pay-later-reasons/${hidden}`).set(json).send({ hidden: true });
    expect((await rent({ paymentMode: 'at_checkout', payLaterReasonId: hidden })).body).toEqual({ error: 'pay_later_reason_hidden' });
  });

  it('พนักงานแก้รายการไม่ได้ · ค่าตั้งต้นของคู่ค้ามีได้ข้อเดียว · ร้านอื่นอ้างไม่ได้', async () => {
    expect((await staff.post('/v1/pay-later-reasons').set(json).send({ label: 'พนักงาน' })).status).toBe(403);
    const nd = (await owner.post('/v1/pay-later-reasons').set(json).send({ label: 'คู่ค้าใหม่', partnerDefault: true })).body.id;
    const list = (await owner.get('/v1/pay-later-reasons')).body as Array<{ id: string; partnerDefault: boolean }>;
    expect(list.filter((x) => x.partnerDefault).map((x) => x.id)).toEqual([nd]);
    const theirs = ((await other.get('/v1/pay-later-reasons')).body as Array<{ id: string }>)[0]!.id;
    expect((await rent({ paymentMode: 'at_checkout', payLaterReasonId: theirs })).body).toEqual({ error: 'pay_later_reason_not_found' });
  });
});

describe('ลูกค้าไทย/ต่างชาติ', () => {
  it('ลูกค้าเดิม/ไม่ระบุ = ต่างชาติ "ยังไม่ระบุ" · ระบุแล้วยืนยัน · เลขเอกสารตอบแค่ 4 ตัวท้าย', async () => {
    const id = await newCustomer();
    expect((await staff.get(`/v1/customers/${id}`)).body).toMatchObject({ kind: 'foreign', kindConfirmed: false, docNoMasked: null });
    const thai = await staff.post('/v1/customers').set(json).send({ fullName: 'สมชาย ใจดี', kind: 'thai', docNo: '1-1017-00230-70-8', phone: '081-234-5678', lineId: 'somchai', province: 'สุราษฎร์ธานี' });
    expect(thai.body).toMatchObject({ kind: 'thai', kindConfirmed: true, docNoMasked: '••••0708', lineId: 'somchai' });
    expect(JSON.stringify(thai.body)).not.toContain('1101700230708');
    expect(JSON.stringify((await staff.get(`/v1/customers/${thai.body.id}`)).body)).not.toContain('1101700230708');
  });

  it('หาลูกค้าซ้ำจากเลขเอกสาร/เบอร์ (คนละรูปแบบก็เจอ) · ร้านอื่นไม่เจอ', async () => {
    const id = (await staff.post('/v1/customers').set(json).send({ fullName: 'Lukas Becker', kind: 'foreign', docNo: 'C01X2345', phone: '+49 151 2345678' })).body.id;
    const byDoc = (await staff.get('/v1/customers/match?docNo=c01x-2345')).body as Array<{ id: string; matchedBy: string }>;
    expect(byDoc).toEqual([expect.objectContaining({ id, matchedBy: 'doc', docNoMasked: '••••2345' })]);
    const byPhone = (await staff.get(`/v1/customers/match?phone=${encodeURIComponent('0049 1512345678')}`)).body as Array<{ id: string }>;
    expect(byPhone.map((x) => x.id)).toContain(id);
    expect((await other.get('/v1/customers/match?docNo=C01X2345')).body).toEqual([]);
    expect(((await staff.get('/v1/customers?q=C01X2345')).body as Array<{ id: string }>).map((x) => x.id)).toContain(id);
  });

  it('คนไทยที่ยืนยันแล้วมัดจำพาสปอร์ตไม่ได้ (เงินสด/ไม่มัดจำได้) · ลูกค้าที่ยังไม่ระบุยังทำได้แบบเดิม', async () => {
    const thai = (await staff.post('/v1/customers').set(json).send({ fullName: 'วิไล', kind: 'thai' })).body.id;
    const pass = { depositMethod: 'passport', passport: { no: 'AA1234', name: 'X', drawerSlot: `T${s.slice(0, 3)}` } };
    expect((await rent(pass, thai)).body).toMatchObject({ error: 'deposit_method_not_allowed' });
    expect((await rent({ depositMethod: 'cash', deposit: 50_000 }, thai)).status).toBe(201);
    expect((await rent({ ...pass, passport: { ...pass.passport, drawerSlot: `U${s.slice(0, 3)}` } })).status).toBe(201);
  });
});

describe('เหตุผลจ่ายภายหลัง: ซ่อน vs ค่าเริ่มต้น (ผู้ตรวจช่วง 5)', () => {
  it('ซ่อนข้อที่เป็นค่าเริ่มต้น = เอาค่าเริ่มต้นออก · ตั้งข้อที่ซ่อนเป็นค่าเริ่มต้น = 400', async () => {
    const r = (await owner.post('/v1/pay-later-reasons').set(json).send({ label: `ทดสอบซ่อน ${s}`, partnerDefault: true })).body as { id: string };
    const hidden = (await owner.patch(`/v1/pay-later-reasons/${r.id}`).set(json).send({ hidden: true })).body as { hidden: boolean; partnerDefault: boolean };
    expect(hidden).toMatchObject({ hidden: true, partnerDefault: false });
    expect((await owner.patch(`/v1/pay-later-reasons/${r.id}`).set(json).send({ partnerDefault: true })).body).toEqual({ error: 'pay_later_reason_hidden' });
    expect((await owner.patch(`/v1/pay-later-reasons/${r.id}`).set(json).send({ hidden: false, partnerDefault: true })).status).toBe(200);
  });
});
