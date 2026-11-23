// ตาเจ้าของร้าน (ADR 0002): มัดจำ/พาสปอร์ต → รูปครบก่อนปล่อย → ค่าบริการ 6 บาท/คัน → คืนพาสปอร์ต → ปิดยอดกะ → นับรถ → หน้าจอเจ้าของ
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, nobody, releaseRental, signupShop, startApp, suffix, uploadReleasePhotos, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();
const ids: Record<string, string> = {};
const qr: Record<string, string> = {};

async function rent(agent: Agent, assetId: string | undefined, extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  const r = await agent.post('/v1/rentals').set(json).send({ id, customerId: ids.emma, days: 2, items: [{ assetId }], ...extra });
  if (r.status !== 201) throw new Error(`rent failed ${r.status} ${JSON.stringify(r.body)}`);
  return id;
}

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `staff.${s}`);
  other = await signupShop(app, `x${s}`);
  const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Honda Click 125', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 });
  ids.click = t.body.id;
  for (const k of ['c01', 'c02', 'c03', 'c04']) {
    const a = await owner.post('/v1/assets').set(json).send({ assetTypeId: ids.click });
    ids[k] = a.body.id;
  }
  const list = await owner.get('/v1/assets');
  for (const a of list.body as Array<{ id: string; qrToken: string }>) {
    for (const k of ['c01', 'c02', 'c03', 'c04']) if (ids[k] === a.id) qr[k] = a.qrToken;
  }
  const c = await staff.post('/v1/customers').set(json).send({ fullName: 'Emma Larsen', hotelRoom: '204' });
  ids.emma = c.body.id;
});
afterAll(async () => {
  await app.close();
});

describe('ปล่อยรถ: ยึดพาสปอร์ต + รูปครบก่อนปล่อย', () => {
  it('ยึดพาสปอร์ตต้องใส่เลข ชื่อ ช่องลิ้นชัก', async () => {
    const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: ids.emma, days: 2, items: [{ assetId: ids.c01 }], depositMethod: 'passport' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('passport_required');
  });

  it('สัญญาเปิดแล้ว แต่รูปไม่ครบ กดปล่อยไม่ได้ และบอกมุมที่ขาด', async () => {
    ids.r1 = await rent(staff, ids.c01, { depositMethod: 'passport', passport: { no: 'P1234567', name: 'EMMA LARSEN', drawerSlot: 'a-07' } });
    const none = await staff.post(`/v1/rentals/${ids.r1}/release`).set(json).send({});
    expect(none.status).toBe(409);
    expect(none.body.error).toBe('photos_missing');
    await uploadReleasePhotos(staff, ids.r1, ['front', 'left', 'back']);
    const some = await staff.post(`/v1/rentals/${ids.r1}/release`).set(json).send({});
    expect(some.body.missing[0].slots).toEqual(['right', 'odometer']);
  });

  it('ช่องลิ้นชักที่มีพาสปอร์ตอยู่แล้ว ใช้ซ้ำไม่ได้', async () => {
    const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: ids.emma, days: 2, items: [{ assetId: ids.c02 }], depositMethod: 'passport', passport: { no: 'X999', name: 'TOM', drawerSlot: 'A-07' } });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('drawer_slot_taken');
  });

  it('ยังไม่ปล่อย รับคืนไม่ได้ (ให้ยกเลิกแทน)', async () => {
    const r = await staff.post(`/v1/rentals/${ids.r1}/return`).set(json).send({ depositReturned: true });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('not_released');
  });

  it('รูปครบ → ปล่อยได้ · ส่งซ้ำไม่นับซ้ำ · ค่าบริการ 6 บาท', async () => {
    await uploadReleasePhotos(staff, ids.r1, ['right', 'odometer']);
    const r = await staff.post(`/v1/rentals/${ids.r1}/release`).set(json).send({});
    expect(r.status).toBe(200);
    expect(r.body.releasedAt).toBeTruthy();
    expect((await staff.post(`/v1/rentals/${ids.r1}/release`).set(json).send({})).status).toBe(200);
    const u = await owner.get('/v1/owner/usage');
    expect(u.body.billableReleases).toBe(1);
    expect(u.body.amount).toBe(600);
    expect(u.body.events[0].code).toBe('C-01');
  });

  it('พนักงานดูหน้าค่าบริการ/หน้าเจ้าของไม่ได้', async () => {
    expect((await staff.get('/v1/owner/usage')).status).toBe(403);
    expect((await staff.get('/v1/owner/now')).status).toBe(403);
  });

  it('ร้านอื่นกดปล่อยสัญญาของร้านนี้ไม่ได้', async () => {
    expect((await other.post(`/v1/rentals/${ids.r1}/release`).set(json).send({})).status).toBe(404);
  });

  it('หน้าเจ้าของเห็นรถออก และพาสปอร์ตในช่อง A-07 (เลขแสดงแค่ 4 ตัวท้าย)', async () => {
    const n = await owner.get('/v1/owner/now');
    expect(n.status).toBe(200);
    expect(n.body.out.map((o: { codes: string }) => o.codes)).toContain('C-01');
    const p = n.body.passports.find((x: { rentalId: string }) => x.rentalId === ids.r1);
    expect(p).toMatchObject({ drawerSlot: 'A-07', passportName: 'EMMA LARSEN', passportLast4: '4567' });
    expect(n.body.releasedToday).toBe(1);
  });
});

describe('รับคืน: ต้องยืนยันคืนพาสปอร์ต', () => {
  it('ไม่ยืนยัน = รับคืนไม่ได้ · ยืนยัน = คืนได้ และพาสปอร์ตออกจากลิ้นชัก', async () => {
    const bad = await staff.post(`/v1/rentals/${ids.r1}/return`).set(json).send({});
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: 'deposit_return_required', drawerSlot: 'A-07' });
    const ok = await staff.post(`/v1/rentals/${ids.r1}/return`).set(json).send({ depositReturned: true });
    expect(ok.status).toBe(200);
    expect(ok.body.depositReturnedAt).toBeTruthy();
    const n = await owner.get('/v1/owner/now');
    expect(n.body.passports.find((x: { rentalId: string }) => x.rentalId === ids.r1)).toBeUndefined();
  });
});

describe('ยกเลิก', () => {
  it('ยกเลิกก่อนปล่อย: พนักงานทำได้ ไม่คิดค่าบริการ', async () => {
    const id = await rent(staff, ids.c02);
    const r = await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(r.body).toMatchObject({ status: 'cancelled' });
    expect((await owner.get('/v1/owner/usage')).body.amount).toBe(600);
  });

  it('ยกเลิกภายใน 15 นาทีหลังปล่อย: ค่าบริการคืน · เจ้าของเห็นในรายการยกเลิกวันนี้', async () => {
    const id = await rent(staff, ids.c02);
    await releaseRental(staff, id);
    expect((await owner.get('/v1/owner/usage')).body.amount).toBe(1200);
    const r = await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reason: 'กดผิดคัน' });
    expect(r.status).toBe(200);
    const u = await owner.get('/v1/owner/usage');
    expect(u.body).toMatchObject({ amount: 600, billableReleases: 1, freeCancellations: 1 });
    const n = await owner.get('/v1/owner/now');
    expect(n.body.cancellationsToday.find((c: { rentalId: string }) => c.rentalId === id)).toMatchObject({ usage: 'within_grace', reason: 'กดผิดคัน' });
  });
});

describe('ปิดยอดเงินสดต่อกะ', () => {
  it('เปิดกะเงินทอน 1,000 → มัดจำเงินสด 2,000 + รับค่าเช่าเงินสด → คืนมัดจำ → ควรมีตรงตามรายการ', async () => {
    const open = await staff.post('/v1/shifts').set(json).send({ openingFloat: 100_000 });
    expect(open.status).toBe(201);
    ids.shift = open.body.id;
    expect((await staff.post('/v1/shifts').set(json).send({ openingFloat: 0 })).body.error).toBe('shift_already_open');

    const id = await rent(staff, ids.c03, { depositMethod: 'cash', deposit: 200_000 });
    const d = await staff.get(`/v1/rentals/${id}`);
    const pay = await staff.post(`/v1/bills/${d.body.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 50_000 }] });
    expect(pay.status).toBe(200);
    await releaseRental(staff, id);
    expect((await staff.post(`/v1/rentals/${id}/return`).set(json).send({ depositReturned: true })).status).toBe(200);

    const cur = await staff.get('/v1/shifts/current');
    expect(cur.body.shift.lines.map((l: { kind: string; amount: number }) => [l.kind, l.amount])).toEqual([
      ['float', 100_000],
      ['deposit_in', 200_000],
      ['payment', 50_000],
      ['deposit_out', -200_000],
    ]);
    expect(cur.body.shift.expectedCash).toBe(150_000);
  });

  it('นับได้ไม่ตรง ต้องเขียนเหตุผล · ส่งแล้วพนักงานแก้ไม่ได้ · เจ้าของเห็นยอดไม่ตรง', async () => {
    const bad = await staff.post(`/v1/shifts/${ids.shift}/close`).set(json).send({ countedCash: 140_000, floatLeft: 100_000 });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: 'reason_required', expected: 150_000 });
    const ok = await staff
      .post(`/v1/shifts/${ids.shift}/close`)
      .set(json)
      .send({ countedCash: 140_000, floatLeft: 100_000, note: 'ทอนลูกค้าเกิน', countedDetail: { '1000': 1, '100': 4 } });
    expect(ok.status).toBe(200);
    expect(ok.body.difference).toBe(-10_000);
    expect((await staff.post(`/v1/shifts/${ids.shift}/close`).set(json).send({ countedCash: 150_000, floatLeft: 0 })).status).toBe(409);
    const n = await owner.get('/v1/owner/now');
    expect(n.body.mismatches.find((m: { id: string }) => m.id === ids.shift)).toMatchObject({ difference: -10_000, note: 'ทอนลูกค้าเกิน' });
  });

  it('พนักงานเปิดกะใหม่ให้ตัวเองไม่ได้ · เจ้าของเปิดใหม่ได้เมื่อใส่เหตุผล', async () => {
    expect((await staff.post(`/v1/shifts/${ids.shift}/reopen`).set(json).send({ reason: 'ขอแก้' })).status).toBe(403);
    const r = await owner.post(`/v1/shifts/${ids.shift}/reopen`).set(json).send({ reason: 'นับใหม่ เจอแบงก์ร้อยในลิ้นชัก' });
    expect(r.status).toBe(200);
    expect(r.body.closedAt).toBeNull();
    const again = await staff.post(`/v1/shifts/${ids.shift}/close`).set(json).send({ countedCash: 150_000, floatLeft: 100_000 });
    expect(again.status).toBe(200);
    expect(again.body.difference).toBe(0);
  });

  it('รับเงินสดตอนไม่มีกะเปิด = ระบบเปิดกะให้อัตโนมัติ (เงินสดไม่หลุดนอกกะ)', async () => {
    const id = await rent(staff, ids.c03);
    const d = await staff.get(`/v1/rentals/${id}`);
    await staff.post(`/v1/bills/${d.body.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000 }] });
    const cur = await staff.get('/v1/shifts/current');
    expect(cur.body.shift.openingFloat).toBe(0);
    expect(cur.body.shift.expectedCash).toBe(10_000);
    await staff.post(`/v1/rentals/${id}/cancel`).set(json).send({ reason: 'ทดสอบ' });
  });
});

describe('นับรถเช้า', () => {
  it('สแกน C-01, C-03 · C-02 ไม่เจอและไม่มีสัญญา = หาย · C-04 ออกไปกับลูกค้า', async () => {
    const out = await rent(staff, ids.c04);
    await releaseRental(staff, out);
    const c = await staff.post('/v1/fleet-counts').set(json).send({ kind: 'morning' });
    expect(c.status).toBe(200);
    ids.count = c.body.id;
    expect((await staff.post(`/v1/fleet-counts/${ids.count}/scan`).set(json).send({ qrToken: qr.c01 })).body.scanned.code).toBe('C-01');
    await staff.post(`/v1/fleet-counts/${ids.count}/scan`).set(json).send({ qrToken: qr.c01 });
    await staff.post(`/v1/fleet-counts/${ids.count}/scan`).set(json).send({ assetId: ids.c03 });
    const done = await staff.post(`/v1/fleet-counts/${ids.count}/complete`).set(nobody);
    expect(done.status).toBe(200);
    expect(done.body.counts).toMatchObject({ total: 4, seen: 2, out: 1, missing: 1 });
    expect(done.body.missingCount).toBe(1);
    expect(done.body.assets.find((a: { code: string }) => a.code === 'C-02').result).toBe('missing');
  });

  it('จบรอบแล้วสแกนเพิ่มไม่ได้ · กดเริ่มอีกครั้งได้รอบเดิม', async () => {
    const r = await staff.post(`/v1/fleet-counts/${ids.count}/scan`).set(json).send({ qrToken: qr.c02 });
    expect(r.status).toBe(409);
    const again = await staff.post('/v1/fleet-counts').set(json).send({ kind: 'morning' });
    expect(again.body.id).toBe(ids.count);
  });

  it('สแกน QR ของร้านอื่นไม่ได้', async () => {
    const c = await other.post('/v1/fleet-counts').set(json).send({ kind: 'evening' });
    const r = await other.post(`/v1/fleet-counts/${c.body.id}/scan`).set(json).send({ qrToken: qr.c01 });
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('asset_not_found');
  });

  it('หน้าเจ้าของเห็นรถหายจากการนับเช้า', async () => {
    const n = await owner.get('/v1/owner/now');
    expect(n.body.fleet.morning).toMatchObject({ done: true, missing: ['C-02'] });
    expect(n.body.fleet.morningOverdue).toBe(false);
    const t = await staff.get('/v1/fleet-counts/today');
    expect(t.body.morning.missingCount).toBe(1);
  });
});
