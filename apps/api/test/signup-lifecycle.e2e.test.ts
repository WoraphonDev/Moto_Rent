import { LEGAL_VERSION } from '@rental/core';
// วงจรรหัสคำขอสมัคร (Friday re-review 2026-11-23 · P1) · ตัวกั้นแบบ lock ตาราง + รอ pg_stat_activity (ไม่ใช้ sleep)
// "ไม่พบ" ต้องไม่ถูกตีความว่า "ไม่ได้สร้าง": resolve ตอบได้แน่นอนเสมอ และรอคำขอเดิมที่ยังอยู่ในธุรกรรม
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeOwner, hold, owner, start, waitBlocked } from './barrier.js';
import { enableTotp, json, startApp, suffix } from './helpers.js';

let app: INestApplication;
const s = suffix();
const PW = 'Coconut-Beach-77';
const key = () => randomBytes(32).toString('base64url');
const agent = () => request.agent(app.getHttpServer());
const body = (tag: string, k: string) => ({ shopName: `Life ${tag} ${s}`, slug: `life-${tag}-${s}`, username: `life${tag}.${s}`, email: `life${tag}.${s}@example.test`, termsVersion: LEGAL_VERSION, displayName: 'เจ้าของ', password: PW, attempt: k });
const shops = async (slugs: string[]) =>
  Number((await owner().$client.query<{ n: string }>('select count(*) as n from orgs where slug = any($1)', [slugs])).rows[0]!.n);

beforeAll(async () => {
  delete process.env.OWNER_TOTP_REQUIRED; // ค่าเริ่มต้น production = true
  app = await startApp();
});
afterAll(async () => {
  await app.close();
  await closeOwner();
});

describe('A · คำขอแรกยังไม่ commit', () => {
  it('หยุดคำขอแรกก่อน commit → ถามผล (รอคำขอแรกจริง) → ปล่อย → ได้ร้านเดิม · ข้อมูลใหม่ทุกช่องไม่ถูกสร้าง', async () => {
    const k1 = key();
    const gate = await hold('branches IN SHARE MODE');
    const first = start(agent().post('/v1/auth/signup').set(json).send(body('a1', k1))); // เบราว์เซอร์ไม่ได้คำตอบนี้
    await waitBlocked('%create_org%', 1);

    // ผู้ใช้แก้ทุกช่องที่ห้ามซ้ำแล้วกดใหม่ → หน้าเว็บต้องถามผลคำขอเดิมก่อน
    const b = agent();
    const resolve = start(b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k1, password: PW }));
    await waitBlocked('%signup_attempt_resolve%', 1); // ถามผลต้องรอ ไม่ตอบ "ไม่พบ"
    expect(resolve.settled()).toBe(false);
    await gate.release();

    const [r1, rr] = await Promise.all([first.result, resolve.result]);
    expect(r1.status).toBe(201);
    expect(rr.status).toBe(200);
    expect(rr.body).toMatchObject({ status: 'ok', recovered: true, orgId: r1.body.orgId });
    expect((await b.get('/v1/auth/me')).body.org.slug).toBe(`life-a1-${s}`);
    // หน้าเว็บไม่ส่งข้อมูลชุดใหม่เพราะได้ร้านเดิมแล้ว → มีร้านเดียว
    expect(await shops([`life-a1-${s}`, `life-a2-${s}`])).toBe(1);
  });
});

describe('D · คำขอแรกไม่ถึง server จริง', () => {
  it('ถามผล → not_created ทันที (ไม่ติดรอ) · คำขอเดิมที่มาถึงทีหลังสร้างร้านไม่ได้', async () => {
    const k = key();
    const r = await agent().post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: PW });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'not_created' });
    const late = agent();
    const arrived = await late.post('/v1/auth/signup').set(json).send(body('d', k));
    expect(arrived.status).toBe(409);
    expect(arrived.body.error).toBe('signup_attempt_resolved');
    expect(await shops([`life-d-${s}`])).toBe(0);
    expect((await late.get('/v1/auth/me')).status).toBe(401);
  });
});

describe('B/C · สร้างแล้วแต่กู้ไม่ได้ ≠ ไม่ได้สร้าง', () => {
  it('B: เกิน 30 นาที → 409 signup_attempt_unrecoverable พร้อมชื่อย่อร้าน/ชื่อผู้ใช้เดิม · ไม่ได้ session', async () => {
    const k = key();
    expect((await agent().post('/v1/auth/signup').set(json).send(body('b', k))).status).toBe(201);
    await owner().$client.query(`update signup_attempts set created_at = now() - interval '31 minutes' where org_id = (select id from orgs where slug = $1)`, [`life-b-${s}`]);
    const b = agent();
    const r = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: PW });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'signup_attempt_unrecoverable', slug: `life-b-${s}`, username: `lifeb.${s}` });
    expect((await b.get('/v1/auth/me')).status).toBe(401);
  });

  it('C: เปิด 2 ชั้นแล้ว → 409 signup_attempt_unrecoverable · ไม่ได้ session', async () => {
    const k = key();
    const o = agent();
    expect((await o.post('/v1/auth/signup').set(json).send(body('c', k))).status).toBe(201);
    await enableTotp(o);
    const b = agent();
    const r = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: PW });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'signup_attempt_unrecoverable', slug: `life-c-${s}` });
    expect((await b.get('/v1/auth/me')).status).toBe(401);
  });
});

describe('กันเดา', () => {
  it('ถามผลรหัสคำขอเดียวกันเกิน 10 ครั้ง/10 นาที → 429', async () => {
    const k = key();
    for (let i = 0; i < 10; i++) {
      expect((await agent().post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: `Wrong-${i}-pass` })).status).toBe(200);
    }
    const r = await agent().post('/v1/auth/signup/resolve').set(json).send({ attempt: k, password: PW });
    expect(r.status).toBe(429);
  });
});
