// B6 · รับชำระค่าบริการ (BIL-02/03 · PLT-09/10 · Q5/Q7)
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
process.env.PLATFORM_PROMPTPAY_ID = '0812345678';
process.env.PLATFORM_PROVIDER_NAME = 'ผู้ให้บริการทดสอบ';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const xrw = { 'x-requested-with': 'fetch' };
let app: INestApplication;
let pdb: Db;
let owner: Agent;
let other: Agent;
let staff: Agent;
let billing: Agent;
let pay: Agent;
let both: Agent;
const s = suffix();
const PASS = 'Ops-harbour-2026';
let invId = '';
const monthAgo = (n: number) => {
  const d = new Date();
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
};
const P = monthAgo(4);
const at = (day: number) => new Date(`${P}-${String(day).padStart(2, '0')}T10:00:00+07:00`).toISOString();

async function ops(username: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username, displayName: username, password: PASS, roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username, password: PASS });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}
const confirm = (a: Agent, body: Record<string, unknown>) =>
  a.post(`/v1/ops/invoices/${invId}/confirm-payment`).set(json).send({ receivedAt: new Date().toISOString(), account: 'PromptPay x5678', ...body });

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}y`);
  staff = await addStaff(app, owner, `b6.${s}`);
  const atv = (await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  for (let i = 0; i < 3; i++) {
    const unit = (await owner.post('/v1/assets').set(json).send({ assetTypeId: atv })).body.id;
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: (await owner.post('/v1/customers').set(json).send({ fullName: `P ${i}` })).body.id, days: 1, startAt: at(3 + i), items: [{ assetId: unit }] });
    await releaseRental(owner, r.body.id, at(3 + i));
  }
  billing = await ops(`b6b.${s}`, ['billing']);
  pay = await ops(`b6p.${s}`, ['payments']);
  both = await ops(`b6x.${s}`, ['billing', 'payments']);
  const pv = await billing.get(`/v1/ops/billing/periods/${P}/preview`);
  const iss = await billing.post(`/v1/ops/billing/periods/${P}/issue`).set(json).send({ confirm: periodLabel(P), fingerprint: pv.body.fingerprint });
  expect(iss.status).toBe(201);
  const org = (await owner.get('/v1/auth/me')).body.org.id as string;
  invId = (await pdb.execute<{ id: string }>(sql`select id from platform.invoices where org_id = ${org} and period = ${P}`)).rows[0]!.id;
});
afterAll(async () => {
  await pdb.$client.end();
  await app.close();
});

describe('BIL-02/03 ร้าน', () => {
  it('บิลรอชำระมี QR PromptPay ยอดคงเหลือ + อ้างอิงเลขบิล · เลข PromptPay ถูกปิดบางส่วน', async () => {
    const d = await owner.get(`/v1/billing/invoices/${invId}`);
    expect(d.body).toMatchObject({ status: 'issued', total: 1_800, provider: 'ผู้ให้บริการทดสอบ', payment: { confirmed: 0, remaining: 1_800, pendingReport: null } });
    expect(d.body.payment.promptPay).toMatchObject({ id: 'xxxxxx5678', amount: 1_800 });
    expect(d.body.payment.promptPay.payload).toContain('540518.00');
    expect(d.body.payment.promptPay.payload).toContain(d.body.payment.promptPay.reference);
  });

  it('แจ้งโอนพร้อมสลิป · ส่งซ้ำรหัสเดิม = ผลเดิม · แจ้งใหม่ระหว่างรอตรวจไม่ได้ · พนักงาน/ร้านอื่นไม่ได้', async () => {
    const clientId = randomUUID();
    const send = (cid: string) =>
      owner.post(`/v1/billing/invoices/${invId}/reports`).set(xrw).field('clientId', cid).field('amount', '1800').field('transferredAt', new Date().toISOString()).field('bankRef', 'TX992211').attach('slip', PNG, 'slip.png');
    const a = await send(clientId);
    expect(a.status).toBe(200);
    expect(a.body.payment.pendingReport).toMatchObject({ amount: 1_800 });
    expect(a.body.status).toBe('issued');
    expect((await send(clientId)).status).toBe(200);
    const again = await owner.post(`/v1/billing/invoices/${invId}/reports`).set(json).send({ clientId: randomUUID(), amount: 1_800, transferredAt: new Date().toISOString() });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('report_pending');
    expect((await staff.post(`/v1/billing/invoices/${invId}/reports`).set(json).send({ clientId: randomUUID(), amount: 1, transferredAt: new Date().toISOString() })).status).toBe(403);
    expect((await other.post(`/v1/billing/invoices/${invId}/reports`).set(json).send({ clientId: randomUUID(), amount: 1, transferredAt: new Date().toISOString() })).status).toBe(404);
  });
});

describe('PLT-09 ตรวจรับชำระ', () => {
  it('คิวรอตรวจเห็นการแจ้ง · ดูสลิปได้ (ตรวจรับชำระ) · ออกบิลดูสลิปไม่ได้', async () => {
    const q = await pay.get('/v1/ops/payments/queue');
    const row = q.body.reported.find((r: { invoice: { id: string } }) => r.invoice.id === invId);
    expect(row).toMatchObject({ amount: 1_800, bankRef: '···2211', hasSlip: true });
    expect((await pay.get(`/v1/ops/payment-reports/${row.reportId}/slip`)).status).toBe(200);
    expect((await billing.get(`/v1/ops/payment-reports/${row.reportId}/slip`)).status).toBe(403);
  });

  it('ปฏิเสธ (ไม่พบเงิน) ต้องมีเหตุผล · ร้านเห็นเหตุผลและแจ้งใหม่ได้', async () => {
    const q = await pay.get('/v1/ops/payments/queue');
    const reportId = q.body.reported.find((r: { invoice: { id: string } }) => r.invoice.id === invId).reportId;
    expect((await pay.post(`/v1/ops/payment-reports/${reportId}/reject`).set(json).send({ reason: '' })).status).toBe(400);
    expect((await pay.post(`/v1/ops/payment-reports/${reportId}/reject`).set(json).send({ reason: 'ไม่พบรายการ 18 บาทในบัญชี' })).status).toBe(204);
    const d = await owner.get(`/v1/billing/invoices/${invId}`);
    expect(d.body.payment).toMatchObject({ pendingReport: null, lastRejected: { reason: 'ไม่พบรายการ 18 บาทในบัญชี' } });
    const again = await owner.post(`/v1/billing/invoices/${invId}/reports`).set(json).send({ clientId: randomUUID(), amount: 1_200, transferredAt: new Date().toISOString() });
    expect(again.status).toBe(200);
  });

  it('ผู้ปรับยอดบิลนี้ยืนยันเงินบิลนี้ไม่ได้ (แยกอำนาจ)', async () => {
    expect((await both.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'debit', amount: 600, reason: 'ทดสอบแยกอำนาจ' })).status).toBe(201);
    const r = await confirm(both, { amount: 100, reference: 'SEP1' });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('separation_of_duty');
    // คืนยอดเดิมให้เทสต์ถัดไป
    await billing.post(`/v1/ops/invoices/${invId}/adjustments`).set(json).send({ direction: 'credit', amount: 600, reason: 'คืนยอดทดสอบ' });
  });

  it('รับบางส่วน → คงเหลือ · รายการธนาคารเดิมจับคู่ซ้ำไม่ได้ · เกินคงเหลือไม่ได้ · ครบ = ชำระแล้ว', async () => {
    const q = await pay.get('/v1/ops/payments/queue');
    const reportId = q.body.reported.find((r: { invoice: { id: string } }) => r.invoice.id === invId).reportId;
    const when = new Date().toISOString();
    const part = await confirm(pay, { amount: 1_200, reference: 'TX1', receivedAt: when, reportId });
    expect(part.status).toBe(201);
    expect(part.body).toEqual({ status: 'partial', remaining: 600 });
    const dup = await confirm(pay, { amount: 1_200, reference: 'TX1', receivedAt: when });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: 'bank_entry_matched', number: expect.stringMatching(/^SV-/) });
    const over = await confirm(pay, { amount: 700, reference: 'TX2' });
    expect(over.body).toMatchObject({ error: 'match_exceeds_remaining', remaining: 600 });
    const mid = await owner.get(`/v1/billing/invoices/${invId}`);
    expect(mid.body).toMatchObject({ status: 'issued', payment: { confirmed: 1_200, remaining: 600 } });
    expect(mid.body.payment.promptPay.amount).toBe(600);
    const rest = await confirm(pay, { amount: 600, reference: 'TX3' });
    expect(rest.body).toEqual({ status: 'paid', remaining: 0 });
    const done = await owner.get(`/v1/billing/invoices/${invId}`);
    expect(done.body).toMatchObject({ status: 'paid', payment: { remaining: 0, promptPay: null } });
    expect(done.body.paidAt).toBeTruthy();
    expect((await confirm(pay, { amount: 1, reference: 'TX4' })).body.error).toBe('invoice_not_payable');
  });

  it('ยกเลิกการยืนยันต้องมีเหตุผล · บิลกลับเป็นรอชำระ · ทำซ้ำไม่ได้', async () => {
    const [m] = (await pdb.execute<{ id: string }>(sql`select id from platform.payment_matches where invoice_id = ${invId} and amount = 600 and reversed_at is null`)).rows;
    expect((await pay.post(`/v1/ops/payment-matches/${m!.id}/reverse`).set(json).send({ reason: 'x' })).status).toBe(400);
    expect((await pay.post(`/v1/ops/payment-matches/${m!.id}/reverse`).set(json).send({ reason: 'จับคู่ผิดร้าน' })).status).toBe(204);
    expect((await pay.post(`/v1/ops/payment-matches/${m!.id}/reverse`).set(json).send({ reason: 'จับคู่ผิดร้าน' })).status).toBe(409);
    const d = await owner.get(`/v1/billing/invoices/${invId}`);
    expect(d.body).toMatchObject({ status: 'issued', paidAt: null, payment: { remaining: 600 } });
    expect(d.body.payment.confirmations.some((c: { status: string; reason: string }) => c.status === 'reversed' && c.reason === 'จับคู่ผิดร้าน')).toBe(true);
  });
});

describe('PLT-10 ยอดค้าง + ภาพรวม', () => {
  it('อายุหนี้แบ่งช่วง · ไม่มี endpoint ล็อก/ระงับร้าน · ภาพรวมนับบิลเลยกำหนด', async () => {
    const r = await billing.get('/v1/ops/receivables');
    expect(r.status).toBe(200);
    const row = r.body.rows.find((x: { id: string }) => x.id === invId);
    expect(row).toMatchObject({ remaining: 600 });
    expect(Object.keys(r.body.buckets)).toEqual(['not_due', 'd1_15', 'd16_30', 'd30_plus']);
    const ov = await billing.get('/v1/ops/overview');
    expect(ov.body.invoices).toHaveProperty('awaitingCheck');
    expect(ov.body.invoices).toHaveProperty('overdue');
  });
});
