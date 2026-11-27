// ADR 0003 · แชตรวม LINE OA + Messenger + แปลภาษา (e2e กับฐานข้อมูลจริง + เซิร์ฟเวอร์ปลอมของ LINE/Meta/Azure)
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { ChatService } from '../src/chat/chat.service.js';
import { VALKEY } from '../src/infra.js';
import { addStaff, json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

const LINE_SECRET = 'line-channel-secret-0123456789abcdef';
const LINE_TOKEN = 'good-line-token-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const META_SECRET = 'meta-app-secret-0123456789abcdef';
const META_TOKEN = 'good-page-token-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const s = suffix();
const BOT_ID = `Ubot${s}`;
const PAGE_ID = `page${s}`;

interface Hit {
  method: string;
  path: string;
  auth: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}
const hits: Hit[] = [];
const pushKeys = new Set<string>();
let fake: Server;

function startFake(): Promise<string> {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      hits.push({ method: req.method ?? '', path: path + url.search, auth: req.headers.authorization, headers: req.headers, body });
      const send = (status: number, data: unknown, type = 'application/json') => {
        res.writeHead(status, { 'content-type': type });
        res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
      };
      const lineOk = req.headers.authorization === `Bearer ${LINE_TOKEN}`;
      const metaOk = req.headers.authorization === `Bearer ${META_TOKEN}`;
      if (path === '/line/v2/bot/info') return lineOk ? send(200, { userId: BOT_ID, displayName: 'Island OA' }) : send(401, { message: 'invalid token' });
      if (path === '/line/v2/bot/message/reply') return lineOk ? send(200, {}) : send(401, {});
      if (path === '/line/v2/bot/message/push') {
        if (!lineOk) return send(401, {});
        if (body.includes('FAIL500')) return send(500, {});
        const k = String(req.headers['x-line-retry-key']);
        if (pushKeys.has(k)) return send(409, {});
        pushKeys.add(k);
        return send(200, {});
      }
      if (path.startsWith('/line/v2/bot/profile/')) return send(200, { displayName: 'Emma Larsen' });
      if (path === '/line/v2/bot/message/quota') return send(200, { type: 'limited', value: 300 });
      if (path === '/line/v2/bot/message/quota/consumption') return send(200, { totalUsage: 7 });
      if (path === '/linedata/v2/bot/message/img-ok/content') return send(200, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg');
      if (path === '/linedata/v2/bot/message/img-html/content') return send(200, '<script>alert(1)</script>', 'text/html');
      if (path === '/meta/me') return metaOk ? send(200, { id: PAGE_ID, name: 'Island Page' }) : send(400, { error: { code: 190 } });
      if (path === `/meta/${PAGE_ID}/subscribed_apps`) return send(200, { success: true });
      if (path === '/meta/me/messages') return metaOk ? send(200, { recipient_id: 'x', message_id: `mid.out.${randomUUID()}` }) : send(400, { error: { code: 190 } });
      if (path.startsWith('/meta/')) return send(200, { first_name: 'Lukas', last_name: 'Becker' });
      if (path === '/tr/translate') {
        if (req.headers['ocp-apim-subscription-key'] !== 'test-translator-key') return send(401, {});
        const items = JSON.parse(body) as Array<{ text: string }>;
        const to = url.searchParams.get('to');
        return send(200, items.map((i) => ({ translations: [{ text: `${to?.toUpperCase()}:${i.text}`, to }] })));
      }
      send(404, {});
    });
  });
  return new Promise((resolve) => fake.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(fake.address() as AddressInfo).port}`)));
}

let app: INestApplication;
let chat: ChatService;
let ownerDb: Db;
let owner: Agent;
let staff: Agent;
let other: Agent;
let lineHook = '';
let metaHook = '';
let verifyToken = '';

const lineSig = (raw: string, secret = LINE_SECRET) => createHmac('sha256', secret).update(raw).digest('base64');
const metaSig = (raw: string, secret = META_SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const hookPath = (url: string) => new URL(url).pathname.replace(/^\/api/, '');

function lineEvent(userId: string, msgId: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'message',
    mode: 'active',
    timestamp: Date.now(),
    source: { type: 'user', userId },
    webhookEventId: `ev-${msgId}`,
    deliveryContext: { isRedelivery: false },
    replyToken: `rt-${msgId}`,
    message: { id: msgId, type: 'text', quoteToken: 'q', text },
    ...extra,
  };
}

async function postLine(events: unknown[], opts: { secret?: string; destination?: string; key?: string } = {}) {
  const raw = JSON.stringify({ destination: opts.destination ?? BOT_ID, events });
  const r = await request(app.getHttpServer())
    .post(opts.key ? `/v1/webhooks/line/${opts.key}` : hookPath(lineHook))
    .set('content-type', 'application/json')
    .set('x-line-signature', lineSig(raw, opts.secret))
    .send(raw);
  await chat.flush();
  return r;
}

async function postMeta(messaging: unknown[], opts: { secret?: string; pageId?: string } = {}) {
  const raw = JSON.stringify({ object: 'page', entry: [{ id: opts.pageId ?? PAGE_ID, time: Date.now(), messaging }] });
  const r = await request(app.getHttpServer()).post(hookPath(metaHook)).set('content-type', 'application/json').set('x-hub-signature-256', metaSig(raw, opts.secret)).send(raw);
  await chat.flush();
  return r;
}

async function conversationOf(agent: Agent, name: string) {
  const r = await agent.get('/v1/chat/conversations');
  return (r.body.rows as Array<{ id: string; displayName: string | null; unread: number }>).find((c) => c.displayName === name);
}

const send = (agent: Agent, convId: string, body: Record<string, unknown>) =>
  agent.post(`/v1/chat/conversations/${convId}/messages`).set(json).send({ clientId: randomUUID(), lang: 'th', ...body });

beforeAll(async () => {
  const base = await startFake();
  process.env.LINE_API_BASE = `${base}/line`;
  process.env.LINE_DATA_BASE = `${base}/linedata`;
  process.env.META_GRAPH_BASE = `${base}/meta`;
  process.env.TRANSLATOR_ENDPOINT = `${base}/tr`;
  process.env.TRANSLATOR_KEY = 'test-translator-key';
  process.env.TRANSLATOR_REGION = 'southeastasia';
  app = await startApp();
  chat = app.get(ChatService);
  ownerDb = createDb(process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental', 1);
  owner = await signupShop(app, `ch${s}`);
  other = await signupShop(app, `cx${s}`);
  staff = await addStaff(app, owner, `chst.${s}`);
});

afterAll(async () => {
  await app?.close();
  await ownerDb?.$client.end();
  await new Promise((r) => fake?.close(r));
  for (const k of ['LINE_API_BASE', 'LINE_DATA_BASE', 'META_GRAPH_BASE', 'TRANSLATOR_ENDPOINT', 'TRANSLATOR_KEY', 'TRANSLATOR_REGION']) delete process.env[k];
});

describe('เชื่อมช่องทาง (เจ้าของ)', () => {
  it('พนักงานเชื่อม/ดูการเชื่อมต่อไม่ได้', async () => {
    expect((await staff.put('/v1/chat/connections/line').set(json).send({ secret: LINE_SECRET, token: LINE_TOKEN })).status).toBe(403);
    expect((await staff.get('/v1/chat/connections')).status).toBe(403);
  });

  it('token ผิด = 400 ไม่บันทึก · provider แปลก ๆ = 400', async () => {
    const r = await owner.put('/v1/chat/connections/line').set(json).send({ secret: LINE_SECRET, token: 'bad-token-ABCDEFGHIJKLMNOPQRSTU' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('channel_token_invalid');
    expect((await owner.put('/v1/chat/connections/whatsapp').set(json).send({ secret: LINE_SECRET, token: LINE_TOKEN })).status).toBe(400);
    expect((await owner.get('/v1/chat/connections')).body.rows).toHaveLength(0);
  });

  it('เชื่อม LINE: ตรวจ token กับ LINE · เก็บแบบเข้ารหัส · ตอบแค่ 4 ตัวท้าย + webhook URL', async () => {
    const r = await owner.put('/v1/chat/connections/line').set(json).send({ secret: LINE_SECRET, token: LINE_TOKEN });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ provider: 'line', status: 'active', displayName: 'Island OA', externalId: BOT_ID, secretLast4: 'cdef', tokenLast4: 'WXYZ', webhookAutoSet: false });
    expect(JSON.stringify(r.body)).not.toContain(LINE_TOKEN);
    expect(JSON.stringify(r.body)).not.toContain(LINE_SECRET);
    lineHook = r.body.webhookUrl;
    expect(lineHook).toMatch(/\/api\/v1\/webhooks\/line\/[A-Za-z0-9_-]{43}$/);
    const db = await ownerDb.execute<{ secret_enc: string; token_enc: string }>(sql`select secret_enc, token_enc from chat_connections where external_id = ${BOT_ID}`);
    expect(db.rows[0]!.secret_enc).toMatch(/^v1\./);
    expect(db.rows[0]!.token_enc).not.toContain(LINE_TOKEN);
    const audit = await ownerDb.execute(sql`select 1 from audit_log where action = 'chat.connection_created' and after->>'externalId' = ${BOT_ID}`);
    expect(audit.rows).toHaveLength(1);
  });

  it('เชื่อม Messenger: ได้ page id + verify token · สมัครรับ webhook ของเพจให้', async () => {
    const r = await owner.put('/v1/chat/connections/messenger').set(json).send({ secret: META_SECRET, token: META_TOKEN });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ provider: 'messenger', externalId: PAGE_ID, webhookAutoSet: true });
    metaHook = r.body.webhookUrl;
    verifyToken = r.body.verifyToken;
    expect(verifyToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hits.some((h) => h.path === `/meta/${PAGE_ID}/subscribed_apps` && h.method === 'POST')).toBe(true);
  });

  it('ทดสอบการเชื่อมต่อ LINE ได้ยอดโควตาจาก LINE', async () => {
    const r = await owner.post('/v1/chat/connections/line/test').set(nobody);
    expect(r.body).toEqual({ ok: true, lineQuota: { limit: 300, used: 7 } });
  });
});

describe('webhook LINE', () => {
  it('key ไม่มีอยู่ = 404 · ลายเซ็นผิด = 401 ไม่บันทึก · ไม่มีลายเซ็น = 401', async () => {
    expect((await postLine([lineEvent('Uemma', 'x0', 'hi')], { key: 'A'.repeat(43) })).status).toBe(404);
    expect((await postLine([lineEvent('Uemma', 'x1', 'hi')], { secret: 'wrong-secret-xxxxxxxxxxxxxxxx' })).status).toBe(401);
    const raw = JSON.stringify({ destination: BOT_ID, events: [lineEvent('Uemma', 'x2', 'hi')] });
    expect((await request(app.getHttpServer()).post(hookPath(lineHook)).set('content-type', 'application/json').send(raw)).status).toBe(401);
    expect((await owner.get('/v1/chat/conversations')).body.rows).toHaveLength(0);
  });

  it('เพดานต่อ IP นับเฉพาะคำขอที่ล้ม (LINE/Meta ส่งทุกร้านจาก IP ชุดเดียวกัน) · ล้มครบ 60/นาที = 429', async () => {
    const kv = app.get<Redis>(VALKEY);
    const bad = 'rl:chat-webhook-bad-ip:127.0.0.1';
    await kv.del(bad);
    for (let i = 0; i < 5; i++) expect((await postLine([])).status).toBe(200);
    expect(await kv.get(bad)).toBeNull();
    await kv.set(bad, 59, 'EX', 60);
    expect((await postLine([], { secret: 'wrong-secret-xxxxxxxxxxxxxxxx' })).status).toBe(401);
    expect((await postLine([])).status).toBe(429);
    await kv.del(bad);
    expect((await postLine([])).status).toBe(200);
  });

  it('ปุ่ม Verify ของ LINE (events ว่าง) = 200', async () => {
    expect((await postLine([])).status).toBe(200);
  });

  it('ข้อความลูกค้าใหม่: บันทึก + ชื่อจาก LINE + ตอบรับอัตโนมัติด้วย reply token (ฟรี)', async () => {
    const r = await postLine([lineEvent('Uemma', 'm-100', 'Hello! Is a scooter available tomorrow morning?')]);
    expect(r.status).toBe(200);
    const c = await conversationOf(staff, 'Emma Larsen');
    expect(c).toMatchObject({ unread: 1 });
    const reply = hits.filter((h) => h.path === '/line/v2/bot/message/reply');
    expect(reply).toHaveLength(1);
    expect(JSON.parse(reply[0]!.body)).toMatchObject({ replyToken: 'rt-m-100' });
    const d = await staff.get(`/v1/chat/conversations/${c!.id}`);
    expect(d.body.conversation.foreign).toBe(true);
    expect(d.body.messages.map((m: { direction: string }) => m.direction)).toEqual(['in', 'auto']);
    expect(d.body.messages[1].body).toContain('3 เดือน');
  });

  it('LINE ส่งซ้ำ (redelivery) = ไม่เพิ่มข้อความ · ทักต่อเนื่อง = ไม่ตอบรับซ้ำ', async () => {
    await postLine([lineEvent('Uemma', 'm-100', 'Hello! Is a scooter available tomorrow morning?')]);
    await postLine([lineEvent('Uemma', 'm-101', 'How much per day?')]);
    const c = await conversationOf(staff, 'Emma Larsen');
    const d = await staff.get(`/v1/chat/conversations/${c!.id}`);
    expect(d.body.messages.filter((m: { direction: string }) => m.direction === 'in')).toHaveLength(2);
    expect(hits.filter((h) => h.path === '/line/v2/bot/message/reply')).toHaveLength(1);
  });

  it('destination ไม่ตรงกับบัญชีที่เชื่อม = ไม่บันทึก', async () => {
    await postLine([lineEvent('Uintruder', 'm-x', 'spoof')], { destination: 'Uotherbot' });
    expect(await conversationOf(owner, 'Emma Larsen')).toBeTruthy();
    const all = (await owner.get('/v1/chat/conversations')).body.rows;
    expect(all).toHaveLength(1);
  });

  it('ร้านอื่นไม่เห็นบทสนทนา (404) และไม่มีในรายการ', async () => {
    const c = await conversationOf(owner, 'Emma Larsen');
    expect((await other.get(`/v1/chat/conversations/${c!.id}`)).status).toBe(404);
    expect((await other.get('/v1/chat/conversations')).body.rows).toHaveLength(0);
    expect((await send(other, c!.id, { text: 'hi' })).status).toBe(404);
  });
});

describe('ตอบลูกค้า + โควตา LINE', () => {
  it('ลูกค้าเพิ่งทัก = ตอบฟรีด้วย reply token · ข้อความถัดไป (token ใช้แล้ว) = push นับโควตา 1 · clientId เดิม = ไม่ส่งซ้ำ', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const first = await send(staff, c!.id, { text: 'สวัสดีครับ' });
    expect(first.body).toMatchObject({ status: 'sent', via: 'reply' });
    const clientId = randomUUID();
    const r1 = await staff.post(`/v1/chat/conversations/${c!.id}/messages`).set(json).send({ clientId, text: 'Yes, available.', lang: 'en', originalText: 'ว่างครับ' });
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ status: 'sent', via: 'push', lang: 'en', originalText: 'ว่างครับ', direction: 'out' });
    const r2 = await staff.post(`/v1/chat/conversations/${c!.id}/messages`).set(json).send({ clientId, text: 'Yes, available.', lang: 'en' });
    expect(r2.body.id).toBe(r1.body.id);
    expect(hits.filter((h) => h.path === '/line/v2/bot/message/push')).toHaveLength(1);
    const sum = await staff.get('/v1/chat/summary');
    expect(sum.body.line).toMatchObject({ used: 1, quota: 300, level: 'ok' });
  });

  it('ลูกค้าเพิ่งทัก (reply token ยังไม่หมดอายุ) = ตอบฟรีด้วย reply ไม่นับโควตา', async () => {
    // ลูกค้าเงียบไปนาน → ไม่ตอบรับอัตโนมัติ (ปิดไว้) → token เหลือให้พนักงาน
    const set = await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: false, autoReplyText: 'x' });
    expect(set.status).toBe(200);
    await postLine([lineEvent('Uemma', 'm-102', 'Ok thanks')]);
    const c = await conversationOf(staff, 'Emma Larsen');
    const r = await send(staff, c!.id, { text: 'ยินดีครับ' });
    expect(r.body).toMatchObject({ status: 'sent', via: 'reply' });
    expect((await staff.get('/v1/chat/summary')).body.line.used).toBe(1);
  });

  it('LINE ตอบ error = ข้อความ failed และคืนโควตา (ไม่เสียโควตาฟรี)', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const used = (await staff.get('/v1/chat/summary')).body.line.used;
    const r = await send(staff, c!.id, { text: 'FAIL500 please' });
    expect(r.body).toMatchObject({ status: 'failed', errorCode: 'provider_error' });
    expect((await staff.get('/v1/chat/summary')).body.line.used).toBe(used);
  });

  it('กลุ่ม/ห้องแชตของ LINE ไม่รับ (รับเฉพาะแชต 1:1)', async () => {
    await postLine([{ ...lineEvent('Ugroupuser', 'g-1', 'group hi'), source: { type: 'group', groupId: 'Cgroup', userId: 'Ugroupuser' } }]);
    const rows = (await owner.get('/v1/chat/conversations')).body.rows as Array<{ preview: string }>;
    expect(rows.some((r) => r.preview === 'group hi')).toBe(false);
  });

  it('โควตาเต็ม = ไม่ส่ง (failed: line_quota_full) และไม่เรียก LINE', async () => {
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 1, lineQuotaWarn: true, autoReplyEnabled: false, autoReplyText: 'x' });
    const before = hits.filter((h) => h.path === '/line/v2/bot/message/push').length;
    const c = await conversationOf(staff, 'Emma Larsen');
    const r = await send(staff, c!.id, { text: 'อีกข้อความ' });
    expect(r.body).toMatchObject({ status: 'failed', errorCode: 'line_quota_full' });
    expect(hits.filter((h) => h.path === '/line/v2/bot/message/push').length).toBe(before);
    expect((await staff.get('/v1/chat/summary')).body.line).toMatchObject({ used: 1, quota: 1, level: 'full' });
  });

  it('พนักงานแก้ค่าตั้งไม่ได้', async () => {
    expect((await staff.put('/v1/chat/settings').set(json).send({ translateEnabled: false, autoTranslateIncoming: false, translateMonthlyCap: 0, lineMonthlyQuota: 0, lineQuotaWarn: false, autoReplyEnabled: false, autoReplyText: 'x' })).status).toBe(403);
  });

  it('ข้อความว่าง/ยาวเกิน/ช่องแปลก = 400', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    expect((await send(staff, c!.id, { text: '' })).status).toBe(400);
    expect((await send(staff, c!.id, { text: 'x'.repeat(2001) })).status).toBe(400);
    expect((await send(staff, c!.id, { text: 'hi', sentBy: randomUUID() })).status).toBe(400);
  });
});

describe('แปลภาษา', () => {
  it('ลูกค้าต่างชาติ + พิมพ์ไทย = ร่างอังกฤษ · ข้อความเดิมซ้ำ = ใช้ cache ไม่เสียโควตา', async () => {
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'สวัสดีค่ะ' });
    const c = await conversationOf(staff, 'Emma Larsen');
    const text = `รถว่างครับ พรุ่งนี้ 9 โมง ${s}`;
    const r1 = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text });
    expect(r1.body).toMatchObject({ translated: `EN:${text}`, defaultSend: 'en', reason: null, cached: false });
    const tr = hits.filter((h) => h.path.startsWith('/tr/translate'));
    expect(tr.at(-1)!.path).toContain('to=en');
    expect(tr.at(-1)!.path).toContain('from=th');
    // ส่งไปแปลแค่ตัวข้อความ ไม่มีชื่อ/รหัสลูกค้า
    expect(JSON.parse(tr.at(-1)!.body)).toEqual([{ text }]);
    const r2 = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text });
    expect(r2.body.cached).toBe(true);
    expect(hits.filter((h) => h.path.startsWith('/tr/translate'))).toHaveLength(tr.length);
    expect((await staff.get('/v1/chat/summary')).body.translate).toMatchObject({ available: true, used: [...text].length });
  });

  it('พนักงานพิมพ์อังกฤษเอง = ไม่แปล', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const r = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: 'See you tomorrow' });
    expect(r.body).toMatchObject({ translated: null, defaultSend: 'en', reason: 'already_english' });
  });

  it('พนักงานตั้งเป็นลูกค้าไทย = ไม่ร่างอังกฤษ', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ langOverride: 'thai' });
    const r = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: 'ว่างครับ' });
    expect(r.body).toMatchObject({ translated: null, defaultSend: 'th', reason: 'not_foreign' });
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ langOverride: null });
  });

  it('ปุ่ม "แปล" ใต้ข้อความลูกค้า: แปลเป็นไทยแล้วเก็บไว้ · กดซ้ำไม่เรียกบริการ', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const d = await staff.get(`/v1/chat/conversations/${c!.id}`);
    const msg = d.body.messages.find((m: { direction: string; body: string }) => m.direction === 'in' && m.body === 'How much per day?');
    const r = await staff.post(`/v1/chat/messages/${msg.id}/translate`).set(nobody);
    expect(r.body.translatedText).toBe('TH:How much per day?');
    expect(hits.at(-1)!.path).not.toContain('from=');
    const n = hits.length;
    await staff.post(`/v1/chat/messages/${msg.id}/translate`).set(nobody);
    expect(hits.length).toBe(n);
    const again = await staff.get(`/v1/chat/conversations/${c!.id}`);
    expect(again.body.messages.find((m: { id: string }) => m.id === msg.id).translatedText).toBe('TH:How much per day?');
  });

  it('โควตาแปลเต็ม = translate_quota_full ใน draft (ส่งไทยได้) · ปิดแปล = disabled', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 10, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'x' });
    const r = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: 'ข้อความใหม่ที่ยาวกว่าสิบตัวอักษร' });
    expect(r.body).toMatchObject({ translated: null, defaultSend: 'th', reason: 'quota_full' });
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: false, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'x' });
    const off = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: 'ข้อความใหม่' });
    expect(off.body).toMatchObject({ translated: null, reason: 'disabled' });
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'x' });
  });

  it('เพดานแปลรวมทั้งระบบเต็ม (บัญชี Azure เดียวใช้ทุกร้าน) = quota_full · โควตาของร้านถูกคืน', async () => {
    const kv = app.get<Redis>(VALKEY);
    const pk = `chat:tr:platform:${new Date().toISOString().slice(0, 7)}`;
    const before = await kv.get(pk);
    const c = await conversationOf(staff, 'Emma Larsen');
    const used = (await staff.get('/v1/chat/summary')).body.translate.used;
    await kv.set(pk, 1_900_000, 'EX', 600);
    try {
      const r = await staff.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: `เพดานรวม ${randomUUID().slice(0, 8)}` });
      // หน้าเว็บแสดง "โควตาแปลเดือนนี้หมด · ส่งไทยได้" ทั้ง quota_full และ translate_quota_full
      expect(r.body).toMatchObject({ translated: null, defaultSend: 'th', reason: 'translate_quota_full' });
      expect((await staff.get('/v1/chat/summary')).body.translate.used).toBe(used);
    } finally {
      if (before === null) await kv.del(pk);
      else await kv.set(pk, before, 'EX', 40 * 86_400);
    }
  });

  it('เจ้าของตั้งเพดานแปลเกินเพดานต่อร้านของระบบ = ใช้เพดานของระบบ', async () => {
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 2_000_000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'x' });
    expect((await staff.get('/v1/chat/summary')).body.translate.cap).toBe(200_000);
    await owner.put('/v1/chat/settings').set(json).send({ translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: true, autoReplyText: 'x' });
  });

  it('แปลข้อความของร้านอื่นไม่ได้', async () => {
    const c = await conversationOf(owner, 'Emma Larsen');
    const d = await owner.get(`/v1/chat/conversations/${c!.id}`);
    const msg = d.body.messages.find((m: { direction: string }) => m.direction === 'in');
    expect((await other.post(`/v1/chat/messages/${msg.id}/translate`).set(nobody)).status).toBe(404);
    expect((await other.post('/v1/chat/translate/draft').set(json).send({ conversationId: c!.id, text: 'ว่างครับ' })).status).toBe(404);
  });
});

describe('บทสนทนา: ผูกลูกค้า/สัญญา · ข้อพิพาท', () => {
  it('ผูกลูกค้าของร้านตัวเองได้ · ของร้านอื่น = 404', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const mine = await staff.post('/v1/customers').set(json).send({ fullName: 'Emma Larsen', kind: 'foreign', nationality: 'DK' });
    expect(mine.status).toBe(201);
    const ok = await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ customerId: mine.body.id });
    expect(ok.body.customerId).toBe(mine.body.id);
    const theirs = await other.post('/v1/customers').set(json).send({ fullName: 'Other', kind: 'foreign' });
    expect((await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ customerId: theirs.body.id })).status).toBe(404);
  });

  it('เปิด/ปิดข้อพิพาท = บันทึกประวัติ · ปิดแล้วมีวันปิด', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ disputeOpen: true });
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ disputeOpen: false });
    const d = await staff.get(`/v1/chat/conversations/${c!.id}`);
    expect(d.body.conversation.disputeOpen).toBe(false);
    expect(d.body.conversation.disputeClosedAt).toBeTruthy();
    const a = await ownerDb.execute(sql`select action from audit_log where entity_id = ${c!.id} order by created_at`);
    expect(a.rows.map((r) => (r as { action: string }).action)).toEqual(['chat.dispute_opened', 'chat.dispute_closed']);
  });

  it('ผูก/ตัดสัญญาออกจากแชต = บันทึกประวัติ (ตัดสัญญา = risky เพราะเริ่มนับ 90 วันทันที)', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'K-', pricePerDay: 25_000 });
    const asset = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
    const cust = await owner.post('/v1/customers').set(json).send({ fullName: 'Chat Renter' });
    const rentalId = randomUUID();
    expect((await owner.post('/v1/rentals').set(json).send({ id: rentalId, customerId: cust.body.id, days: 1, items: [{ assetId: asset.body.id }] })).status).toBe(201);
    expect((await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ rentalId })).status).toBe(200);
    expect((await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ rentalId: null })).status).toBe(200);
    const a = await ownerDb.execute<{ action: string; risk: string }>(sql`select action, risk from audit_log where entity_id = ${c!.id} and action like 'chat.rental_%' order by created_at`);
    expect(a.rows).toEqual([
      { action: 'chat.rental_linked', risk: 'normal' },
      { action: 'chat.rental_unlinked', risk: 'risky' },
    ]);
  });

  it('อ่านแล้ว = ยังไม่อ่านเป็น 0 · พนักงานลบบทสนทนาไม่ได้', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    await staff.post(`/v1/chat/conversations/${c!.id}/read`).set(nobody);
    expect((await conversationOf(staff, 'Emma Larsen'))!.unread).toBe(0);
    expect((await staff.delete(`/v1/chat/conversations/${c!.id}`).set(nobody)).status).toBe(403);
  });
});

describe('รูปจากลูกค้า', () => {
  it('รูป LINE: ดึงผ่าน API (image/jpeg) · ไฟล์ที่ไม่ใช่รูป = 404', async () => {
    await postLine([lineEvent('Uemma', 'img-ok', '', { message: { id: 'img-ok', type: 'image' } }), lineEvent('Uemma', 'img-html', '', { message: { id: 'img-html', type: 'image' } })]);
    const c = await conversationOf(staff, 'Emma Larsen');
    const d = await staff.get(`/v1/chat/conversations/${c!.id}`);
    const imgs = d.body.messages.filter((m: { kind: string }) => m.kind === 'image');
    expect(imgs.every((m: { hasContent: boolean; body: string }) => m.hasContent && m.body === '')).toBe(true);
    const okRes = await staff.get(`/v1/chat/messages/${imgs[0].id}/content`);
    expect(okRes.status).toBe(200);
    expect(okRes.headers['content-type']).toBe('image/jpeg');
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect((await staff.get(`/v1/chat/messages/${imgs[1].id}/content`)).status).toBe(404);
    expect((await other.get(`/v1/chat/messages/${imgs[0].id}/content`)).status).toBe(404);
  });
});

describe('Messenger', () => {
  it('ยืนยัน webhook: verify token ถูก = ตอบ challenge เป็นข้อความล้วน · ผิด = 403 · challenge แปลก = 403', async () => {
    const p = hookPath(metaHook);
    const ok = await request(app.getHttpServer()).get(p).query({ 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken, 'hub.challenge': '1158201444' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('1158201444');
    expect(ok.headers['content-type']).toMatch(/^text\/plain/);
    expect((await request(app.getHttpServer()).get(p).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })).status).toBe(403);
    expect((await request(app.getHttpServer()).get(p).query({ 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken, 'hub.challenge': '<script>' })).status).toBe(403);
  });

  it('ลายเซ็นผิด = 401 · ข้อความเพจส่งเอง (echo) ไม่บันทึก · ข้อความลูกค้า = บันทึก + ชื่อ', async () => {
    const msg = { sender: { id: 'psid-lukas' }, recipient: { id: PAGE_ID }, timestamp: Date.now(), message: { mid: 'mid.1', text: 'Hi, can I rent a scooter for 3 days?' } };
    expect((await postMeta([msg], { secret: 'wrong-secret-yyyyyyyyyyyyyyyy' })).status).toBe(401);
    await postMeta([{ sender: { id: PAGE_ID }, recipient: { id: 'psid-lukas' }, timestamp: Date.now(), message: { mid: 'mid.echo', text: 'from page', is_echo: true } }]);
    expect(await conversationOf(owner, 'from page')).toBeUndefined();
    expect((await postMeta([msg])).status).toBe(200);
    const c = await conversationOf(staff, 'Lukas Becker');
    expect(c).toBeTruthy();
    const r = await send(staff, c!.id, { text: 'Yes we can.', lang: 'en' });
    expect(r.body).toMatchObject({ status: 'sent', via: 'send' });
    const out = hits.filter((h) => h.path === '/meta/me/messages').at(-1)!;
    expect(JSON.parse(out.body)).toMatchObject({ recipient: { id: 'psid-lukas' }, messaging_type: 'RESPONSE', message: { text: 'Yes we can.' } });
  });

  it('เพจอื่นที่ไม่ได้เชื่อม = ไม่บันทึก', async () => {
    await postMeta([{ sender: { id: 'psid-x' }, recipient: { id: 'other' }, timestamp: Date.now(), message: { mid: 'mid.x', text: 'x' } }], { pageId: 'otherpage' });
    const rows = (await owner.get('/v1/chat/conversations')).body.rows as Array<{ provider: string }>;
    expect(rows.filter((r) => r.provider === 'messenger')).toHaveLength(1);
  });

  it('เกิน 24 ชม. หลังลูกค้าทักล่าสุด = ส่งไม่ได้ (messenger_window_closed)', async () => {
    await postMeta([{ sender: { id: 'psid-old' }, recipient: { id: PAGE_ID }, timestamp: Date.now() - 3 * 24 * 3600_000, message: { mid: 'mid.old', text: 'old message' } }]);
    const rows = (await owner.get('/v1/chat/conversations')).body.rows as Array<{ id: string; preview: string }>;
    const c = rows.find((r) => r.preview === 'old message')!;
    const d = await staff.get(`/v1/chat/conversations/${c.id}`);
    expect(d.body.conversation.canSend).toBe(false);
    const r = await send(staff, c.id, { text: 'hello' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('messenger_window_closed');
  });
});

describe('ร้านส่งรูปถึงลูกค้า', () => {
  // JPEG เล็ก ๆ ที่ผ่านการตรวจหัวไฟล์ (FF D8 FF)
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]);
  const upload = (agent: Agent, convId: string, file: Buffer, clientId = randomUUID(), name = 'a.jpg') =>
    agent.post(`/v1/chat/conversations/${convId}/images`).set(nobody).field('clientId', clientId).attach('file', file, { filename: name, contentType: 'image/jpeg' });
  const tokenOf = (url: string) => url.split('/chat-media/')[1]!;

  it('LINE: ส่งรูป = ข้อความรูปพร้อมลิงก์ https สาธารณะ · LINE ดึงรูปได้ · token ผิด = 404 · ส่งซ้ำ clientId เดิมไม่ส่งซ้ำ', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const before = hits.filter((h) => h.path === '/line/v2/bot/message/push' || h.path === '/line/v2/bot/message/reply').length;
    const clientId = randomUUID();
    const r = await upload(staff, c!.id, jpeg, clientId);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'image', direction: 'out', status: 'sent', hasContent: true, body: '' });
    const sent = hits.filter((h) => h.path === '/line/v2/bot/message/push' || h.path === '/line/v2/bot/message/reply');
    expect(sent.length).toBe(before + 1);
    const msg = (JSON.parse(sent.at(-1)!.body) as { messages: Array<{ type: string; originalContentUrl: string; previewImageUrl: string }> }).messages[0]!;
    expect(msg.type).toBe('image');
    expect(msg.originalContentUrl).toMatch(/\/api\/v1\/public\/chat-media\/[A-Za-z0-9_-]{43}$/);
    expect(msg.previewImageUrl).toBe(msg.originalContentUrl);
    const pub = await request(app.getHttpServer()).get(`/v1/public/chat-media/${tokenOf(msg.originalContentUrl)}`).buffer(true);
    expect(pub.status).toBe(200);
    expect(pub.headers['content-type']).toBe('image/jpeg');
    expect(pub.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(pub.body as Buffer).equals(jpeg)).toBe(true);
    expect((await request(app.getHttpServer()).get(`/v1/public/chat-media/${'A'.repeat(43)}`)).status).toBe(404);
    expect((await request(app.getHttpServer()).get('/v1/public/chat-media/short')).status).toBe(404);
    // ส่งซ้ำ (เน็ตหลุด) = ผลเดิม ไม่ยิงไป LINE อีก ไม่เก็บไฟล์ใหม่
    const again = await upload(staff, c!.id, jpeg, clientId);
    expect(again.body.id).toBe(r.body.id);
    expect(hits.filter((h) => h.path === '/line/v2/bot/message/push' || h.path === '/line/v2/bot/message/reply').length).toBe(before + 1);
    const files = await ownerDb.execute<{ n: number }>(sql`select count(*)::int as n from media where kind = 'chat_image' and org_id = (select org_id from chat_conversations where id = ${c!.id})`);
    expect(files.rows[0]!.n).toBe(1);
    // พนักงานร้านเห็นรูปที่ส่งในแชต · ร้านอื่นไม่เห็น
    const mine = await staff.get(`/v1/chat/messages/${r.body.id}/content`).buffer(true);
    expect(mine.status).toBe(200);
    expect((await other.get(`/v1/chat/messages/${r.body.id}/content`)).status).toBe(404);
    // ในรายการแชตขึ้น "📷 รูปภาพ"
    expect((await staff.get('/v1/chat/conversations')).body.rows.find((x: { id: string }) => x.id === c!.id).preview).toBe('📷 รูปภาพ');
  });

  it('ไม่ใช่รูป JPEG/PNG = 415 · ใหญ่เกิน 1 MB = ปัด · ร้านอื่น = 404', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    expect((await upload(staff, c!.id, Buffer.from('<svg onload=alert(1)>'), randomUUID(), 'x.jpg')).status).toBe(415);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]);
    expect((await upload(staff, c!.id, webp)).status).toBe(415);
    const big = await upload(staff, c!.id, Buffer.concat([jpeg, Buffer.alloc(1024 * 1024)]));
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(big.status).toBeLessThan(500);
    expect((await upload(other, c!.id, jpeg)).status).toBe(404);
  });

  it('Messenger: ส่งรูปเป็น attachment ลิงก์ของเรา', async () => {
    const c = await conversationOf(staff, 'Lukas Becker');
    const r = await upload(staff, c!.id, jpeg);
    expect(r.body).toMatchObject({ kind: 'image', status: 'sent', via: 'send' });
    const out = JSON.parse(hits.filter((h) => h.path === '/meta/me/messages').at(-1)!.body) as { message: { attachment: { type: string; payload: { url: string } } } };
    expect(out.message.attachment.type).toBe('image');
    expect(out.message.attachment.payload.url).toMatch(/\/api\/v1\/public\/chat-media\//);
  });

  it('ฐานข้อมูลกันผูกไฟล์อื่น (เอกสาร/พาสปอร์ต) เป็นรูปแชตที่ออกลิงก์สาธารณะ', async () => {
    const r = await ownerDb.execute<{ id: string; org_id: string; conversation_id: string }>(sql`select m.id, m.org_id, m.conversation_id from chat_messages m where m.media_id is not null limit 1`);
    const m = r.rows[0]!;
    const doc = await ownerDb.execute<{ id: string }>(
      sql`insert into media (org_id, kind, storage_key, content_type, size_bytes, created_by) select ${m.org_id}, 'document', ${`x/${randomUUID()}`}, 'image/jpeg', 10, created_by from media where kind = 'chat_image' and org_id = ${m.org_id} limit 1 returning id`,
    );
    const why = (p: Promise<unknown>) => p.then(() => 'ok', (e: { cause?: { message?: string } }) => e.cause?.message ?? String(e));
    expect(
      await why(ownerDb.execute(sql`insert into chat_messages (org_id, conversation_id, direction, kind, body, status, media_id, media_token_hash) values (${m.org_id}, ${m.conversation_id}, 'out', 'image', '', 'sent', ${doc.rows[0]!.id}, ${'a'.repeat(64)})`)),
    ).toMatch(/chat_media_invalid/);
    expect(await why(ownerDb.execute(sql`update chat_messages set media_token_hash = ${'b'.repeat(64)} where id = ${m.id}`))).toMatch(/chat_media_frozen/);
  });
});

describe('เลิกเชื่อม', () => {
  it('เลิกเชื่อม LINE: webhook = 404 · ส่งไม่ได้ · แชตเดิมยังอยู่ · มีประวัติ', async () => {
    const del = await owner.delete('/v1/chat/connections/line').set(nobody);
    expect(del.status).toBe(204);
    expect((await postLine([lineEvent('Uemma', 'm-200', 'still there?')])).status).toBe(404);
    const c = await conversationOf(staff, 'Emma Larsen');
    expect(c).toBeTruthy();
    const r = await send(staff, c!.id, { text: 'hi' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('chat_channel_disconnected');
    const a = await ownerDb.execute(sql`select 1 from audit_log where action = 'chat.connection_disabled'`);
    expect(a.rows.length).toBeGreaterThan(0);
  });

  it('เชื่อมใหม่ = ใช้ webhook URL เดิม · รับข้อความได้อีก', async () => {
    const r = await owner.put('/v1/chat/connections/line').set(json).send({ secret: LINE_SECRET, token: LINE_TOKEN });
    expect(r.body.webhookUrl).toBe(lineHook);
    expect((await postLine([lineEvent('Uemma', 'm-201', 'back again')])).status).toBe(200);
  });
});

describe('รายการแชต: ยังไม่ตอบ + ตัวอย่างข้อความ', () => {
  it('เปิดอ่านแล้วยังอยู่ใน "ยังไม่ตอบ" จนกว่าร้านจะตอบ · ตอบรับอัตโนมัติไม่นับว่าตอบ · รูปแสดงเป็น "📷 รูปภาพ" ไม่ใช่ค่าดิบ', async () => {
    await postLine([lineEvent('Uwait', 'w-1', 'Hello, anyone there?')]);
    const waiting = async () => (await staff.get('/v1/chat/conversations?filter=waiting')).body.rows as Array<{ id: string; displayName: string; preview: string }>;
    const c = (await waiting()).find((r) => r.displayName === 'Emma Larsen' || r.preview === 'Hello, anyone there?');
    expect(c).toBeTruthy();
    await staff.post(`/v1/chat/conversations/${c!.id}/read`).set(nobody);
    expect((await waiting()).some((r) => r.id === c!.id)).toBe(true);
    const sum = (await staff.get('/v1/chat/summary')).body;
    expect(sum.waiting).toBeGreaterThan(0);
    await postLine([lineEvent('Uwait', 'w-img', '', { message: { id: 'w-img', type: 'image' } })]);
    expect((await waiting()).find((r) => r.id === c!.id)!.preview).toBe('📷 รูปภาพ');
    const r = await send(staff, c!.id, { text: 'Yes, we are here.', lang: 'en' });
    expect(r.body.status).toBe('sent');
    expect((await waiting()).some((x) => x.id === c!.id)).toBe(false);
  });
});

describe('ปุ่มด่วนในช่องพิมพ์', () => {
  it('ตั้งตำแหน่งร้านได้เฉพาะลิงก์ Google/Apple Maps แบบ https', async () => {
    expect((await owner.patch('/v1/settings').set(json).send({ mapUrl: 'https://evil.example/maps' })).status).toBe(400);
    expect((await owner.patch('/v1/settings').set(json).send({ mapUrl: 'http://maps.app.goo.gl/x' })).status).toBe(400);
    expect((await staff.patch('/v1/settings').set(json).send({ mapUrl: 'https://maps.app.goo.gl/x' })).status).toBe(403);
    const ok = await owner.patch('/v1/settings').set(json).send({ shopAddress: '12 Sairee Beach, Koh Tao', mapUrl: 'https://maps.app.goo.gl/AbC123' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ shopAddress: '12 Sairee Beach, Koh Tao', mapUrl: 'https://maps.app.goo.gl/AbC123' });
  });

  it('ลูกค้าต่างชาติไม่ผูกสัญญา: ตำแหน่งร้าน + รถว่างพร้อมราคา เป็นภาษาอังกฤษ', async () => {
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 120_000 });
    await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
    const c = await conversationOf(staff, 'Emma Larsen');
    const q = (await staff.get(`/v1/chat/conversations/${c!.id}/quick`)).body as { lang: string; items: Array<{ key: string; text: string }> };
    expect(q.lang).toBe('en');
    expect(q.items.map((i) => i.key)).toEqual(['location', 'prices']);
    expect(q.items[0]!.text).toContain('https://maps.app.goo.gl/AbC123');
    expect(q.items[1]!.text).toContain('• ATV  THB 1,200/day');
  });

  it('ผูกสัญญาแล้ว: ยอดบิล + แจ้งเวลาคืน (ไม่มีรถว่าง+ราคา)', async () => {
    const c = await conversationOf(staff, 'Emma Larsen');
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Scoopy', tracking: 'unit', codePrefix: 'S-', pricePerDay: 30_000 });
    const asset = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
    const cust = await owner.post('/v1/customers').set(json).send({ fullName: 'Quick Renter' });
    const rentalId = randomUUID();
    expect((await owner.post('/v1/rentals').set(json).send({ id: rentalId, customerId: cust.body.id, days: 2, items: [{ assetId: asset.body.id }] })).status).toBe(201);
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ rentalId });
    const q = (await staff.get(`/v1/chat/conversations/${c!.id}/quick`)).body as { items: Array<{ key: string; text: string }> };
    expect(q.items.map((i) => i.key)).toEqual(['bill', 'return', 'location']);
    expect(q.items[0]!.text).toMatch(/Total THB 600[\s\S]*Balance due THB 600/);
    expect(q.items[1]!.text).toMatch(/please return Scoopy S-\d+ by/);
    await staff.patch(`/v1/chat/conversations/${c!.id}`).set(json).send({ rentalId: null });
  });

  it('ลูกค้าไทย = ข้อความไทย · ร้านอื่นเรียกแชตนี้ไม่ได้', async () => {
    await postLine([lineEvent('Uthai-quick', 'tq-1', 'สวัสดีครับ มีรถว่างไหมครับ')]);
    const rows = (await staff.get('/v1/chat/conversations')).body.rows as Array<{ id: string; preview: string }>;
    const c = rows.find((r) => r.preview === 'สวัสดีครับ มีรถว่างไหมครับ')!;
    const q = (await staff.get(`/v1/chat/conversations/${c.id}/quick`)).body as { lang: string; items: Array<{ key: string; text: string }> };
    expect(q.lang).toBe('th');
    expect(q.items.find((i) => i.key === 'location')!.text.startsWith('ที่ตั้งร้าน')).toBe(true);
    expect((await other.get(`/v1/chat/conversations/${c.id}/quick`)).status).toBe(404);
  });
});
