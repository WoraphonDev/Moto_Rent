// B2 · FIX-SET-03b เก็บประเภทเข้ากรุ: ประเภทที่ยังมีรถใช้งานอยู่เก็บไม่ได้ (รถจะยังขึ้นตอนปล่อยเช่า)
// เก็บแล้วหายจากรายการปกติ · ดูได้ที่ ?archived=1 (เจ้าของ/ผู้จัดการ) · นำกลับมาใช้ได้ · แก้ชื่อไซส์ได้
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `at.${s}`);
});
afterAll(async () => {
  await app.close();
});

describe('FIX-SET-03b', () => {
  it('ประเภทที่ยังมีรถใช้งาน → 409 type_has_units · ปลดระวางครบแล้วเก็บได้ · หายจากรายการปกติ · ?archived=1 เห็น · นำกลับได้', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Honda Wave', tracking: 'unit', codePrefix: 'W-', pricePerDay: 20_000 })).body;
    const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t.id })).body;
    const blocked = await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toEqual({ error: 'type_has_units', units: 1 });
    expect((await owner.patch(`/v1/assets/${a.id}`).set(json).send({ status: 'retired' })).status).toBe(200);
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true })).status).toBe(200);
    const list = await owner.get('/v1/asset-types');
    expect((list.body as Array<{ id: string }>).some((x) => x.id === t.id)).toBe(false);
    const arch = await owner.get('/v1/asset-types?archived=1');
    expect((arch.body as Array<{ id: string; archivedAt: string | null }>).find((x) => x.id === t.id)?.archivedAt).toBeTruthy();
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: false })).status).toBe(200);
    expect(((await owner.get('/v1/asset-types')).body as Array<{ id: string }>).some((x) => x.id === t.id)).toBe(true);
  });

  it('พนักงานดูรายการที่เก็บเข้ากรุไม่ได้ (ได้รายการปกติแทน)', async () => {
    const r = await staff.get('/v1/asset-types?archived=1');
    expect(r.status).toBe(200);
    expect((r.body as Array<{ archivedAt: string | null }>).every((x) => !x.archivedAt)).toBe(true);
  });

  it('ของนับจำนวนเก็บเข้ากรุได้ · แก้ชื่อไซส์ได้', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 5_000 })).body;
    const v = (await owner.post(`/v1/asset-types/${t.id}/variants`).set(json).send({ label: 'M', quantity: 3 })).body;
    expect((await owner.patch(`/v1/asset-variants/${v.id}`).set(json).send({ label: 'M (40–42)' })).status).toBe(200);
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true })).status).toBe(200);
  });
});
