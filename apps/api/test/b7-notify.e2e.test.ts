// B7 · แจ้งเตือน (NTF-01/02 · PLT-11 · Q3-A): กล่องในแอป + Web Push
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import webpush from 'web-push';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { NotifyService } from '../src/notify/notify.service.js';
import { createOperator } from '../src/ops/operators.js';
import { periodLabel } from '../src/ops/ops-billing.controller.js';
import { addStaff, json, nobody, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

process.env.DATABASE_PLATFORM_URL ??= 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
const vapid = webpush.generateVAPIDKeys();
process.env.WEB_PUSH_PUBLIC_KEY = vapid.publicKey;
process.env.WEB_PUSH_PRIVATE_KEY = vapid.privateKey;
process.env.WEB_PUSH_SUBJECT = 'mailto:test@example.invalid';

let app: INestApplication;
let pdb: Db;
let owner: Agent;
let other: Agent;
let staff: Agent;
let manager: Agent;
let managerId = '';
const s = suffix();
let unit = '';
const send = vi.spyOn(webpush, 'sendNotification');

async function addManager(username: string): Promise<{ agent: Agent; id: string }> {
  const inv = await owner.post('/v1/invitations').set(json).send({ username, displayName: 'มิ้นท์', role: 'manager' });
  const m = request.agent(app.getHttpServer());
  await m.post(`/v1/invitations/${String(inv.body.url).split('/').pop()}/accept`).set(json).send({ password: 'Manager-lagoon-88' });
  const login = await m.post('/v1/auth/login').set(json).send({ identifier: username, password: 'Manager-lagoon-88' });
  await owner.post(`/v1/devices/${login.body.deviceId}/approve`).set(json).send({ code: login.body.approvalCode });
  await m.get('/v1/auth/pending');
  return { agent: m, id: (await m.get('/v1/auth/me')).body.user.id };
}
const tick = () => app.get(NotifyService).runOnce();
/** ยกเลิกหลังปล่อย (เจ้าของ · เกิน 15 นาที) → owner.alert */
async function cancelAfterRelease(reason: string) {
  const c = (await owner.post('/v1/customers').set(json).send({ fullName: `N ${randomUUID().slice(0, 5)}` })).body.id;
  const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ assetId: unit }], paymentMode: 'pay_now' });
  await releaseRental(owner, r.body.id, new Date(Date.now() - 3_600_000).toISOString());
  expect((await owner.post(`/v1/rentals/${r.body.id}/cancel`).set(json).send({ reason })).status).toBe(200);
  return r.body.id as string;
}
const subscribe = (a: Agent, tag: string) =>
  a.post('/v1/notifications/subscriptions').set(json).send({ endpoint: `https://fcm.googleapis.com/fcm/send/${tag}-${s}`, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }, label: tag });

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}n`);
  staff = await addStaff(app, owner, `nt.${s}`);
  const m = await addManager(`ntm.${s}`);
  manager = m.agent;
  managerId = m.id;
  const atv = (await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000 })).body.id;
  unit = (await owner.post('/v1/assets').set(json).send({ assetTypeId: atv })).body.id;
  await tick(); // เคลียร์เหตุการณ์ค้างจากเทสต์อื่นในฐานเดียวกัน
});
afterAll(async () => {
  send.mockRestore();
  await pdb.$client.end();
  await app.close();
});

describe('NTF-02 กล่องแจ้งเตือน', () => {
  it('ยกเลิกหลังปล่อย → เจ้าของได้ 1 รายการ (ประมวลผลซ้ำไม่ซ้ำ) · ผู้จัดการที่ไม่ได้เลือก/พนักงาน/ร้านอื่นไม่ได้', async () => {
    const rid = await cancelAfterRelease('ลูกค้าเปลี่ยนใจ');
    await tick();
    await tick();
    const inbox = await owner.get('/v1/notifications');
    const mine = inbox.body.rows.filter((n: { href: string }) => n.href === `/rentals/${rid}`);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'ยกเลิกสัญญาหลังปล่อยรถ', body: 'เหตุผล: ลูกค้าเปลี่ยนใจ', readAt: null });
    expect(inbox.body.unread).toBeGreaterThanOrEqual(1);
    for (const a of [manager, staff, other]) expect(JSON.stringify((await a.get('/v1/notifications')).body)).not.toContain(rid);
  });

  it('อ่านทั้งหมดแล้ว → unread = 0', async () => {
    expect((await owner.post('/v1/notifications/read').set(json).send({ all: true })).status).toBe(204);
    expect((await owner.get('/v1/notifications')).body.unread).toBe(0);
  });
});

describe('NTF-01 ตั้งค่า', () => {
  it('เจ้าของเลือกผู้จัดการ → ผู้จัดการได้เรื่องถัดไป · ปิดเรื่องนั้น → ไม่มีใครได้ · ผู้จัดการแก้ตั้งค่าไม่ได้', async () => {
    const put = await owner.put('/v1/notifications/settings').set(json).send({ disabledKinds: [], managerIds: [managerId] });
    expect(put.status).toBe(200);
    expect(put.body.recipients.find((r: { userId: string }) => r.userId === managerId).receives).toBe(true);
    expect((await manager.put('/v1/notifications/settings').set(json).send({ disabledKinds: [], managerIds: [] })).status).toBe(403);
    expect((await staff.get('/v1/notifications/settings')).status).toBe(403);
    const rid = await cancelAfterRelease('ทดสอบผู้จัดการ');
    await tick();
    expect(JSON.stringify((await manager.get('/v1/notifications')).body)).toContain(rid);
    await owner.put('/v1/notifications/settings').set(json).send({ disabledKinds: ['cancel_after_release'], managerIds: [managerId] });
    const off = await cancelAfterRelease('ปิดเรื่องนี้');
    await tick();
    expect(JSON.stringify((await owner.get('/v1/notifications')).body)).not.toContain(off);
    await owner.put('/v1/notifications/settings').set(json).send({ disabledKinds: [], managerIds: [managerId] });
  });
});

describe('Web Push', () => {
  // SSRF: เซิร์ฟเวอร์ยิง POST ไปที่ endpoint ทุกครั้งที่มีแจ้งเตือน → รับเฉพาะ host ของบริการ push จริง
  it.each([
    'https://169.254.169.254/latest/meta-data',
    'https://moto-postgres:5432/x',
    'https://10.0.0.5/push',
    'https://fcm.googleapis.com:8443/fcm/send/x',
    'https://user:pw@fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com.evil.example/fcm/send/x',
    'http://fcm.googleapis.com/fcm/send/x',
  ])('ปฏิเสธ endpoint %s', async (endpoint) => {
    const r = await owner.post('/v1/notifications/subscriptions').set(json).send({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } });
    expect(r.status).toBe(400);
  });

  it('ส่งสำเร็จ → ส่งแล้ว · บริการ push ล่ม (503) → ลองใหม่ · ผู้รับปิดแจ้งเตือน (410) → หยุด + ปิดเครื่องนั้น', async () => {
    expect((await subscribe(owner, 'ok')).status).toBe(201);
    expect((await subscribe(staff, 'staff')).status).toBe(403);
    // ฐานทดสอบใช้ร่วมกันหลายรอบ: นับเฉพาะการส่งไปเครื่องของเทสต์นี้ (คิวส่งเป็นของทั้งระบบ)
    const mine = () => send.mock.calls.filter((c) => String((c[0] as { endpoint: string }).endpoint).endsWith(`/ok-${s}`));
    send.mockReset();
    type Sent = { statusCode: number; body: string; headers: Record<string, string> };
    let next: () => Promise<Sent> = async () => ({ statusCode: 201, body: '', headers: {} });
    send.mockImplementation((async (sub: { endpoint: string }) => {
      if (!String(sub.endpoint).endsWith(`/ok-${s}`)) return { statusCode: 201, body: '', headers: {} };
      return next();
    }) as unknown as Parameters<typeof send.mockImplementation>[0]);
    await cancelAfterRelease('ส่งเครื่อง');
    await tick();
    expect(mine()).toHaveLength(1);
    const payload = JSON.parse(String(mine()[0]![1]));
    expect(payload).toMatchObject({ title: 'ยกเลิกสัญญาหลังปล่อยรถ', href: expect.stringMatching(/^\/rentals\//) });
    let d = (await owner.get('/v1/notifications/deliveries')).body.rows;
    expect(d[0]).toMatchObject({ status: 'sent', attempts: 1 });
    next = async () => {
      throw Object.assign(new Error('svc'), { statusCode: 503 });
    };
    await cancelAfterRelease('ล่ม');
    await tick();
    d = (await owner.get('/v1/notifications/deliveries')).body.rows;
    expect(d[0]).toMatchObject({ status: 'retrying', attempts: 1, lastError: 'push 503' });
    // ถึงเวลาลองใหม่ → ปลายทางบอกว่าเครื่องปิดแจ้งเตือนแล้ว
    await pdb.execute(sql`select 1`);
    const appDbOwner = createDb(process.env.DATABASE_OWNER_URL!, 1);
    await appDbOwner.execute(sql`update notification_deliveries set next_attempt_at = now() where status = 'retrying'
      and subscription_id in (select id from push_subscriptions where endpoint = ${`https://fcm.googleapis.com/fcm/send/ok-${s}`})`);
    await appDbOwner.$client.end();
    next = async () => {
      throw Object.assign(new Error('gone'), { statusCode: 410 });
    };
    await tick();
    d = (await owner.get('/v1/notifications/deliveries')).body.rows;
    expect(d[0]).toMatchObject({ status: 'failed', attempts: 2 });
    const st = await owner.get('/v1/notifications/settings');
    expect(st.body.myDevices[0]).toMatchObject({ disabled: true });
    expect(JSON.stringify(d)).not.toMatch(/push\.example|p256dh/);
  });

  it('ส่งทดสอบ → ถึงตัวเองเท่านั้น', async () => {
    send.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    expect((await manager.post('/v1/notifications/test').set(nobody)).status).toBe(201);
    await tick();
    expect((await manager.get('/v1/notifications')).body.rows[0].title).toBe('ทดสอบการแจ้งเตือน');
    expect((await owner.get('/v1/notifications')).body.rows[0].title).not.toBe('ทดสอบการแจ้งเตือน');
  });
});

describe('บิลค่าบริการ + PLT-11', () => {
  let opsAgent: Agent;
  let billing: Agent;
  beforeAll(async () => {
    const PASS = 'Ops-harbour-2026';
    const mk = async (u: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) => {
      await createOperator(pdb, { username: u, displayName: u, password: PASS, roles });
      const a = request.agent(app.getHttpServer());
      await a.post('/v1/ops/auth/login').set(json).send({ username: u, password: PASS });
      const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
      await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
      return a;
    };
    opsAgent = await mk(`n7s.${s}`, ['support']);
    billing = await mk(`n7b.${s}`, ['billing']);
  });

  it('ออกบิล → เจ้าของได้ "บิลค่าบริการระบบออกแล้ว" · ส่งเตือนการชำระซ้ำภายใน 24 ชม. ไม่ได้', async () => {
    const d = new Date();
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 5, 1));
    const P = `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
    const at = new Date(`${P}-10T10:00:00+07:00`).toISOString();
    const c = (await owner.post('/v1/customers').set(json).send({ fullName: 'Bill' })).body.id;
    const r = await owner.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, startAt: at, items: [{ assetId: unit }] });
    await releaseRental(owner, r.body.id, at);
    await owner.post(`/v1/rentals/${r.body.id}/return`).set(json).send({});
    const pv = await billing.get(`/v1/ops/billing/periods/${P}/preview`);
    await billing.post(`/v1/ops/billing/periods/${P}/issue`).set(json).send({ confirm: periodLabel(P), fingerprint: pv.body.fingerprint });
    await tick();
    const inbox = (await owner.get('/v1/notifications')).body.rows as Array<{ title: string; href: string }>;
    const n = inbox.find((x) => x.title === 'บิลค่าบริการระบบออกแล้ว');
    expect(n?.href).toMatch(/^\/settings\/billing\/invoices\//);
    const invId = n!.href.split('/').pop();
    expect((await billing.post(`/v1/ops/invoices/${invId}/remind`).set(nobody)).status).toBe(201);
    const again = await billing.post(`/v1/ops/invoices/${invId}/remind`).set(nobody);
    expect(again.status).toBe(429);
    expect(again.body.error).toBe('reminder_too_soon');
  });

  it('PLT-11: เห็นสถานะ/ข้อผิดพลาด ไม่เห็นเนื้อความ · ซัพพอร์ตลองส่งใหม่ได้ · ออกบิลลองส่งใหม่ไม่ได้', async () => {
    const list = await opsAgent.get('/v1/ops/notifications?status=failed');
    expect(list.status).toBe(200);
    expect(list.body.health).toHaveProperty('pending');
    const row = list.body.rows.find((x: { lastError: string }) => x.lastError?.startsWith('push 410'));
    expect(row).toMatchObject({ status: 'failed', kind: 'cancel_after_release', recipientRole: 'owner' });
    expect(JSON.stringify(list.body)).not.toMatch(/เหตุผล:|ลูกค้าเปลี่ยนใจ/);
    expect((await billing.post(`/v1/ops/notifications/${row.id}/retry`).set(nobody)).status).toBe(403);
    const ok = await opsAgent.post(`/v1/ops/notifications/${row.id}/retry`).set(nobody);
    expect(ok.status).toBe(201);
    expect((await opsAgent.post(`/v1/ops/notifications/${row.id}/retry`).set(nobody)).status).toBe(409);
  });
});
