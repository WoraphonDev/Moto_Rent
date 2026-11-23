// B10 · ผลตรวจอิสระ (Codex B4–B9 @089fb64) · สถานการณ์ตามที่รายงาน → ต้องไม่เกิดอีก
// #4 ยกเลิกหลายสัญญาจากบิลลดราคาทั้งบิล คืนเกินเงินที่จ่าย · #5 ยืนยันเงินแล้วปรับยอดบิลเดียวกัน · #6 ลดยอดแล้วสถานะไม่ตรง
// #7 พนักงานคืนเงินกรณียกเลิกภายใน 15 นาที · #8 ผู้จัดการแจ้งโอน/โต้แย้ง · #9 ส่งอีเมลไม่ได้แล้วลิงก์หาย · #11 ยอดโต้แย้งยังถูกเตือน · #13 audit เปลี่ยนอีเมล
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { CONFIG, type Config } from '../src/config.js';
import nodemailer from 'nodemailer';
import { DEV_MAIL_KEY, Mailer, smtpUrlWithTimeouts } from '../src/mail/mailer.js';
import { NotifyService } from '../src/notify/notify.service.js';
import { createOperator } from '../src/ops/operators.js';
import { periodLabel } from '../src/ops/ops-billing.controller.js';
import { addStaff, json, nobody, releaseRental, signupShop, startApp, suffix, totpSecretOf, type Agent } from './helpers.js';

let app: INestApplication;
let pdb: Db;
let ownerDb: Db;
let valkey: Redis;
let owner: Agent;
let staff: Agent;
let manager: Agent;
let billing: Agent;
let payments: Agent;
let both: Agent;
const s = suffix();
const PASS = 'Ops-harbour-2026';
const ids = {} as Record<'atv' | 'gear' | 'gearM', string>;
let invId = '';

const monthAgo = (n: number) => {
  const d = new Date();
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
};
const P = monthAgo(8);

async function ops(username: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username, displayName: username, password: PASS, roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username, password: PASS });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}
async function addManager(username: string): Promise<Agent> {
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: username, role: 'manager' });
  const m = request.agent(app.getHttpServer());
  await m.post(`/v1/invitations/${String(inv.body.url).split('/').pop()}/accept`).set(json).send({ password: 'Manager-lagoon-88' });
  const login = await m.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Manager-lagoon-88' });
  await owner.post(`/v1/devices/${login.body.deviceId}/approve`).set(json).send({ code: login.body.approvalCode });
  await m.get('/v1/auth/pending');
  return m;
}
async function customer(name: string) {
  return (await owner.post('/v1/customers').set(json).send({ fullName: `${name} ${s}` })).body.id as string;
}
async function mailTo(to: string, subjectPart: string) {
  for (let i = 0; i < 20; i++) {
    const all = (await valkey.lrange(DEV_MAIL_KEY, 0, 199)).map((x) => JSON.parse(x) as { to: string; subject: string; text: string });
    const m = all.find((x) => x.to === to && x.subject.includes(subjectPart));
    if (m) return m;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}
/** รอจน connection pid กำลังรอล็อกใน PostgreSQL (สูงสุด 5 วิ) · ไม่ถึง = เทสต์ไม่ได้ทดสอบการแข่งกันจริง → ล้ม */
async function waitForLockWait(watcher: Db, pid: number) {
  for (let i = 0; i < 100; i++) {
    const [w] = (await watcher.execute<{ t: string | null }>(sql`select wait_event_type as t from pg_stat_activity where pid = ${pid}`)).rows;
    if (w?.t === 'Lock') return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`connection ${pid} never waited on a lock: the race was not exercised`);
}
type RaceTx = Parameters<Parameters<Db['transaction']>[0]>[0];
const withTimeout = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);
/**
 * แข่งกันจริงสองการเชื่อมต่อ (ไม่ใช้ pool ร่วมกับเทสต์อื่น):
 * holder ทำ before ในธุรกรรมแล้วถือล็อกค้าง → contender เริ่ม (ธุรกรรมของตัวเอง) → ยืนยันว่า contender รอล็อกจริง
 * → ปล่อย holder ทำ after แล้ว commit → คืนผลของ contender
 * ทุกทางออก (รวมตอนล้ม) ปล่อย gate · รอทั้งสองฝั่งจบ · แล้วค่อยปิด pool · ทุกการรอมีเพดาน (lock_timeout + timeout)
 */
async function lockRace<T>(before: (tx: RaceTx) => Promise<unknown>, after: (tx: RaceTx) => Promise<unknown>, contender: (tx: RaceTx) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_OWNER_URL!;
  const holderDb = createDb(url, 1);
  const contDb = createDb(url, 1);
  const watcher = createDb(url, 1);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((res) => (release = res));
  let held: () => void = () => undefined;
  const holding = new Promise<void>((res) => (held = res));
  const holderTx = holderDb.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '10s'`);
    await before(tx);
    held();
    await withTimeout(gate, 15_000, 'race gate');
    await after(tx);
  });
  holderTx.catch(() => undefined);
  let contP: Promise<T> | null = null;
  try {
    // holder ล้มก่อนถือล็อก = ล้มทันที (ไม่ค้างรอ)
    await withTimeout(Promise.race([holding, holderTx.then(() => Promise.reject(new Error('holder finished without holding')))]), 5_000, 'holder handshake');
    const pid = (await contDb.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]!.pid;
    contP = contDb.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '10s'`);
      return contender(tx);
    });
    contP.catch(() => undefined);
    await waitForLockWait(watcher, pid);
    release();
    await holderTx;
    return await withTimeout(contP, 15_000, 'contender');
  } finally {
    release();
    await Promise.allSettled([holderTx, contP ?? Promise.resolve()]);
    await Promise.allSettled([holderDb.$client.end(), contDb.$client.end(), watcher.$client.end()]);
  }
}
const tokenIn = (text: string, path: string) => new RegExp(`${path}/([A-Za-z0-9_-]{20,})`).exec(text)?.[1] ?? null;
const confirmPay = (a: Agent, amount: number) =>
  a.post(`/v1/ops/invoices/${invId}/confirm-payment`).set(json).send({ receivedAt: new Date().toISOString(), account: 'PromptPay x5678', amount, reference: randomUUID().slice(0, 8) });
const adjust = (a: Agent, id: string, amount: number, direction: 'credit' | 'debit' = 'credit') =>
  a.post(`/v1/ops/invoices/${id}/adjustments`).set(json).send({ direction, amount, reason: 'ทดสอบปรับยอด' });

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  ownerDb = createDb(process.env.DATABASE_OWNER_URL!, 1);
  valkey = new Redis(process.env.VALKEY_URL!);
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `cx.${s}`);
  manager = await addManager(`cxm.${s}`);
  ids.atv = (await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  ids.gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 10_000 })).body.id;
  ids.gearM = (await owner.post(`/v1/asset-types/${ids.gear}/variants`).set(json).send({ label: 'M', quantity: 20 })).body.id;
  billing = await ops(`cxb.${s}`, ['billing']);
  payments = await ops(`cxp.${s}`, ['payments']);
  both = await ops(`cxx.${s}`, ['billing', 'payments']);
  // บิลค่าบริการของร้านนี้: ปล่อยรถ 3 คันในเดือน P = 1,800 สตางค์
  for (let i = 0; i < 3; i++) {
    const unit = (await owner.post('/v1/assets').set(json).send({ assetTypeId: ids.atv })).body.id;
    const at = new Date(`${P}-${String(5 + i).padStart(2, '0')}T10:00:00+07:00`).toISOString();
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: await customer(`U${i}`), days: 1, startAt: at, items: [{ assetId: unit }] });
    await releaseRental(owner, r.body.id, at);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const pv = await billing.get(`/v1/ops/billing/periods/${P}/preview`);
    const r = await billing.post(`/v1/ops/billing/periods/${P}/issue`).set(json).send({ confirm: periodLabel(P), fingerprint: pv.body.fingerprint });
    if (r.status !== 409) break; // รายการเดือนเดียวกันจากเทสต์อื่น → ตรวจใหม่
  }
  invId = ((await owner.get('/v1/billing/invoices')).body.rows as Array<{ id: string; period: string }>).find((x) => x.period === P)!.id;
});
afterAll(async () => {
  vi.restoreAllMocks();
  await valkey.quit();
  await ownerDb.$client.end();
  await pdb.$client.end();
  await app.close();
});

describe('#4 ยกเลิกหลายสัญญาจากบิลที่ลดราคาทั้งบิล', () => {
  it('สองสัญญา 100+100 ลดทั้งบิล 100 จ่าย 100 → ยกเลิกทั้งสอง คืนรวมไม่เกิน 100', async () => {
    const c = await customer('Pool');
    const mk = async () => (await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] })).body;
    const r1 = await mk();
    const r2 = await mk();
    expect(r2.billId).toBe(r1.billId); // ลูกค้าเดียวกัน = บิลเดียว
    await owner.post(`/v1/bills/${r1.billId}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: 10_000, reason: 'ลูกค้าประจำ' });
    const pay = await owner.post(`/v1/bills/${r1.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] });
    expect(pay.body.status).toBe('paid');
    const a = await owner.post(`/v1/rentals/${r1.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    const b = await owner.post(`/v1/rentals/${r2.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // สัญญาแรกได้เครดิตเต็มเงินที่บิลรับ (100) · สัญญาที่สองไม่ได้เพิ่ม (เดิมได้อีก 100 = คืนเกิน)
    const credit = (await owner.get(`/v1/bills/${a.body.billId}`)).body;
    expect(credit.refundDue).toBe(10_000);
    expect(b.body.billId).toBe(r1.billId);
    // ถึงจะคืนครบแล้ว ก็คืนเพิ่มจากบิลเดิมไม่ได้อีก
    const lines = (await ownerDb.execute<{ n: string }>(sql`select coalesce(-sum(amount), 0) as n from bill_lines where source_bill_id = ${r1.billId}`)).rows[0]!;
    expect(Number(lines.n)).toBe(10_000);
  });
});

describe('#7 พนักงานคืนเงินกรณียกเลิกภายใน 15 นาที', () => {
  it('ปล่อยรถ จ่าย แล้วยกเลิกภายใน 15 นาที → พนักงานบันทึกคืนเงินได้ (เดิมได้ refund_owner_or_manager)', async () => {
    const unit = (await owner.post('/v1/assets').set(json).send({ assetTypeId: ids.atv })).body.id;
    const r = await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: await customer('Grace'), days: 1, items: [{ assetId: unit }] });
    expect(r.status).toBe(201);
    await staff.post(`/v1/bills/${r.body.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 70_000, clientId: randomUUID() }] });
    await releaseRental(staff, r.body.id);
    const c = await staff.post(`/v1/rentals/${r.body.id}/cancel`).set(json).send({ reason: 'รถสตาร์ทไม่ติด' });
    expect(c.status).toBe(200);
    const billId = c.body.billId as string;
    expect((await staff.get(`/v1/bills/${billId}`)).body).toMatchObject({ refundDue: 70_000, staffMayRefund: true });
    const rf = await staff.post(`/v1/bills/${billId}/refunds`).set(json).send({ method: 'cash', amount: 70_000, reason: 'คืนลูกค้า', clientId: randomUUID() });
    expect(rf.status).toBe(200);
  });
});

describe('#8 ผู้จัดการดูบิลค่าบริการได้อย่างเดียว', () => {
  it('แจ้งโอน / โต้แย้ง = 403 · เจ้าของทำได้ · ผู้จัดการยังเปิดดูบิลได้', async () => {
    expect((await manager.get(`/v1/billing/invoices/${invId}`)).status).toBe(200);
    const rep = await manager.post(`/v1/billing/invoices/${invId}/reports`).set(json).send({ clientId: randomUUID(), amount: 600, transferredAt: new Date().toISOString() });
    expect(rep.status).toBe(403);
    const dis = await manager.post('/v1/support/cases').set(json).send({ topic: 'billing_dispute', invoiceId: invId, amount: 600, body: 'ยอดไม่ตรงครับ ช่วยตรวจ' });
    expect(dis.status).toBe(403);
  });
});

describe('#11 ยอดโต้แย้งไม่ถูกเตือน/ไม่นับเลยกำหนด', () => {
  it('โต้แย้งเต็มยอด + เลยกำหนด → หน้าบิลไม่นับเลยกำหนด · ตัวส่งไม่สร้างเตือนบิลนี้', async () => {
    const d = await owner.post('/v1/support/cases').set(json).send({ topic: 'billing_dispute', invoiceId: invId, amount: 1_800, body: 'ยอดไม่ตรงครับ ช่วยตรวจ' });
    expect(d.status).toBe(201);
    const setDue = (iv: string) =>
      ownerDb.transaction(async (tx) => {
        // บิลที่ออกแล้วแก้ไม่ได้ (trigger) · เทสต์เลื่อนวันครบกำหนดตรง ๆ ในธุรกรรมนี้เท่านั้น
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(sql`update platform.invoices set due_at = now() + ${iv}::interval where id = ${invId}`);
      });
    await setDue('-8 days');
    const v = (await owner.get(`/v1/billing/invoices/${invId}`)).body;
    expect(v.payment).toMatchObject({ disputed: 1_800, overdueDays: 0 });
    await app.get(NotifyService).runOnce();
    const ev = (await ownerDb.execute<{ n: number }>(sql`select count(*)::int as n from outbox_events where type = 'platform.invoice' and payload->>'invoiceId' = ${invId} and payload->>'stage' in ('due', 'overdue7')`)).rows[0]!;
    expect(ev.n).toBe(0);
    // ปิดเรื่อง (ไม่ตัดสิน) → กลับมานับ
    await owner.post(`/v1/support/cases/${d.body.id}/close`).set(nobody);
    await setDue('15 days');
  });
});

describe('#5 / #6 ปรับยอดบิลค่าบริการ', () => {
  it('คนที่ยืนยันเงินบิลนี้แล้ว ปรับยอดบิลนี้ไม่ได้ (แม้มีบทบาทออกบิล)', async () => {
    const c = await confirmPay(both, 600);
    expect(c.status).toBe(201);
    const a = await adjust(both, invId, 100);
    expect(a.status).toBe(403);
    expect(a.body.error).toBe('separation_of_duty');
  });

  it('ลดยอดเกินส่วนที่ยังไม่รับเงิน = 409 · ลดพอดีส่วนที่เหลือ → ชำระครบ', async () => {
    // บิล 1,800 รับแล้ว 600 → เหลือ 1,200
    const over = await adjust(billing, invId, 1_300);
    expect(over.status).toBe(409);
    expect(over.body.error).toBe('adjustment_exceeds_remaining');
    const ok = await adjust(billing, invId, 1_200);
    expect([200, 201]).toContain(ok.status);
    expect(ok.body.invoice.status).toBe('paid');
    expect((await owner.get(`/v1/billing/invoices/${invId}`)).body).toMatchObject({ status: 'paid', total: 600 });
  });
});

describe('#9 / #13 เปลี่ยนอีเมล: ส่งลิงก์ยกเลิกไม่ได้ = ไม่เปลี่ยน · สำเร็จ = audit', () => {
  it('อีเมลเดิมส่งไม่ได้ → 503 mail_failed อีเมลยังเดิม ลิงก์ยืนยันยังใช้ได้ · ส่งได้ → เปลี่ยน + audit auth.email_changed', async () => {
    const mail = `own.${s}@example.test`;
    const verify = tokenIn((await mailTo(mail, 'ยืนยันอีเมล'))!.text, '/verify-email')!;
    await request(app.getHttpServer()).post('/v1/auth/email/verify').set(json).send({ token: verify });
    await ownerDb.execute(sql`update user_totp set last_step = null where user_id = (select id from users where username = ${`own.${s}`})`);
    const ch = await owner.post('/v1/auth/email/change').set(json).send({ email: `n2.${s}@example.test`, password: 'Owner-island-2026', code: totpCode(totpSecretOf(owner), currentStep()) });
    expect(ch.status).toBe(200);
    const token = tokenIn((await mailTo(`n2.${s}@example.test`, 'อีเมลใหม่'))!.text, '/email-change')!;
    const spy = vi.spyOn(app.get(Mailer), 'send').mockResolvedValueOnce(false);
    const fail = await request(app.getHttpServer()).post('/v1/auth/email/change/confirm').set(json).send({ token });
    expect(fail.status).toBe(503);
    expect(fail.body.error).toBe('mail_failed');
    expect((await owner.get('/v1/auth/email')).body.masked).toBe('o••@example.test');
    spy.mockRestore();
    const ok = await request(app.getHttpServer()).post('/v1/auth/email/change/confirm').set(json).send({ token });
    expect(ok.status).toBe(200);
    expect((await owner.get('/v1/auth/email')).body.masked).toBe('n••@example.test');
    expect(await mailTo(mail, 'ถูกเปลี่ยน')).not.toBeNull();
    const audit = (await owner.get('/v1/audit?action=auth.email_changed')).body;
    expect(JSON.stringify(audit)).toContain('auth.email_changed');
  });
});

describe('รอบสอง (Codex @cbb8fc1)', () => {
  it('R2-1/R3-1 รายการยกเลิกแบบเดิม (ไม่รู้บิลต้นทาง) นับกับทุกบิลที่จ่ายแล้วของสัญญานั้น → ยกเลิกสัญญาที่สองไม่ได้เครดิตซ้ำ', async () => {
    const c = await customer('Legacy');
    const mk = async () => (await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] })).body;
    const r1 = await mk();
    const r2 = await mk();
    await owner.post(`/v1/bills/${r1.billId}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: 10_000, reason: 'ลูกค้าประจำ' });
    await owner.post(`/v1/bills/${r1.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] });
    const a = await owner.post(`/v1/rentals/${r1.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    // จำลองข้อมูลแบบเดิม (ก่อน 0047): รายการยกเลิกไม่มีบิลต้นทาง
    await ownerDb.execute(sql`update bill_lines set source_bill_id = null, description = 'ยกเลิกสัญญา' where bill_id = ${a.body.billId} and kind = 'cancel'`);
    const b = await owner.post(`/v1/rentals/${r2.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(b.status).toBe(200);
    expect(b.body.billId).toBe(r1.billId); // ไม่ได้เครดิตเพิ่ม
    expect((await owner.get(`/v1/bills/${a.body.billId}`)).body.refundDue).toBe(10_000);
  });

  it('R3-1 แบบเดิมหลายบิลต้นทาง: เครดิตของสัญญา A ที่มาจากสองบิล ไม่เปิดช่องให้สัญญา B คืนจากบิลที่สองอีก', async () => {
    const c = await customer('Multi');
    const ra = (await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] })).body;
    await owner.post(`/v1/bills/${ra.billId}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] }); // S1 จ่ายปิด
    const ext = await owner.post(`/v1/rentals/${ra.id}/extend`).set(json).send({ days: 1, requestId: randomUUID() });
    expect(ext.status).toBeLessThan(300);
    const rb = (await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] })).body;
    const s2 = rb.billId as string;
    expect(s2).not.toBe(ra.billId);
    const s2bill = (await owner.get(`/v1/bills/${s2}`)).body;
    await owner.post(`/v1/bills/${s2}/lines`).set(json).send({ kind: 'discount', description: 'ส่วนลด', amount: s2bill.total - 10_000, reason: 'ลูกค้าประจำ' });
    await owner.post(`/v1/bills/${s2}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] }); // S2 จ่ายปิด 100
    const a = await owner.post(`/v1/rentals/${ra.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(a.status).toBe(200);
    // แบบเดิม: รวมเป็นรายการเดียวไม่มีบิลต้นทาง
    await ownerDb.execute(sql`update bill_lines set source_bill_id = null, description = 'ยกเลิกสัญญา' where bill_id = ${a.body.billId} and rental_id = ${ra.id} and kind = 'cancel'`);
    const given = Number((await ownerDb.execute<{ n: string }>(sql`select coalesce(-sum(amount), 0) as n from bill_lines where bill_id = ${a.body.billId} and kind = 'cancel'`)).rows[0]!.n);
    const b = await owner.post(`/v1/rentals/${rb.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    expect(b.status).toBe(200);
    const after = Number((await ownerDb.execute<{ n: string }>(sql`select coalesce(-sum(amount), 0) as n from bill_lines where bill_id = ${a.body.billId} and kind = 'cancel'`)).rows[0]!.n);
    // เงินที่ลูกค้าจ่ายรวม 200 · เครดิตรวมต้องไม่เกิน 200
    expect(after).toBeLessThanOrEqual(20_000);
    expect(after).toBe(given);
  });

  it('R2-3 ส่งลิงก์กู้บัญชี (ครบ 72 ชม.) ไม่ได้ → คำขอกลับเป็นรอ ลิงก์ที่ออกใช้ไม่ได้ · รอบถัดไปส่งใหม่', async () => {
    const [u] = (await ownerDb.execute<{ id: string }>(sql`select id from users where username = ${`own.${s}`}`)).rows;
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where user_id = ${u!.id} and status in ('open', 'waiting', 'ready')`);
    const [r] = (await ownerDb.execute<{ id: string }>(sql`insert into recovery_requests (user_id, status, mode, wait_until) values (${u!.id}, 'waiting', 'reset_2fa', now() - interval '1 minute') returning id`)).rows;
    const spy = vi.spyOn(app.get(Mailer), 'send').mockResolvedValue(false);
    await app.get(NotifyService).runOnce();
    spy.mockRestore();
    const st1 = (await ownerDb.execute<{ status: string }>(sql`select status from recovery_requests where id = ${r!.id}`)).rows[0]!;
    expect(st1.status).toBe('waiting');
    const dead = (await ownerDb.execute<{ n: number }>(sql`select count(*)::int as n from email_tokens where request_id = ${r!.id} and purpose = 'recovery_ready' and used_at is null`)).rows[0]!;
    expect(dead.n).toBe(0);
    await app.get(NotifyService).runOnce();
    const st2 = (await ownerDb.execute<{ status: string }>(sql`select status from recovery_requests where id = ${r!.id}`)).rows[0]!;
    expect(st2.status).toBe('ready');
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where id = ${r!.id}`);
  });

  it('R3-2 ออกลิงก์แล้วเครื่องดับก่อนยืนยันว่าส่ง → เกิน 5 นาทีรอบถัดไปออกลิงก์ใหม่ส่งใหม่ (ลิงก์เก่าใช้ไม่ได้)', async () => {
    const [u] = (await ownerDb.execute<{ id: string }>(sql`select id from users where username = ${`own.${s}`}`)).rows;
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where user_id = ${u!.id} and status in ('open', 'waiting', 'ready')`);
    // สถานะหลังออกลิงก์แต่ไม่ได้บันทึกว่าส่ง (เหมือนเครื่องดับหลัง recovery_mature)
    const [r] = (await ownerDb.execute<{ id: string }>(sql`insert into recovery_requests (user_id, status, mode, wait_until, link_issued_at) values (${u!.id}, 'ready', 'reset_2fa', now() - interval '1 hour', now() - interval '6 minutes') returning id`)).rows;
    const oldHash = randomUUID().replace(/-/g, '').repeat(2);
    await ownerDb.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${oldHash}, ${r!.id}, now() + interval '20 hours')`);
    const newest = async () => (await valkey.lindex(DEV_MAIL_KEY, 0)) ?? '';
    const before = await newest();
    await app.get(NotifyService).runOnce();
    const st = (await ownerDb.execute<{ status: string; sent: Date | null }>(sql`select status, link_sent_at as sent from recovery_requests where id = ${r!.id}`)).rows[0]!;
    expect(st.status).toBe('ready');
    expect(st.sent).not.toBeNull();
    const sent = await newest();
    expect(sent).not.toBe(before);
    expect(JSON.parse(sent).subject).toContain('ครบ 72 ชั่วโมง');
    const old = (await ownerDb.execute<{ used: Date | null }>(sql`select used_at as used from email_tokens where token_hash = ${oldHash}`)).rows[0]!;
    expect(old.used).not.toBeNull();
    // ส่งแล้ว: รอบถัดไปไม่ส่งซ้ำ
    await app.get(NotifyService).runOnce();
    expect(await newest()).toBe(sent);
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where id = ${r!.id}`);
  });

  it('R2-5 ไม่ได้ตั้งงานเบื้องหลัง → เริ่มรอ 72 ชม. ไม่ได้ (recovery_unavailable)', async () => {
    const cfg = app.get<Config>(CONFIG);
    const saved = cfg.DATABASE_WORKER_URL;
    cfg.DATABASE_WORKER_URL = undefined;
    try {
      const r = await request(app.getHttpServer()).post(`/v1/auth/recovery/${'x'.repeat(43)}/wait`).set(nobody);
      expect(r.status).toBe(503);
      expect(r.body.error).toBe('recovery_unavailable');
    } finally {
      cfg.DATABASE_WORKER_URL = saved;
    }
  });

  it('R2-6 ผู้จัดการปิด/ตอบเรื่องโต้แย้งของเจ้าของไม่ได้', async () => {
    const d = await owner.post('/v1/support/cases').set(json).send({ topic: 'billing_dispute', invoiceId: invId, amount: 100, body: 'ยอดไม่ตรงครับ ช่วยตรวจ' });
    expect(d.status).toBe(201);
    expect((await manager.post(`/v1/support/cases/${d.body.id}/close`).set(nobody)).status).toBe(403);
    expect((await manager.post(`/v1/support/cases/${d.body.id}/messages`).set(json).send({ body: 'ถอนเรื่อง' })).status).toBe(403);
    expect((await manager.get(`/v1/support/cases/${d.body.id}`)).status).toBe(200);
    expect((await owner.post(`/v1/support/cases/${d.body.id}/close`).set(nobody)).status).toBe(200);
  });
});

describe('รอบสี่ (Codex @1878ae4)', () => {
  it('R4-1 ยกเลิกสัญญา A ตอนบิลยังเปิด แล้วบิลจ่ายปิดด้วยเงินของ B → ใส่เครดิตของ A จากบิลนั้นตรง ๆ ไม่ได้', async () => {
    const c = await customer('Guard');
    const mk = async () => (await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: ids.gearM, quantity: 1 }] })).body;
    const ra = await mk();
    const rb = await mk();
    const src = ra.billId as string;
    expect(rb.billId).toBe(src);
    await owner.post(`/v1/rentals/${ra.id}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' }); // −100 ในบิลเดียวกัน
    const pay = await owner.post(`/v1/bills/${src}/payments`).set(json).send({ payments: [{ method: 'cash', amount: 10_000, clientId: randomUUID() }] });
    expect(pay.body.status).toBe('paid'); // เงินของ B
    const rc = await mk(); // บิลเปิดใบใหม่ของลูกค้า
    const [u] = (await ownerDb.execute<{ id: string; org: string }>(sql`select u.id, m.org_id as org from users u join memberships m on m.user_id = u.id where u.username = ${`own.${s}`}`)).rows;
    const err = await ownerDb
      .execute(sql`insert into bill_lines (org_id, bill_id, rental_id, kind, description, amount, reason, source_bill_id, created_by)
        values (${u!.org}, ${rc.billId}, ${ra.id}, 'cancel', 'ยกเลิกสัญญา (คืนจากบิลที่จ่ายแล้ว)', -10000, 'ทดสอบ', ${src}, ${u!.id})`)
      .then(() => null, (e: { cause?: { message?: string }; message: string }) => e.cause?.message ?? e.message);
    expect(err).toMatch(/cancel_line_invalid/);
  });

  it('R4-2 เวลารอของ SMTP ใส่ใน URL แล้ว nodemailer ใช้จริง', () => {
    const t = nodemailer.createTransport(smtpUrlWithTimeouts('smtp://user:pass@smtp.example.test:587'));
    expect(t.options).toMatchObject({ host: 'smtp.example.test', port: 587, connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 8_000 });
    expect(smtpUrlWithTimeouts('smtps://h:465?socketTimeout=3000')).toContain('socketTimeout=3000');
    t.close();
  });

  it('R5-2 URL แปลก ๆ: query ที่มี ? ในค่า · ตัวอักษรพิเศษในรหัส · fragment → ค่าเดิมไม่หาย และเวลารอมีผล', () => {
    const odd = nodemailer.createTransport(smtpUrlWithTimeouts('smtp://u%40x:p%3Aw%2Fd@h.example:25?name=worker?blue&requireTLS=true'));
    expect(odd.options).toMatchObject({ host: 'h.example', port: 25, auth: { user: 'u@x', pass: 'p:w/d' }, name: 'worker?blue', requireTLS: true, connectionTimeout: 5_000, socketTimeout: 8_000 });
    odd.close();
    const frag = nodemailer.createTransport(smtpUrlWithTimeouts('smtps://u:p@h:465?socketTimeout=3000#label'));
    expect(frag.options).toMatchObject({ host: 'h', secure: true, connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 3_000 });
    frag.close();
  });

  it('R4-4 ยืนยันส่ง/คืนสถานะด้วยลิงก์รอบเก่าไม่มีผล · ลิงก์ล่าสุดเท่านั้น', async () => {
    const [u] = (await ownerDb.execute<{ id: string }>(sql`select id from users where username = ${`own.${s}`}`)).rows;
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where user_id = ${u!.id} and status in ('open', 'waiting', 'ready')`);
    const [r] = (await ownerDb.execute<{ id: string }>(sql`insert into recovery_requests (user_id, status, mode, wait_until, link_issued_at) values (${u!.id}, 'ready', 'reset_2fa', now() - interval '1 hour', now()) returning id`)).rows;
    const h1 = randomUUID().replace(/-/g, '').repeat(2);
    const h2 = randomUUID().replace(/-/g, '').repeat(2);
    await ownerDb.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at, used_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${h1}, ${r!.id}, now() + interval '20 hours', now())`);
    await ownerDb.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${h2}, ${r!.id}, now() + interval '20 hours')`);
    const ack = async (h: string) => (await ownerDb.execute<{ ok: boolean }>(sql`select auth.recovery_link_sent(${r!.id}, ${h}) as ok`)).rows[0]!.ok;
    const revert = async (h: string) => (await ownerDb.execute<{ ok: boolean }>(sql`select auth.recovery_mature_revert(${r!.id}, ${h}) as ok`)).rows[0]!.ok;
    expect(await ack(h1)).toBe(false);
    expect(await revert(h1)).toBe(false);
    const st = (await ownerDb.execute<{ status: string; sent: Date | null }>(sql`select status, link_sent_at as sent from recovery_requests where id = ${r!.id}`)).rows[0]!;
    expect(st).toMatchObject({ status: 'ready', sent: null });
    expect(await ack(h2)).toBe(true);
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where id = ${r!.id}`);
  });

  it.each(['ack', 'revert'] as const)('R5-1/R5-3 ออกลิงก์ใหม่พร้อมกับ %s ของลิงก์เก่า (สองการเชื่อมต่อ) → ไม่ deadlock · ลิงก์ใหม่ไม่ถูกนับว่าส่งแล้ว', async (op) => {
    const [u] = (await ownerDb.execute<{ id: string }>(sql`select id from users where username = ${`own.${s}`}`)).rows;
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where user_id = ${u!.id} and status in ('open', 'waiting', 'ready')`);
    const [r] = (await ownerDb.execute<{ id: string }>(sql`insert into recovery_requests (user_id, status, mode, wait_until, link_issued_at) values (${u!.id}, 'ready', 'reset_2fa', now() - interval '1 hour', now() - interval '6 minutes') returning id`)).rows;
    const h1 = randomUUID().replace(/-/g, '').repeat(2);
    const h2 = randomUUID().replace(/-/g, '').repeat(2);
    await ownerDb.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${h1}, ${r!.id}, now() + interval '20 hours')`);
    // ผู้ออกลิงก์ใหม่: ล็อกคำขอ (เหมือน recovery_mature) → [คำสั่งของลิงก์เก่าเข้ามารอ] → เปลี่ยนลิงก์ → commit
    const ok = await lockRace(
      (tx) => tx.execute(sql`select id from recovery_requests where id = ${r!.id} for update`),
      async (tx) => {
        await tx.execute(sql`update email_tokens set used_at = now() where request_id = ${r!.id} and purpose = 'recovery_ready' and used_at is null`);
        await tx.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${h2}, ${r!.id}, now() + interval '24 hours')`);
        await tx.execute(sql`update recovery_requests set link_issued_at = now(), link_sent_at = null where id = ${r!.id}`);
      },
      async (tx) =>
        (await tx.execute<{ ok: boolean }>(op === 'ack' ? sql`select auth.recovery_link_sent(${r!.id}, ${h1}) as ok` : sql`select auth.recovery_mature_revert(${r!.id}, ${h1}) as ok`)).rows[0]!.ok,
    );
    expect(ok).toBe(false);
    const st = (await ownerDb.execute<{ status: string; sent: Date | null }>(sql`select status, link_sent_at as sent from recovery_requests where id = ${r!.id}`)).rows[0]!;
    expect(st).toMatchObject({ status: 'ready', sent: null });
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where id = ${r!.id}`);
  });

  it.each(['revert', 'complete'] as const)('R6-1 %s ทำก่อน แล้วอีกฝั่งแข่งเข้ามา (complete กับ revert) → ล็อกคำขอก่อนทั้งคู่ · ไม่ deadlock · ผลถูก', async (first) => {
    const [u] = (await ownerDb.execute<{ id: string }>(sql`select id from users where username = ${`cxm.${s}`}`)).rows; // บัญชีอื่น ไม่แตะเจ้าของของเทสต์อื่น
    await ownerDb.execute(sql`update recovery_requests set status = 'cancelled' where user_id = ${u!.id} and status in ('open', 'waiting', 'ready')`);
    const [r] = (await ownerDb.execute<{ id: string }>(sql`insert into recovery_requests (user_id, status, mode, wait_until, link_issued_at, link_sent_at, pending_secret_enc) values (${u!.id}, 'ready', 'reset_2fa', now() - interval '1 hour', now(), now(), 'sealed-x') returning id`)).rows;
    const h = randomUUID().replace(/-/g, '').repeat(2);
    await ownerDb.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${u!.id}, 'recovery_ready', 'x@example.test', ${h}, ${r!.id}, now() + interval '20 hours')`);
    const complete = sql`select auth.recovery_complete(${h}, 'hash-x', 'sealed-x', 1, array['b1']::text[]) as uid`;
    const revert = sql`select auth.recovery_mature_revert(${r!.id}, ${h}) as ok`;
    // คนแรกทำรายการเสร็จในธุรกรรมแต่ยังไม่ commit (ถือล็อก) · คนที่สองต้องรอล็อก แล้วได้ผลตามที่คนแรกทำ
    const row = await lockRace(
      (tx) => tx.execute(first === 'revert' ? revert : complete),
      async () => undefined,
      async (tx) => (await tx.execute<{ uid?: string | null; ok?: boolean }>(first === 'revert' ? complete : revert)).rows[0]!,
    );
    const st = (await ownerDb.execute<{ status: string }>(sql`select status from recovery_requests where id = ${r!.id}`)).rows[0]!;
    if (first === 'revert') {
      expect(row.uid).toBeNull(); // ลิงก์ถูกคืนแล้ว ตั้งใหม่ไม่ได้
      expect(st.status).toBe('waiting');
    } else {
      expect(row.ok).toBe(false); // ตั้งใหม่สำเร็จไปแล้ว คืนสถานะไม่ได้
      expect(st.status).toBe('completed');
    }
  });

  it('R7-1 ตัวช่วยแข่ง: ถ้าอีกฝั่งไม่ได้รอล็อก → ล้มชัดเจนภายในเวลา ไม่ค้าง ไม่ทิ้งธุรกรรม/การเชื่อมต่อ', async () => {
    const t0 = Date.now();
    await expect(
      lockRace(
        (tx) => tx.execute(sql`select 1`),
        async () => undefined,
        (tx) => tx.execute(sql`select 1`),
      ),
    ).rejects.toThrow(/never waited on a lock/);
    expect(Date.now() - t0).toBeLessThan(15_000);
    const [open] = (await ownerDb.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%' and pid <> pg_backend_pid()`)).rows;
    expect(open!.n).toBe(0);
  }, 20_000);

});
