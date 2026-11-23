// B2/B3 · Codex รอบ 1 (20261123-140226): แก้ข้อ 1–6 ฝั่ง API
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, withTenant } from '@rental/db';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let other: Agent;
let staff: Agent;
const s = suffix();
let orgId = '';
let ownerId = '';

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}o`);
  staff = await addStaff(app, owner, `cx.${s}`);
  const me = await owner.get('/v1/auth/me');
  orgId = me.body.org.id;
  ownerId = me.body.user.id;
});
afterAll(async () => {
  await app.close();
});

async function q<T>(query: ReturnType<typeof sql>) {
  const db = createDb(process.env.DATABASE_APP_URL!, 1);
  try {
    return (await withTenant(db, { userId: ownerId, orgId }, (tx) => tx.execute<T & Record<string, unknown>>(query))).rows;
  } finally {
    await db.$client.end();
  }
}

async function pendingStaff(username: string) {
  // ทุกคำขอมาจาก IP เดียว · ล้างตัวนับ rate limit (invite-accept 10/10 นาที) ไม่ให้ harness ชนเพดานเอง
  const valkey = new Redis(process.env.VALKEY_URL!);
  const keys = await valkey.keys('rl:*');
  if (keys.length) await valkey.del(...keys);
  await valkey.quit();
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: username, role: 'staff' });
  const agent = request.agent(app.getHttpServer());
  await agent.post(`/v1/invitations/${String(inv.body.url).split('/').pop()}/accept`).set(json).send({ password: 'Staff-sunrise-77' });
  const login = await agent.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Staff-sunrise-77' });
  return { agent, deviceId: login.body.deviceId as string, code: login.body.approvalCode as string };
}
const wrong = (code: string) => (code[0] === 'A' ? 'B' : 'A') + code.slice(1);

describe('Codex 1 · คำขอที่ถูกยกเลิกต้องไม่กลับมาเป็นอนุมัติ (ถูก/ผิดครั้งที่ 5 พร้อมกัน)', () => {
  it('10 คำขอ: ผิด 4 ครั้งแล้วยิงถูก + ผิดพร้อมกัน → สถานะสุดท้ายตรงกับผลที่ตอบ · ไม่มีทั้งอนุมัติและถูกล็อก', async () => {
    for (let i = 0; i < 10; i++) {
      const p = await pendingStaff(`race${i}.${s}`);
      for (let k = 0; k < 4; k++) await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
      const [ok, bad] = await Promise.all([
        owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: p.code }),
        owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) }),
      ]);
      const [row] = await q<{ status: string }>(sql`select status from devices where id = ${p.deviceId}`);
      const locked = await q<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'device.approval_locked' and entity_id = ${p.deviceId}`);
      const approved = await q<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'device.approved' and entity_id = ${p.deviceId}`);
      if (row!.status === 'approved') {
        expect(ok.status).toBe(204);
        expect(locked[0]!.n).toBe(0);
      } else {
        expect(row!.status).toBe('cancelled');
        expect(ok.status).not.toBe(204);
        expect(approved[0]!.n).toBe(0);
        expect(bad.status).toBe(409);
      }
    }
  });
});

describe('Codex 2 · เพดาน 5 ครั้งอยู่ตลอดอายุคำขอ (ไม่รีเซ็ตเมื่อเวลาผ่านไป)', () => {
  it('ผิด 4 ครั้ง · ตัวนับใน Valkey หาย (เหมือนครบชั่วโมง) · ผิดครั้งที่ 5 ยังถูกล็อก', async () => {
    const p = await pendingStaff(`ttl.${s}`);
    for (let k = 0; k < 4; k++) await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
    const valkey = new Redis(process.env.VALKEY_URL!);
    await valkey.del(`devapprove:attempts:${p.deviceId}`);
    await valkey.quit();
    const fifth = await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
    expect(fifth.status).toBe(409);
    expect(fifth.body.error).toBe('approval_attempts_exceeded');
  });
});

describe('Codex 3 · ร้านอื่นใช้โควต้าลิงก์ตั้งรหัสใหม่ของพนักงานร้านนี้ไม่ได้', () => {
  it('เจ้าของร้านอื่นยิง 6 ครั้ง (404) · เจ้าของร้านนี้ยังออกลิงก์ได้', async () => {
    const members = await owner.get('/v1/members');
    const m = (members.body.members as Array<{ userId: string; username: string }>).find((x) => x.username === `cx.${s}`)!;
    for (let i = 0; i < 6; i++) expect((await other.post(`/v1/members/${m.userId}/reset-link`).set(json).send({})).status).toBe(404);
    expect((await owner.post(`/v1/members/${m.userId}/reset-link`).set(json).send({})).status).toBe(201);
  });
});

describe('Codex 4 · ประเภทที่เก็บเข้ากรุ: เพิ่มรถ/เปิดรถกลับ/ปล่อยเช่า ไม่ได้', () => {
  it('รายคัน: เพิ่มรถเข้าประเภทที่เก็บแล้ว = 409 type_archived · เปิดรถที่ปลดระวางกลับมาไม่ได้', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Old', tracking: 'unit', codePrefix: 'O-', pricePerDay: 10_000 })).body;
    const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t.id })).body;
    await owner.patch(`/v1/assets/${a.id}`).set(json).send({ status: 'retired' });
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true })).status).toBe(200);
    const add = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.id });
    expect(add.status).toBe(409);
    expect(add.body.error).toBe('type_archived');
    const back = await owner.patch(`/v1/assets/${a.id}`).set(json).send({ status: 'available' });
    expect(back.status).toBe(409);
    expect(back.body.error).toBe('type_archived');
  });

  it('นับจำนวน: ปล่อยเช่าไซส์ของประเภทที่เก็บแล้ว (ฟอร์มค้าง) = 409 type_archived', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Mask', tracking: 'quantity', pricePerDay: 3_000 })).body;
    const v = (await owner.post(`/v1/asset-types/${t.id}/variants`).set(json).send({ label: 'M', quantity: 3 })).body;
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true })).status).toBe(200);
    const c = await staff.post('/v1/customers').set(json).send({ fullName: 'Late Form' });
    const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c.body.id, days: 1, items: [{ variantId: v.id, quantity: 1 }] });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('type_archived');
  });

  it('เก็บเข้ากรุ + เพิ่มรถพร้อมกัน 10 รอบ → ไม่มีประเภทที่เก็บแล้วแต่มีรถใช้งาน', async () => {
    for (let i = 0; i < 10; i++) {
      const t = (await owner.post('/v1/asset-types').set(json).send({ name: `Race ${i}`, tracking: 'unit', codePrefix: `R${i}-`, pricePerDay: 10_000 })).body;
      const [arch, add] = await Promise.all([owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true }), owner.post('/v1/assets').set(json).send({ assetTypeId: t.id })]);
      // คู่ผลที่ถูกต้องเท่านั้น: เก็บได้ + เพิ่มไม่ได้ (type_archived) หรือ เพิ่มได้ + เก็บไม่ได้ (type_has_units) · ไม่ยอม 500 (Codex รอบ 2 nit)
      const pair = `${arch.status}:${arch.body.error ?? ''}|${add.status}:${add.body.error ?? ''}`;
      expect(['200:|409:type_archived', '409:type_has_units|201:']).toContain(pair);
      const [row] = await q<{ archived: boolean; units: number }>(sql`select archived_at is not null as archived,
        (select count(*)::int from assets where asset_type_id = ${t.id} and status <> 'retired') as units from asset_types where id = ${t.id}`);
      expect(row!.archived && row!.units > 0).toBe(false);
    }
  });
});

describe('Codex รอบ 2 ข้อ 1 · สั่งเก็บซ้ำกับประเภทที่เก็บแล้วต้องนับรถทุกครั้ง', () => {
  it('ประเภทที่เก็บแล้วแต่มีรถใช้งาน (สภาพที่เกิดจากจังหวะ restore+เพิ่มรถระหว่างคำขอเก็บที่ส่งซ้ำ) → สั่งเก็บอีกครั้ง = 409 type_has_units', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Retry', tracking: 'unit', codePrefix: 'RT-', pricePerDay: 10_000 })).body;
    expect((await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true })).status).toBe(200);
    // จำลองผลของจังหวะ: มีรถใช้งานในประเภทที่ถูกเก็บ (ใส่ตรงในฐานด้วยสิทธิ์เจ้าของ)
    await q(sql`insert into assets (org_id, asset_type_id, code) values (${orgId}, ${t.id}, 'RT-01')`);
    const again = await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'type_has_units', units: 1 });
  });
});

describe('Codex รอบ 2 · เก็บ/นำกลับ/เพิ่มรถ/เปิดรถกลับ/เก็บซ้ำ พร้อมกัน', () => {
  it('10 รอบ: ทุกคำตอบเป็นผลที่ถูกต้อง (ไม่มี 500) · สถานะสุดท้ายไม่มีประเภทที่เก็บแล้วแต่มีรถใช้งาน', async () => {
    for (let i = 0; i < 10; i++) {
      const t = (await owner.post('/v1/asset-types').set(json).send({ name: `Mix ${i}`, tracking: 'unit', codePrefix: `M${i}-`, pricePerDay: 10_000 })).body;
      const old = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t.id })).body;
      await owner.patch(`/v1/assets/${old.id}`).set(json).send({ status: 'retired' });
      await owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true });
      const rs = await Promise.all([
        owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true }),
        owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: false }),
        owner.post('/v1/assets').set(json).send({ assetTypeId: t.id }),
        owner.patch(`/v1/assets/${old.id}`).set(json).send({ status: 'available' }),
        owner.patch(`/v1/asset-types/${t.id}`).set(json).send({ archived: true }),
      ]);
      for (const r of rs) expect([200, 201, 409]).toContain(r.status);
      for (const r of rs.filter((x) => x.status === 409)) expect(['type_archived', 'type_has_units']).toContain(r.body.error);
      const [row] = await q<{ archived: boolean; units: number }>(sql`select archived_at is not null as archived,
        (select count(*)::int from assets where asset_type_id = ${t.id} and status <> 'retired') as units from asset_types where id = ${t.id}`);
      expect(row!.archived && row!.units > 0).toBe(false);
    }
  });
});

describe('Codex 5 · ผลนับรถที่เสร็จแล้วไม่เปลี่ยนตามสถานะรถภายหลัง', () => {
  it('นับเสร็จ (C-xx หาย) → ปล่อยเช่าคันนั้น → GET รอบนับยังบอกว่าหาย · ตัวเลขเท่าเดิม', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snap', tracking: 'unit', codePrefix: 'S-', pricePerDay: 10_000 })).body;
    const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: t.id })).body;
    const c = await staff.post('/v1/fleet-counts').set(json).send({ kind: 'evening' });
    const done = await staff.post(`/v1/fleet-counts/${c.body.id}/complete`).set(json).send({});
    const before = done.body.assets.find((x: { id: string }) => x.id === a.id);
    expect(before.result).toBe('missing');
    const cust = await staff.post('/v1/customers').set(json).send({ fullName: 'Snap Later' });
    const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: cust.body.id, days: 1, items: [{ assetId: a.id }] });
    await releaseRental(staff, r.body.id);
    const after = await owner.get(`/v1/fleet-counts/${c.body.id}`);
    expect(after.body.assets.find((x: { id: string }) => x.id === a.id).result).toBe('missing');
    expect(after.body.counts).toEqual(done.body.counts);
  });
});

describe('Codex 6 · เงินสดที่ควรมี: แถวของกะมากับตัวเลขในคำตอบเดียวกัน', () => {
  it('/v1/owner/now openShifts[].lines รวม = expectedCash ของคำตอบเดียวกัน', async () => {
    await staff.post('/v1/shifts').set(json).send({ openingFloat: 50_000 });
    const n = (await owner.get('/v1/owner/now')).body;
    const sh = n.openShifts[0];
    expect(Array.isArray(sh.lines)).toBe(true);
    expect((sh.lines as Array<{ amount: number }>).reduce((t, l) => t + l.amount, 0)).toBe(sh.expectedCash);
    expect(sh.openingFloat).toBe(50_000);
  });
});
