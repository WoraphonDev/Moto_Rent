// B8 · SUP-01 ขอความช่วยเหลือ · BIL-04 โต้แย้งยอด · PLT-05 ทีมงาน (Q7: ยอดที่โต้แย้งไม่นับค้าง)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { createOperator } from '../src/ops/operators.js';
import { periodLabel } from '../src/ops/ops-billing.controller.js';
import { addStaff, json, nobody, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

process.env.DATABASE_PLATFORM_URL ??= 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
process.env.SUPPORT_LINE_ID = '@rental-help';

let app: INestApplication;
let pdb: Db;
let owner: Agent;
let other: Agent;
let staff: Agent;
let sup: Agent;
let bill: Agent;
let pay: Agent;
const s = suffix();
let invId = '';
let otherInv = '';

async function ops(u: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username: u, displayName: u, password: 'Ops-harbour-2026', roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username: u, password: 'Ops-harbour-2026' });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}
async function usageIn(agent: Agent, P: string) {
  const atv = (await agent.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  const unit = (await agent.post('/v1/assets').set(json).send({ assetTypeId: atv })).body.id;
  const at = new Date(`${P}-08T10:00:00+07:00`).toISOString();
  const c = (await agent.post('/v1/customers').set(json).send({ fullName: 'S' })).body.id;
  const r = await agent.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, startAt: at, items: [{ assetId: unit }] });
  await releaseRental(agent, r.body.id, at);
}

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}o`);
  staff = await addStaff(app, owner, `sp.${s}`);
  sup = await ops(`sp8.${s}`, ['support']);
  bill = await ops(`bl8.${s}`, ['billing']);
  pay = await ops(`py8.${s}`, ['payments', 'support']);
  const d = new Date();
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 6, 1));
  const P = `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
  await usageIn(owner, P);
  await usageIn(other, P);
  const pv = await bill.get(`/v1/ops/billing/periods/${P}/preview`);
  await bill.post(`/v1/ops/billing/periods/${P}/issue`).set(json).send({ confirm: periodLabel(P), fingerprint: pv.body.fingerprint });
  const ids = async (a: Agent) => (await a.get('/v1/billing/invoices')).body.rows[0].id as string;
  invId = await ids(owner);
  otherInv = await ids(other);
});
afterAll(async () => {
  await pdb.$client.end();
  await app.close();
});

describe('SUP-01 ร้าน', () => {
  it('ช่องทางติดต่อ (ไม่ต้องเข้าระบบ) = LINE + เวลา', async () => {
    expect((await request(app.getHttpServer()).get('/v1/support/contact')).body).toEqual({ line: '@rental-help', hours: '08:30–20:00' });
  });
  it('พนักงานเปิดเรื่องได้ เห็นเฉพาะของตัวเอง · เจ้าของเห็นทั้งร้าน · ร้านอื่นไม่เห็น · สั้นเกินไม่ได้', async () => {
    expect((await staff.post('/v1/support/cases').set(json).send({ topic: 'usage', body: 'สั้น' })).status).toBe(400);
    const c = await staff.post('/v1/support/cases').set(json).send({ topic: 'usage', body: 'สแกน QR แล้วไม่ขึ้นรถ ลองหลายครั้งแล้ว' });
    expect(c.status).toBe(201);
    expect(c.body.number).toMatch(/^SR-\d{4,}$/);
    const o = await owner.post('/v1/support/cases').set(json).send({ topic: 'account', body: 'อยากเพิ่มผู้จัดการอีกคน ทำอย่างไร' });
    expect((await staff.get('/v1/support/cases')).body.rows.map((r: { id: string }) => r.id)).toEqual([c.body.id]);
    expect((await owner.get('/v1/support/cases')).body.rows.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([c.body.id, o.body.id]));
    expect((await other.get(`/v1/support/cases/${c.body.id}`)).status).toBe(404);
  });
});

describe('BIL-04 โต้แย้งยอด', () => {
  it('พนักงานโต้แย้งไม่ได้ · เกินยอดบิลไม่ได้ · บิลร้านอื่นไม่ได้ · ยอดที่โต้แย้งไม่นับค้าง', async () => {
    const body = { topic: 'billing_dispute', body: 'กดปล่อยซ้ำ รถคันเดียวขึ้นสองสัญญา', invoiceId: invId, amount: 600 };
    expect((await staff.post('/v1/support/cases').set(json).send(body)).status).toBe(403);
    expect((await owner.post('/v1/support/cases').set(json).send({ ...body, amount: 999_999 })).body.error).toBe('dispute_over_total');
    expect((await owner.post('/v1/support/cases').set(json).send({ ...body, invoiceId: otherInv })).status).toBe(404);
    const d = await owner.post('/v1/support/cases').set(json).send(body);
    expect(d.status).toBe(201);
    const ar = await bill.get('/v1/ops/receivables');
    expect(ar.body.rows.find((r: { id: string }) => r.id === invId)).toMatchObject({ remaining: 600, disputed: 600 });
  });
});

describe('PLT-05 ทีมงาน', () => {
  it('ซัพพอร์ตเห็นทุกเรื่อง · ออกบิลเห็นเฉพาะเรื่องบิล', async () => {
    const all = (await sup.get('/v1/ops/support')).body.rows as Array<{ topic: string; shop: string }>;
    expect(all.some((r) => r.topic === 'usage')).toBe(true);
    const billing = (await bill.get('/v1/ops/support')).body.rows as Array<{ topic: string }>;
    expect(billing.length).toBeGreaterThan(0);
    expect(billing.every((r) => ['billing', 'billing_dispute'].includes(r.topic))).toBe(true);
  });

  it('ตอบ → ร้านเห็นคำตอบ + สถานะ "ตอบแล้ว" · ร้านตอบกลับ → กำลังดำเนินการ · ปิดแล้วตอบไม่ได้', async () => {
    const mine = (await staff.get('/v1/support/cases')).body.rows[0];
    const r = await sup.post(`/v1/ops/support/${mine.id}`).set(json).send({ body: 'ลองล้างแคชแอปแล้วเปิดใหม่ครับ', assignSelf: true });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'answered', assignee: `sp8.${s}` });
    const d = await staff.get(`/v1/support/cases/${mine.id}`);
    expect(d.body.status).toBe('answered');
    expect(d.body.messages.at(-1)).toMatchObject({ from: 'operator', author: 'ทีมผู้ให้บริการ', body: 'ลองล้างแคชแอปแล้วเปิดใหม่ครับ' });
    expect((await staff.post(`/v1/support/cases/${mine.id}/messages`).set(json).send({ body: 'ได้แล้วครับ ขอบคุณ' })).body.status).toBe('in_progress');
    expect((await staff.post(`/v1/support/cases/${mine.id}/close`).set(nobody)).status).toBe(200);
    expect((await staff.post(`/v1/support/cases/${mine.id}/messages`).set(json).send({ body: 'อีกเรื่อง' })).status).toBe(409);
    expect((await sup.post(`/v1/ops/support/${mine.id}`).set(json).send({ body: 'x' })).status).toBe(409);
  });

  it('ตัดสินข้อโต้แย้งต้องมีเหตุผล · ตัดสินแล้วไม่นับเป็นยอดโต้แย้ง', async () => {
    const dispute = ((await bill.get('/v1/ops/support')).body.rows as Array<{ id: string; topic: string; invoiceId: string }>).find((r) => r.topic === 'billing_dispute' && r.invoiceId === invId)!;
    expect((await bill.post(`/v1/ops/support/${dispute.id}`).set(json).send({ resolution: 'accepted' })).status).toBe(400);
    // ตัดสิน = งานฝั่งบิล · ตรวจรับชำระ/ซัพพอร์ตตอบได้ แต่ตัดสินไม่ได้
    expect((await pay.post(`/v1/ops/support/${dispute.id}`).set(json).send({ resolution: 'rejected', body: 'ไม่ใช่หน้าที่' })).status).toBe(403);
    const ok = await bill.post(`/v1/ops/support/${dispute.id}`).set(json).send({ resolution: 'accepted', body: 'ตรวจแล้ว จะปรับลด 6 บาทในบิลถัดไป' });
    expect(ok.body.resolution).toBe('accepted');
    const ar = await bill.get('/v1/ops/receivables');
    expect(ar.body.rows.find((r: { id: string }) => r.id === invId)).toMatchObject({ disputed: 0 });
    const shopView = await owner.get(`/v1/support/cases/${dispute.id}`);
    expect(shopView.body).toMatchObject({ resolution: 'accepted', status: 'answered' });
  });
});
void sql;
