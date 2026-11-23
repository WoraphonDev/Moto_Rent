// B2 · FIX-SET-06e อนุมัติเครื่องด้วยรหัส 4 ตัว: เดาผิดได้ไม่เกิน 5 ครั้งต่อการขอ · ครบแล้วคำขอนี้หมดอายุ ต้องเข้าสู่ระบบใหม่เพื่อได้รหัสใหม่
// ลิงก์ตั้งรหัสใหม่มีเพดานต่อคน
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
});
afterAll(async () => {
  await app.close();
});

/** เชิญ → ตั้งรหัส → เข้าระบบจากเครื่องใหม่ (ยังไม่อนุมัติ) */
async function pendingStaff(username: string) {
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: username, role: 'staff' });
  const agent = request.agent(app.getHttpServer());
  await agent.post(`/v1/invitations/${String(inv.body.url).split('/').pop()}/accept`).set(json).send({ password: 'Staff-sunrise-77' });
  const login = await agent.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Staff-sunrise-77' });
  expect(login.body.status).toBe('device_pending');
  return { agent, deviceId: login.body.deviceId as string, code: login.body.approvalCode as string };
}
const wrong = (code: string) => (code[0] === 'A' ? 'B' : 'A') + code.slice(1);

describe('FIX-SET-06e', () => {
  it('ผิด 4 ครั้งบอกจำนวนที่เหลือ · ครั้งที่ 5 = คำขอหมดอายุ · รหัสเดิมใช้ไม่ได้แล้ว · เครื่องพนักงานเห็น expired', async () => {
    const p = await pendingStaff(`g1.${s}`);
    for (let i = 1; i <= 4; i++) {
      const r = await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: 'approval_code_mismatch', remainingAttempts: 5 - i });
    }
    const fifth = await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
    expect(fifth.status).toBe(409);
    expect(fifth.body.error).toBe('approval_attempts_exceeded');
    // รหัสที่ถูกเดิมก็ใช้ไม่ได้แล้ว (คำขอนี้ถูกยกเลิก)
    const late = await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: p.code });
    expect(late.status).not.toBe(204);
    const poll = await p.agent.get('/v1/auth/pending');
    expect(poll.body.status).toBe('expired');
    // คำขอที่ถูกยกเลิกไม่ค้างในรายการเครื่องของเจ้าของ (ทั้งการ์ดรออนุมัติและตารางเครื่อง)
    const list = await owner.get('/v1/devices');
    expect((list.body as Array<{ id: string }>).some((d) => d.id === p.deviceId)).toBe(false);
    const audits = await owner.get('/v1/audit?risky=1');
    expect(JSON.stringify(audits.body)).toContain('device.approval_locked');
  });

  it('เข้าสู่ระบบใหม่ → ได้รหัสใหม่ · เจ้าของใส่รหัสใหม่แล้วอนุมัติได้', async () => {
    const p = await pendingStaff(`g2.${s}`);
    for (let i = 0; i < 5; i++) await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
    const again = await p.agent.post('/v1/auth/login').set(json).send({ identifier: `g2.${s}`, password: 'Staff-sunrise-77' });
    expect(again.body.status).toBe('device_pending');
    // เครื่องเดิม (cookie เดิม) ได้คำขอใหม่ · คำขอเดิมยังเก็บไว้เป็นหลักฐานแต่ไม่แสดง
    expect(again.body.deviceId).not.toBe(p.deviceId);
    expect(again.body.approvalCode).not.toBe(p.code);
    const pendingIds = ((await owner.get('/v1/devices')).body as Array<{ id: string; status: string }>).filter((d) => d.status === 'pending').map((d) => d.id);
    expect(pendingIds).toContain(again.body.deviceId);
    expect(pendingIds).not.toContain(p.deviceId);
    // คำขอที่ถูกยกเลิกอนุมัติไม่ได้อีก
    expect((await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: again.body.approvalCode })).status).toBe(404);
    const ok = await owner.post(`/v1/devices/${again.body.deviceId}/approve`).set(json).send({ code: again.body.approvalCode });
    expect(ok.status).toBe(204);
    expect((await p.agent.get('/v1/auth/pending')).body.status).toBe('ok');
  });

  it('ผิดแล้วถูก → อนุมัติได้ · ตัวนับเริ่มใหม่ต่อคำขอ', async () => {
    const p = await pendingStaff(`g3.${s}`);
    await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: wrong(p.code) });
    expect((await owner.post(`/v1/devices/${p.deviceId}/approve`).set(json).send({ code: p.code })).status).toBe(204);
  });

  it('ลิงก์ตั้งรหัสใหม่: ต่อคนได้ไม่เกิน 5 ครั้งต่อชั่วโมง', async () => {
    const p = await pendingStaff(`g4.${s}`);
    void p;
    const members = await owner.get('/v1/members');
    const m = (members.body.members as Array<{ userId: string; username: string }>).find((x) => x.username === `g4.${s}`)!;
    for (let i = 0; i < 5; i++) expect((await owner.post(`/v1/members/${m.userId}/reset-link`).set(json).send({})).status).toBe(201);
    const sixth = await owner.post(`/v1/members/${m.userId}/reset-link`).set(json).send({});
    expect(sixth.status).toBe(429);
  });
});
