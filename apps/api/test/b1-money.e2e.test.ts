// B1 · ความถูกต้องของงานเงินที่มีอยู่ (docs/design/system-v1/05-implementation-batches.md)
// FIX-DAY-05a ต่อเวลาส่งซ้ำ (คำตอบหายหลัง commit) ต้องไม่ต่อซ้ำ · FIX-DAY-08b บิลบอก clientId ให้เครื่องตรวจผลได้
// FIX-DAY-12a นับรถ: สัญญาที่ยังไม่กดปล่อย รถยังอยู่ลาน ไม่ใช่ "ออก"
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, withTenant } from '@rental/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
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

async function newRental(assetId: string, days = 2) {
  const c = await staff.post('/v1/customers').set(json).send({ fullName: `B1 ${randomUUID().slice(0, 6)}` });
  const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c.body.id, days, items: [{ assetId }] });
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

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  const me = await owner.get('/v1/auth/me');
  orgId = me.body.org.id;
  ownerId = me.body.user.id;
  staff = await addStaff(app, owner, `b1.${s}`);
  other = await signupShop(app, `${s}x`);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 })).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('FIX-DAY-05a ต่อเวลา: รหัสคำขอจากเครื่อง (requestId) กันต่อซ้ำ', () => {
  it('ส่งซ้ำด้วย requestId เดิม (คำตอบแรกหาย) → ต่อครั้งเดียว · บิลมีรายการต่อเวลาเดียว · audit เดียว', async () => {
    const a = await newAsset();
    const r = await newRental(a.id);
    const requestId = randomUUID();
    const first = await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId });
    expect(first.status).toBe(200);
    const due1 = new Date(first.body.dueAt).getTime();
    expect(due1 - new Date(r.dueAt).getTime()).toBe(DAY);
    const again = await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId });
    expect(again.status).toBe(200);
    expect(new Date(again.body.dueAt).getTime()).toBe(due1);
    const bill = await staff.get(`/v1/bills/${r.billId}`);
    expect((bill.body.lines as Array<{ kind: string }>).filter((l) => l.kind === 'extension')).toHaveLength(1);
    expect(await count(sql`select count(*)::int as n from audit_log where action = 'rental.extended' and entity_id = ${r.id}`)).toBe(1);
  });

  it('สองคำขอ requestId เดียวกันมาพร้อมกัน → ทั้งคู่ 200 · ต่อครั้งเดียว', async () => {
    const a = await newAsset();
    const r = await newRental(a.id);
    const requestId = randomUUID();
    const send = () => staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 2, requestId });
    const [x, y] = await Promise.all([send(), send()]);
    expect([x.status, y.status]).toEqual([200, 200]);
    const d = await staff.get(`/v1/rentals/${r.id}`);
    expect(new Date(d.body.dueAt).getTime() - new Date(r.dueAt).getTime()).toBe(2 * DAY);
    const bill = await staff.get(`/v1/bills/${r.billId}`);
    expect((bill.body.lines as Array<{ kind: string }>).filter((l) => l.kind === 'extension')).toHaveLength(1);
  });

  it('requestId ต่างกัน = ต่อสองครั้งจริง (ไม่กันการต่อที่ตั้งใจ)', async () => {
    const a = await newAsset();
    const r = await newRental(a.id);
    expect((await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId: randomUUID() })).status).toBe(200);
    const b = await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId: randomUUID() });
    expect(b.status).toBe(200);
    expect(new Date(b.body.dueAt).getTime() - new Date(r.dueAt).getTime()).toBe(2 * DAY);
  });

  it('ต่อสำเร็จแล้ว รับคืนไปแล้ว ส่งซ้ำ requestId เดิม → ได้ผลเดิม (ไม่ใช่ rental_closed)', async () => {
    const a = await newAsset();
    const r = await newRental(a.id);
    const requestId = randomUUID();
    expect((await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId })).status).toBe(200);
    await releaseRental(staff, r.id);
    expect((await staff.post(`/v1/rentals/${r.id}/return`).set(json).send({})).status).toBe(200);
    const retry = await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId });
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('returned');
  });

  it('ใช้ requestId เดิมกับอีกสัญญา → 409 request_id_reused · ไม่ต่อสัญญาที่สอง', async () => {
    const r1 = await newRental((await newAsset()).id);
    const r2 = await newRental((await newAsset()).id);
    const requestId = randomUUID();
    expect((await staff.post(`/v1/rentals/${r1.id}/extend`).set(json).send({ days: 1, requestId })).status).toBe(200);
    const bad = await staff.post(`/v1/rentals/${r2.id}/extend`).set(json).send({ days: 1, requestId });
    expect(bad.status).toBe(409);
    expect(bad.body).toEqual({ error: 'request_id_reused' });
    expect((await staff.get(`/v1/rentals/${r2.id}`)).body.dueAt).toBe(r2.dueAt);
  });

  it('requestId ข้ามร้าน ไม่ชนกัน และร้านอื่นต่อสัญญาของร้านนี้ไม่ได้', async () => {
    const r = await newRental((await newAsset()).id);
    const requestId = randomUUID();
    expect((await other.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId })).status).toBe(404);
    expect((await staff.post(`/v1/rentals/${r.id}/extend`).set(json).send({ days: 1, requestId })).status).toBe(200);
  });
});

describe('FIX-DAY-05b สัญญาบอกเวลาของระบบ', () => {
  it('GET /v1/rentals/:id มี serverNow ใกล้เวลาจริง', async () => {
    const r = await newRental((await newAsset()).id);
    const d = await staff.get(`/v1/rentals/${r.id}`);
    expect(Math.abs(new Date(d.body.serverNow).getTime() - Date.now())).toBeLessThan(5_000);
  });
});

describe('FIX-DAY-08b บิลบอก clientId ของการรับเงินแต่ละรายการ (เครื่องใช้ตรวจว่ารับไปแล้วหรือยัง)', () => {
  it('รับเงินด้วย clientId → GET บิลมี clientId นั้น · ส่งซ้ำไม่รับซ้ำ', async () => {
    const r = await newRental((await newAsset()).id, 1);
    const clientId = randomUUID();
    const body = { payments: [{ method: 'cash', amount: 10_000, clientId }] };
    expect((await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send(body)).status).toBe(200);
    const again = await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send(body);
    expect(again.status).toBe(200);
    expect(again.body.paid).toBe(10_000);
    const bill = await staff.get(`/v1/bills/${r.billId}`);
    expect(bill.body.payments).toHaveLength(1);
    expect(bill.body.payments[0].clientId).toBe(clientId);
  });
});

describe('FIX-DAY-12a นับรถ: สัญญาที่ยังไม่ปล่อย ไม่ใช่รถ "ออก"', () => {
  it('ยังไม่ปล่อย + สแกนเห็น = seen · ยังไม่ปล่อย + ไม่สแกน = missing · ปล่อยแล้ว + ไม่สแกน = out', async () => {
    const pendingSeen = await newAsset();
    const pendingGone = await newAsset();
    const released = await newAsset();
    await newRental(pendingSeen.id);
    await newRental(pendingGone.id);
    const rel = await newRental(released.id);
    await releaseRental(staff, rel.id);
    const c = await staff.post('/v1/fleet-counts').set(json).send({ kind: 'evening' });
    expect(c.status).toBe(200);
    expect((await staff.post(`/v1/fleet-counts/${c.body.id}/scan`).set(json).send({ assetId: pendingSeen.id })).status).toBe(200);
    const p = await staff.get(`/v1/fleet-counts/${c.body.id}`);
    const result = (id: string) => (p.body.assets as Array<{ id: string; result: string }>).find((x) => x.id === id)?.result;
    expect(result(pendingSeen.id)).toBe('seen');
    expect(result(pendingGone.id)).toBe('missing');
    expect(result(released.id)).toBe('out');
  });
});

describe('B1 AC · สองเครื่องพร้อมกัน', () => {
  it('สองเครื่องกดปล่อยรถสัญญาเดียวกันพร้อมกัน → ทั้งคู่ได้ผลเดียวกัน · ค่าบริการนับครั้งเดียว · audit ครั้งเดียว', async () => {
    const r = await newRental((await newAsset()).id);
    const { uploadReleasePhotos } = await import('./helpers.js');
    await uploadReleasePhotos(staff, r.id);
    const at = new Date().toISOString();
    const [x, y] = await Promise.all([
      staff.post(`/v1/rentals/${r.id}/release`).set(json).send({ releasedAt: at }),
      owner.post(`/v1/rentals/${r.id}/release`).set(json).send({ releasedAt: at }),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(x.body.releasedAt).toBe(y.body.releasedAt);
    expect(await count(sql`select count(*)::int as n from usage_events where rental_id = ${r.id}`)).toBe(1);
    expect(await count(sql`select count(*)::int as n from audit_log where action = 'rental.released' and entity_id = ${r.id}`)).toBe(1);
  });

  it('สองเครื่องปล่อยเช่ารถคันเดียวกันพร้อมกัน (คนละสัญญา) → ได้สัญญาเดียว อีกเครื่อง asset_unavailable', async () => {
    const a = await newAsset();
    const c = await staff.post('/v1/customers').set(json).send({ fullName: 'Race One' });
    const d = await owner.post('/v1/customers').set(json).send({ fullName: 'Race Two' });
    const [x, y] = await Promise.all([
      staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c.body.id, days: 1, items: [{ assetId: a.id }] }),
      owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: d.body.id, days: 1, items: [{ assetId: a.id }] }),
    ]);
    const st = [x.status, y.status].sort();
    expect(st).toEqual([201, 409]);
    expect([x, y].find((v) => v.status === 409)!.body.error).toBe('asset_unavailable');
  });
});
