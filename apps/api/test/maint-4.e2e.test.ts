// หน้าตาใหม่ ช่วง 4 · ซ่อมบำรุง แท็บค่าซ่อมรายเดือน: 12 เดือน ยอด/งาน/คัน/แยกประเภท/ค่าเสียหายที่เรียกเก็บ (API กับฐานข้อมูลจริง)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `mt.${s}`);
  other = await signupShop(app, `w${s}`);
});
afterAll(async () => {
  await app.close();
});

type Month = { month: string; total: number; jobs: number; vehicles: number; byKind: Record<string, number>; damage: number };

describe('ค่าซ่อมรายเดือน', () => {
  it('เดือนนี้: ยอด งาน คัน แยกประเภท ค่าเสียหายที่เรียกเก็บ · 12 เดือน · ร้านอื่นเป็นศูนย์', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'M-', pricePerDay: 25_000 })).body.id;
    const a1 = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t })).body.id;
    const a2 = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t })).body.id;
    const r0 = (await staff.get('/v1/maintenance/monthly')).body as { today: string; fleet: number; months: Month[] };
    const today = r0.today;
    for (const [assetId, kind, cost] of [[a1, 'oil', 35_000], [a1, 'tire', 80_000], [a2, 'oil', 35_000]] as const) {
      expect((await staff.post('/v1/maintenance').set(json).send({ assetId, kind, description: kind, cost, performedOn: today })).status).toBe(201);
    }
    // ค่าเสียหายในบิลลูกค้า
    const g = (await owner.post('/v1/asset-types').set(json).send({ name: 'Mask', tracking: 'quantity', pricePerDay: 5_000 })).body.id;
    const v = (await owner.post(`/v1/asset-types/${g}/variants`).set(json).send({ label: 'M', quantity: 5 })).body.id;
    const c = (await staff.post('/v1/customers').set(json).send({ fullName: `D ${s}` })).body.id;
    const rent = (await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: v, quantity: 1 }] })).body;
    expect((await owner.post(`/v1/bills/${rent.billId}/lines`).set(json).send({ kind: 'damage', description: 'กระจกแตก', amount: 20_000, reason: 'ล้ม' })).status).toBe(201);

    const r = (await staff.get('/v1/maintenance/monthly')).body as { fleet: number; months: Month[] };
    expect(r.months).toHaveLength(12);
    expect(r.fleet).toBe(2);
    const cur = r.months[0]!;
    expect(cur.month).toBe(today.slice(0, 7));
    expect(cur).toMatchObject({ total: 150_000, jobs: 3, vehicles: 2, byKind: { oil: 70_000, tire: 80_000 }, damage: 20_000 });
    expect(r.months[1]).toMatchObject({ total: 0, jobs: 0, vehicles: 0, byKind: {} });
    const o = (await other.get('/v1/maintenance/monthly')).body as { fleet: number; months: Month[] };
    expect(o.fleet).toBe(0);
    expect(o.months[0]).toMatchObject({ total: 0, jobs: 0, damage: 0 });
  });
});
