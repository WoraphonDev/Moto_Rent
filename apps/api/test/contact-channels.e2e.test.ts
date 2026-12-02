// ADR 0004 ขั้น 3 · เชื่อม LINE ของลูกค้าด้วยรหัสครั้งเดียว · ส่งข้อความถึงลูกค้าทาง LINE / อีเมล · ข้อความ 2 ภาษา
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChatService } from '../src/chat/chat.service.js';
import { VALKEY } from '../src/infra.js';
import { DEV_MAIL_KEY } from '../src/mail/mailer.js';
import { addStaff, json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

const SECRET = 'line-channel-secret-0123456789abcdef';
const TOKEN = 'good-line-token-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const s = suffix();
const BOT = `Ubot${s}`;
const replies: string[] = [];
const pushes: string[] = [];
let fake: Server;
let app: INestApplication;
let chat: ChatService;
let valkey: Redis;
let owner: Agent;
let staff: Agent;
let other: Agent;
let hook = '';
let customerId = '';
let thaiId = '';
let rentalId = '';
let billId = '';

function startFake(): Promise<string> {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      const ok = req.headers.authorization === `Bearer ${TOKEN}`;
      const send = (st: number, d: unknown) => {
        res.writeHead(st, { 'content-type': 'application/json' });
        res.end(JSON.stringify(d));
      };
      if (!ok) return send(401, {});
      if (path === '/line/v2/bot/info') return send(200, { userId: BOT, displayName: 'Island OA', basicId: '@island99' });
      if (path === '/line/v2/bot/message/reply') {
        replies.push(body);
        return send(200, {});
      }
      if (path === '/line/v2/bot/message/push') {
        if (body.includes('FAILPUSH')) return send(500, {});
        pushes.push(body);
        return send(200, {});
      }
      if (path.startsWith('/line/v2/bot/profile/')) return send(200, { displayName: 'Somchai J.' });
      send(404, {});
    });
  });
  return new Promise((r) => fake.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(fake.address() as AddressInfo).port}`)));
}

async function postLine(userId: string, text: string) {
  const id = randomUUID().replace(/-/g, '').slice(0, 16);
  const raw = JSON.stringify({
    destination: BOT,
    events: [{ type: 'message', mode: 'active', timestamp: Date.now(), source: { type: 'user', userId }, webhookEventId: `ev-${id}`, deliveryContext: { isRedelivery: false }, replyToken: `rt-${id}`, message: { id, type: 'text', quoteToken: 'q', text } }],
  });
  const r = await request(app.getHttpServer())
    .post(new URL(hook).pathname.replace(/^\/api/, ''))
    .set('content-type', 'application/json')
    .set('x-line-signature', createHmac('sha256', SECRET).update(raw).digest('base64'))
    .send(raw);
  await chat.flush();
  return r;
}

beforeAll(async () => {
  process.env.LINE_API_BASE = `${await startFake()}/line`;
  app = await startApp();
  chat = app.get(ChatService);
  valkey = app.get(VALKEY);
  owner = await signupShop(app, `cc${s}`);
  other = await signupShop(app, `co${s}`);
  staff = await addStaff(app, owner, `cc.st.${s}`);
  customerId = (await staff.post('/v1/customers').set(json).send({ fullName: `Emma ${s}`, kind: 'foreign', email: `emma.${s}@example.com` })).body.id;
  thaiId = (await staff.post('/v1/customers').set(json).send({ fullName: `สมชาย ${s}`, kind: 'thai' })).body.id;
  const g = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 25_000 })).body.id;
  const v = (await owner.post(`/v1/asset-types/${g}/variants`).set(json).send({ label: 'M', quantity: 5 })).body.id;
  const r = (await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: thaiId, days: 1, items: [{ variantId: v, quantity: 1 }] })).body;
  rentalId = r.id;
  const e = (await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId, days: 2, items: [{ variantId: v, quantity: 1 }] })).body;
  billId = e.billId;
});
afterAll(async () => {
  await app?.close();
  await new Promise((r) => fake?.close(r));
  delete process.env.LINE_API_BASE;
});

describe('เชื่อม LINE ของลูกค้า', () => {
  it('ร้านยังไม่เชื่อม LINE OA = 409 line_not_connected', async () => {
    expect((await staff.post(`/v1/customers/${thaiId}/line/link`).set(nobody)).body).toMatchObject({ error: 'line_not_connected' });
  });
  it('เจ้าของเชื่อม OA → เก็บ basic ID · พนักงานขอรหัสได้ ลิงก์เปิดแชตร้านพร้อม "เชื่อม <รหัส>"', async () => {
    const c = await owner.put('/v1/chat/connections/line').set(json).send({ secret: SECRET, token: TOKEN });
    expect(c.status).toBe(200);
    hook = c.body.webhookUrl;
    const r = await staff.post(`/v1/customers/${thaiId}/line/link`).set(nobody);
    expect(r.status).toBe(200);
    expect(r.body.code).toMatch(/^\d{6}$/);
    expect(r.body.url).toBe(`https://line.me/R/oaMessage/%40island99/?${encodeURIComponent(`เชื่อม ${r.body.code}`)}`);
  });
  it('ลูกค้าส่งรหัส → ผูกแชตกับลูกค้า · ตอบกลับฟรี (reply) · ลงประวัติในชื่อพนักงานที่ขอรหัส · รหัสใช้ซ้ำไม่ได้', async () => {
    const { code } = (await staff.post(`/v1/customers/${thaiId}/line/link`).set(nobody)).body;
    await postLine(`Ucust${s}`, `  เชื่อม ${code} `);
    const d = (await staff.get(`/v1/customers/${thaiId}`)).body;
    expect(d.line).toMatchObject({ displayName: 'Somchai J.' });
    expect(replies.at(-1)).toContain('เชื่อมกับร้านแล้ว');
    const log = (await owner.get(`/v1/audit?entityType=chat_conversation&entityId=${d.line.conversationId}`)).body.items as Array<{ action: string }>;
    expect(log.map((x) => x.action)).toContain('chat.customer_linked');
    // คนอื่นส่งรหัสเดิมซ้ำ = ไม่ผูก · ตอบว่ารหัสหมดอายุ
    await postLine(`Uother${s}`, `link ${code}`);
    expect(replies.at(-1)).toContain('expired');
    expect((await valkey.keys(`line-link:*:${code}`)).length).toBe(0);
  });
  it('เดารหัสผิดเกิน 5 ครั้งต่อแชต = เงียบ (ไม่ตอบ ไม่ตรวจ) แม้รหัสถูก', async () => {
    const guesser = `Ug${s}`;
    for (let i = 0; i < 5; i++) await postLine(guesser, `เชื่อม 90000${i}`);
    const n = replies.length;
    const { code } = (await staff.post(`/v1/customers/${customerId}/line/link`).set(nobody)).body;
    await postLine(guesser, `เชื่อม ${code}`);
    expect(replies.length).toBe(n);
    expect((await staff.get(`/v1/customers/${customerId}`)).body.line).toBeNull();
  });
  it('รหัสของร้านอื่นใช้กับร้านนี้ไม่ได้', async () => {
    // ร้านอื่นไม่มี OA → ขอรหัสไม่ได้ · จำลองรหัสที่เก็บไว้ใต้ร้านอื่นโดยตรง
    const orgOther = (await other.get('/v1/auth/me')).body.org.id as string;
    await valkey.set(`line-link:${orgOther}:111222`, JSON.stringify({ customerId: thaiId, actor: randomUUID() }), 'EX', 60);
    await postLine(`Ux${s}`, 'เชื่อม 111222');
    expect(replies.at(-1)).toContain('หมดอายุ');
    expect(await valkey.get(`line-link:${orgOther}:111222`)).not.toBeNull();
  });
  it('พนักงานเลิกเชื่อมไม่ได้ · เจ้าของเลิกเชื่อมได้', async () => {
    expect((await staff.delete(`/v1/customers/${thaiId}/line`).set(nobody)).status).toBe(403);
  });
});

describe('ส่งข้อความถึงลูกค้า', () => {
  it('render: ลูกค้าไทย = ภาษาไทย · บอกช่องทางที่ส่งได้ · เปลี่ยนภาษาได้', async () => {
    const r = (await staff.post('/v1/message-templates/return_reminder/render').set(json).send({ rentalId })).body;
    expect(r.lang).toBe('th');
    expect(r.text).toContain(`สวัสดีคุณ สมชาย ${s}`);
    expect(r.channels.line).toMatchObject({ displayName: 'Somchai J.' });
    expect(r.channels.email).toBeNull();
    const en = (await staff.post('/v1/message-templates/return_reminder/render').set(json).send({ rentalId, lang: 'en' })).body;
    expect(en.text).toContain('friendly reminder');
  });
  it('ส่งทาง LINE = push ผ่านแชตที่ผูก (นับโควตา) · clientId เดิมไม่ส่งซ้ำ · ลงประวัติ', async () => {
    const clientId = randomUUID();
    const body = { rentalId, lang: 'th', channel: 'line', clientId };
    const before = pushes.length;
    expect((await staff.post('/v1/message-templates/return_reminder/send').set(json).send(body)).body).toMatchObject({ channel: 'line', sent: true });
    expect((await staff.post('/v1/message-templates/return_reminder/send').set(json).send(body)).status).toBe(200);
    expect(pushes.length).toBe(before + 1);
    expect(pushes.at(-1)).toContain('แจ้งเตือนจาก');
    const log = (await owner.get(`/v1/audit?entityType=rental&entityId=${rentalId}`)).body.items as Array<{ action: string }>;
    expect(log.map((x) => x.action)).toContain('message.sent');
  });
  it('LINE ส่งไม่สำเร็จ = บอกตามจริง (ไม่ใช่ "ส่งแล้ว") · ไม่ลงประวัติว่าส่ง', async () => {
    await owner.patch('/v1/message-templates/return_reminder').set(json).send({ body: 'FAILPUSH {name}', lang: 'th' });
    const before = ((await owner.get(`/v1/audit?entityType=rental&entityId=${rentalId}`)).body.items as Array<{ action: string }>).filter((x) => x.action === 'message.sent').length;
    const r = await staff.post('/v1/message-templates/return_reminder/send').set(json).send({ rentalId, lang: 'th', channel: 'line', clientId: randomUUID() });
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ error: 'provider_unreachable' });
    const after = ((await owner.get(`/v1/audit?entityType=rental&entityId=${rentalId}`)).body.items as Array<{ action: string }>).filter((x) => x.action === 'message.sent').length;
    expect(after).toBe(before);
    await owner.patch('/v1/message-templates/return_reminder').set(json).send({ body: 'สวัสดีคุณ {name} แจ้งเตือนจาก {shop}', lang: 'th' });
  });
  it('ลูกค้าที่ยังไม่เชื่อม LINE = 409 line_not_linked', async () => {
    expect((await staff.post('/v1/message-templates/receipt/send').set(json).send({ billId, lang: 'en', channel: 'line', clientId: randomUUID() })).body).toMatchObject({ error: 'line_not_linked' });
  });
  it('อีเมลใบเสร็จ: ส่งถึงอีเมลลูกค้า มีรายการบิล · ใช้กับใบเสร็จเท่านั้น · กดซ้ำไม่ส่งซ้ำ', async () => {
    const r = (await staff.post('/v1/message-templates/receipt/render').set(json).send({ billId })).body;
    expect(r).toMatchObject({ lang: 'en', channels: { email: `emma.${s}@example.com`, line: null } });
    const clientId = randomUUID();
    const body = { billId, lang: 'en', channel: 'email', clientId };
    expect((await staff.post('/v1/message-templates/receipt/send').set(json).send(body)).body).toMatchObject({ sent: true });
    expect((await staff.post('/v1/message-templates/receipt/send').set(json).send(body)).body).toMatchObject({ repeated: true });
    const mails = (await valkey.lrange(DEV_MAIL_KEY, 0, 199)).map((x) => JSON.parse(x) as { to: string; subject: string; text: string }).filter((m) => m.to === `emma.${s}@example.com`);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toMatch(/^Receipt /);
    expect(mails[0]!.text).toContain('Fins');
    expect((await staff.post('/v1/message-templates/return_reminder/send').set(json).send({ rentalId, lang: 'th', channel: 'email', clientId: randomUUID() })).body).toMatchObject({ error: 'channel_unavailable' });
  });
  it('ร้านอื่นส่งถึงบิลของร้านนี้ไม่ได้', async () => {
    expect((await other.post('/v1/message-templates/receipt/send').set(json).send({ billId, lang: 'en', channel: 'email', clientId: randomUUID() })).status).toBe(404);
  });
});

describe('ข้อความ 2 ภาษา', () => {
  it('รายการมีทั้งอังกฤษและไทย · เจ้าของแก้ภาษาไทยได้โดยอังกฤษไม่เปลี่ยน · พนักงานแก้ไม่ได้', async () => {
    const list = (await staff.get('/v1/message-templates')).body as Array<{ key: string; body: string; bodyTh: string; isDefaultTh: boolean }>;
    const rec = list.find((t) => t.key === 'receipt')!;
    expect(rec.bodyTh).toContain('ขอบคุณที่ใช้บริการ');
    expect((await staff.patch('/v1/message-templates/receipt').set(json).send({ body: 'ขอบคุณ {name}', lang: 'th' })).status).toBe(403);
    expect((await owner.patch('/v1/message-templates/receipt').set(json).send({ body: 'ขอบคุณมาก {name}', lang: 'th' })).status).toBe(200);
    const after = ((await staff.get('/v1/message-templates')).body as typeof list).find((t) => t.key === 'receipt')!;
    // แก้ภาษาไทยก่อน = ภาษาอังกฤษยังเป็นค่าเริ่มต้น
    expect(after).toMatchObject({ bodyTh: 'ขอบคุณมาก {name}', isDefaultTh: false, body: rec.body, isDefault: true });
  });
});

describe('เลิกเชื่อม', () => {
  it('เจ้าของเลิกเชื่อม → ลูกค้าไม่มี LINE · ลงประวัติ', async () => {
    expect((await owner.delete(`/v1/customers/${thaiId}/line`).set(nobody)).body).toMatchObject({ unlinked: 1 });
    expect((await staff.get(`/v1/customers/${thaiId}`)).body.line).toBeNull();
  });
});
