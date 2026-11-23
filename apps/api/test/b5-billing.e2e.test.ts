// B5 · บิลค่าระบบ (PLT-07/08 · BIL-01/02 · Q5/Q6)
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

let app: INestApplication;
let pdb: Db;
let owner: Agent;
let other: Agent;
let staff: Agent;
let billing: Agent;
let support: Agent;
const s = suffix();
const PASS = 'Ops-harbour-2026';
const units: string[] = [];

// เดือนที่ปิดนับแล้วแน่นอน: 2 และ 3 เดือนก่อน (เขตเวลา Asia/Bangkok)
const monthAgo = (n: number) => {
  const d = new Date();
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
};
const P1 = monthAgo(3);
const P2 = monthAgo(2);
const inPeriod = (p: string, day: number, hourBkk = 10) => new Date(`${p}-${String(day).padStart(2, '0')}T${String(hourBkk).padStart(2, '0')}:00:00+07:00`).toISOString();

async function ops(username: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username, displayName: username, password: PASS, roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username, password: PASS });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}
/** สัญญารถ 1 คัน เริ่มและปล่อยย้อนหลังในเดือนที่กำหนด (เจ้าของลงย้อนหลังได้) */
async function releasedIn(by: Agent, unit: string, at: string) {
  const r = await by.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: (await by.post('/v1/customers').set(json).send({ fullName: `B ${randomUUID().slice(0, 5)}` })).body.id, days: 1, startAt: at, items: [{ assetId: unit }] });
  expect(r.status).toBe(201);
  await releaseRental(by, r.body.id, at);
  await by.post(`/v1/rentals/${r.body.id}/return`).set(json).send({ returnedAt: new Date(new Date(at).getTime() + 3_600_000).toISOString() });
  return r.body.id as string;
}
async function orgIdOf(agent: Agent) {
  return (await agent.get('/v1/auth/me')).body.org.id as string;
}
const preview = (a: Agent, p: string) => a.get(`/v1/ops/billing/periods/${p}/preview`);
const issue = async (a: Agent, p: string) => {
  const pv = await preview(a, p);
  return a.post(`/v1/ops/billing/periods/${p}/issue`).set(json).send({ confirm: periodLabel(p), fingerprint: pv.body.fingerprint });
};

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}x`);
  staff = await addStaff(app, owner, `b5.${s}`);
  const atv = (await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  for (let i = 0; i < 3; i++) units.push((await owner.post('/v1/assets').set(json).send({ assetTypeId: atv })).body.id);
  await releasedIn(owner, units[0]!, inPeriod(P1, 5));
  await releasedIn(owner, units[1]!, inPeriod(P1, 6));
  billing = await ops(`bil.${s}`, ['billing']);
  support = await ops(`sup5.${s}`, ['support']);
});
afterAll(async () => {
  await pdb.$client.end();
  await app.close();
});

describe('PLT-07 ออกบิล', () => {
  it('ตรวจก่อนออก: ร้านนี้ ปล่อย 2 คัน = 12 บาท · ฝ่ายซัพพอร์ตดู/ออกไม่ได้', async () => {
    const pv = await preview(billing, P1);
    expect(pv.status).toBe(200);
    const org = await orgIdOf(owner);
    const row = pv.body.shops.find((x: { orgId: string }) => x.orgId === org);
    expect(row).toMatchObject({ eligible: true, invoice: null, releases: 2, reversals: 0, late: 0, total: 1_200, events: 2 });
    expect(pv.body.label).toBe(periodLabel(P1));
    expect((await preview(support, P1)).status).toBe(403);
  });

  it('ต้องพิมพ์ชื่อเดือนให้ตรง · ยอดเปลี่ยนหลังตรวจ = ให้ตรวจใหม่', async () => {
    const pv = await preview(billing, P1);
    const bad = await billing.post(`/v1/ops/billing/periods/${P1}/issue`).set(json).send({ confirm: 'ผิด', fingerprint: pv.body.fingerprint });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('confirm_mismatch');
    await releasedIn(owner, units[2]!, inPeriod(P1, 20));
    const stale = await billing.post(`/v1/ops/billing/periods/${P1}/issue`).set(json).send({ confirm: periodLabel(P1), fingerprint: pv.body.fingerprint });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('preview_stale');
  });

  it('ออกบิล: ร้านละใบ · ยอดตรึง · กดพร้อมกันสองครั้งได้ชุดเดียว', async () => {
    const org = await orgIdOf(owner);
    const pv = await preview(billing, P1);
    const send = () => billing.post(`/v1/ops/billing/periods/${P1}/issue`).set(json).send({ confirm: periodLabel(P1), fingerprint: pv.body.fingerprint });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(a.body.created + b.body.created).toBeGreaterThanOrEqual(1);
    const [n] = (await pdb.execute<{ n: number }>(sql`select count(*)::int as n from platform.invoices where org_id = ${org} and period = ${P1}`)).rows;
    expect(n!.n).toBe(1);
    const row = (await preview(billing, P1)).body.shops.find((x: { orgId: string }) => x.orgId === org);
    expect(row.invoice).toMatchObject({ total: 1_800, status: 'issued' });
    expect(row.invoice.number).toMatch(new RegExp(`^SV-${Number(P1.slice(0, 4)) + 543}-${P1.slice(5)}-\\d{4}$`));
    // ร้านที่ไม่มีการเช่าเดือนนั้น = ไม่มีบิล
    const otherOrg = await orgIdOf(other);
    const [none] = (await pdb.execute<{ n: number }>(sql`select count(*)::int as n from platform.invoices where org_id = ${otherOrg}`)).rows;
    expect(none!.n).toBe(0);
  });

  it('รายการที่มาช้า (เดือนที่ออกบิลแล้ว) → บรรทัดย้อนหลังในบิลเดือนถัดไป · บิลเดิมไม่เปลี่ยน', async () => {
    const org = await orgIdOf(owner);
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: (await owner.post('/v1/customers').set(json).send({ fullName: 'Late' })).body.id, days: 1, startAt: inPeriod(P1, 25), items: [{ assetId: units[0] }] });
    await releaseRental(owner, r.body.id, inPeriod(P1, 25));
    const before = (await preview(billing, P1)).body.shops.find((x: { orgId: string }) => x.orgId === org);
    expect(before.invoice.total).toBe(1_800);
    const next = await issue(billing, P2);
    expect(next.status).toBe(201);
    const inv = (await pdb.execute<{ id: string; total: string }>(sql`select id, total from platform.invoices where org_id = ${org} and period = ${P2}`)).rows[0]!;
    expect(Number(inv.total)).toBe(600);
    const d = await billing.get(`/v1/ops/invoices/${inv.id}`);
    expect(d.body.lines).toEqual([expect.objectContaining({ kind: 'late', quantity: 1, amount: 600 })]);
    expect(d.body.usage[0]).toMatchObject({ late: true, assetCode: expect.stringMatching(/^A-/) });
  });
});

describe('PLT-08 ปรับยอด', () => {
  let invId = '';
  beforeAll(async () => {
    const org = await orgIdOf(owner);
    invId = (await pdb.execute<{ id: string }>(sql`select id from platform.invoices where org_id = ${org} and period = ${P1}`)).rows[0]!.id;
  });

  it('บิลยังไม่ชำระ: ลดยอดเป็นบรรทัดแยกพร้อมเหตุผล · ยอดรวมเปลี่ยน · ลดเกินยอดไม่ได้', async () => {
    const r = await billing.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'credit', amount: 600, reason: 'ปล่อยซ้ำ คันเดียว', reference: 'SR-0015' });
    expect(r.status).toBe(201);
    expect(r.body.applied).toBe('this');
    expect(r.body.invoice.total).toBe(1_200);
    expect(r.body.invoice.lines.at(-1)).toMatchObject({ kind: 'adjustment', amount: -600, reason: 'ปล่อยซ้ำ คันเดียว', reference: 'SR-0015' });
    const over = await billing.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'credit', amount: 999_999, reason: 'ทดสอบ' });
    expect(over.status).toBe(409);
    expect((await billing.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'credit', amount: 100, reason: '' })).status).toBe(400);
    expect((await support.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'credit', amount: 100, reason: 'xxx' })).status).toBe(403);
  });

  it('ประวัติสถานะของบิลมีการออกบิลและปรับยอด', async () => {
    const d = await billing.get(`/v1/ops/invoices/${invId}`);
    expect(d.body.history.map((h: { action: string }) => h.action)).toEqual(['invoice.issued', 'invoice.adjust']);
  });
});

describe('BIL-01/02 ร้านเห็นบิลของตัวเอง', () => {
  it('เจ้าของเห็นรายการบิล + บรรทัด · ไม่มีชื่อลูกค้า · พนักงานไม่เห็น · ร้านอื่นไม่เห็น', async () => {
    const list = await owner.get('/v1/billing/invoices');
    expect(list.status).toBe(200);
    expect(list.body.rows.map((r: { period: string }) => r.period)).toEqual([P2, P1]);
    const inv = list.body.rows.find((r: { period: string }) => r.period === P1);
    const d = await owner.get(`/v1/billing/invoices/${inv.id}`);
    expect(d.body).toMatchObject({ total: 1_200, status: 'issued', usageCount: 3 });
    expect(d.body.lines.map((l: { kind: string }) => l.kind)).toEqual(['release', 'adjustment']);
    expect(JSON.stringify(d.body)).not.toMatch(/customer|fullName|passport/i);
    expect((await staff.get('/v1/billing/invoices')).status).toBe(403);
    expect((await other.get('/v1/billing/invoices')).body.rows).toEqual([]);
    expect((await other.get(`/v1/billing/invoices/${inv.id}`)).status).toBe(404);
    const csv = await owner.get(`/v1/billing/invoices/${inv.id}/usage.csv`);
    expect(csv.status).toBe(200);
    expect(csv.text.trim().split(/\r\n/)).toHaveLength(4);
  });

  it('ร้านแก้บิล/ข้อมูลบิลไม่ได้ (ไม่มีสิทธิ์ตาราง platform)', async () => {
    const appDb = createDb(process.env.DATABASE_APP_URL!, 1);
    try {
      await expect(appDb.execute(sql`update platform.invoices set total = 0`)).rejects.toThrow();
    } finally {
      await appDb.$client.end();
    }
  });
});
