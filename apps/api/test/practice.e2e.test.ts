// ร้านเปิดใช้เอง ส่วนที่ 3: โหมดฝึกปล่อยรถ · API เก็บแค่ใครฝึกขั้นไหนเสร็จ · ไม่เกิดสัญญา/ค่าบริการ
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let staff2: Agent;
let other: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, `pr${s}`);
  staff = await addStaff(app, owner, `pr.staff.${s}`);
  staff2 = await addStaff(app, owner, `pr.staff2.${s}`);
  other = await signupShop(app, `po${s}`);
});
afterAll(async () => {
  await app.close();
});

const step = (who: Agent, k: string) => who.post('/v1/practice/steps').set(json).send({ step: k });

describe('โหมดฝึก', () => {
  it('ยังไม่ฝึก → ว่าง · ฝึกทีละขั้น · ฝึกซ้ำไม่นับซ้ำ · ครบ 5 ขั้น = complete พร้อมเวลา', async () => {
    expect((await staff.get('/v1/practice')).body).toEqual({ done: [], complete: false, completedAt: null, lastAt: null });
    expect((await step(staff, 'photos')).body.done).toEqual(['photos']);
    expect((await step(staff, 'scan')).body.done).toEqual(['scan', 'photos']);
    expect((await step(staff, 'scan')).body.done).toEqual(['scan', 'photos']);
    for (const k of ['deposit', 'return']) await step(staff, k);
    let r = (await staff.get('/v1/practice')).body;
    expect(r.complete).toBe(false);
    r = (await step(staff, 'shift')).body;
    expect(r).toMatchObject({ done: ['scan', 'photos', 'deposit', 'return', 'shift'], complete: true });
    expect(typeof r.completedAt).toBe('string');
  });

  it('ขั้นนอกรายการ = 400', async () => {
    expect((await step(staff, 'release')).status).toBe(400);
    expect((await staff.post('/v1/practice/steps').set(json).send({})).status).toBe(400);
  });

  it('เจ้าของเห็นความคืบหน้าทั้งร้าน · พนักงานเปิดรายการทั้งร้านไม่ได้ · ร้านอื่นไม่เห็น', async () => {
    await step(staff2, 'scan');
    const r = await owner.get('/v1/practice/staff');
    expect(r.status).toBe(200);
    const rows = r.body.members as Array<{ userId: string; done: string[]; complete: boolean }>;
    expect(rows).toHaveLength(2);
    expect(rows.map((m) => m.complete).sort()).toEqual([false, true]);
    expect((await staff.get('/v1/practice/staff')).status).toBe(403);
    expect((await other.get('/v1/practice/staff')).body.members).toEqual([]);
    // พนักงานอีกคนเห็นแค่ของตัวเอง
    expect((await staff2.get('/v1/practice')).body.done).toEqual(['scan']);
  });

  it('ฝึกครบแล้วก็ไม่เกิดสัญญา การปล่อยรถ หรือค่าบริการ', async () => {
    const setup = (await owner.get('/v1/owner/setup')).body;
    expect(setup.released).toBe(false);
    const usage = (await owner.get('/v1/owner/usage')).body;
    expect(usage).toMatchObject({ releases: 0, billableReleases: 0, amount: 0, events: [] });
    expect((await owner.get('/v1/rentals')).body).toHaveLength(0);
  });
});
