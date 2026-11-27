// กันบอทหน้าจองออนไลน์ (Cloudflare Turnstile) · ใช้เซิร์ฟเวอร์จำลองแทน Cloudflare
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { json, signupShop, startApp, suffix, type Agent } from './helpers.js';

const SITE = '0x4AAAAAAAtestSiteKey';
const SECRET = '0x4AAAAAAAtestSecretKey_abcdef';
let fake: Server;
let mode: 'ok' | 'fail' | 'down' | 'wrong-action' = 'ok';
const seen: URLSearchParams[] = [];
let app: INestApplication;
let owner: Agent;
let valkey: Redis;
const s = suffix();
const slug = `shop-${s}`;
let typeId = '';
const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const pub = () => request(app.getHttpServer());

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const p = new URLSearchParams(body);
      seen.push(p);
      if (mode === 'down') {
        res.writeHead(502);
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      const good = p.get('secret') === SECRET && p.get('response') === 'good-token' && mode !== 'fail';
      res.end(JSON.stringify(good ? { success: true, action: mode === 'wrong-action' ? 'signup' : 'booking', hostname: 'x' } : { success: false, 'error-codes': ['invalid-input-response'] }));
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  process.env.TURNSTILE_SITE_KEY = SITE;
  process.env.TURNSTILE_SECRET_KEY = SECRET;
  process.env.TURNSTILE_VERIFY_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/siteverify`;
  app = await startApp();
  valkey = new Redis(process.env.VALKEY_URL!);
  owner = await signupShop(app, s);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 })).body.id;
  for (let i = 0; i < 3; i++) await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId });
  expect((await owner.patch('/v1/settings').set(json).send({ publicBookingEnabled: true })).status).toBe(200);
});

afterAll(async () => {
  await valkey?.quit();
  await app?.close();
  await new Promise((r) => fake?.close(r));
  for (const k of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_VERIFY_URL']) delete process.env[k];
});

const shopSlug = () => slug;

describe('Turnstile หน้าจองออนไลน์', () => {
  it('หน้าจองได้ site key (ค่าสาธารณะ) · ไม่มี secret หลุดออกไป', async () => {
    const r = await pub().get(`/v1/public/shops/${shopSlug()}`);
    expect(r.status).toBe(200);
    expect(r.body.turnstileSiteKey).toBe(SITE);
    expect(JSON.stringify(r.body)).not.toContain(SECRET);
  });

  it('ไม่มี token = 400 captcha_required · token ผิด = 400 captcha_failed · ไม่มีการจองเกิดขึ้น', async () => {
    const before = (await owner.get('/v1/bookings')).body;
    const none = await pub().post(`/v1/public/shops/${shopSlug()}/bookings`).set(json).send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 001', hasLicense: true, pickupAt: hours(80), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '' });
    expect(none.status).toBe(400);
    expect(none.body.error).toBe('captcha_required');
    const bad = await pub().post(`/v1/public/shops/${shopSlug()}/bookings`).set(json).send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 002', hasLicense: true, pickupAt: hours(80), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '', turnstileToken: 'bot-token' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('captcha_failed');
    expect((await owner.get('/v1/bookings')).body).toEqual(before);
  });

  it('token ถูก = จองได้ · ส่ง secret + IP ไปตรวจกับ Cloudflare · token ไม่ถูกเก็บในการจอง', async () => {
    mode = 'ok';
    const r = await pub()
      .post(`/v1/public/shops/${shopSlug()}/bookings`)
      .set(json)
      .send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 003', hasLicense: true, pickupAt: hours(90), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '', turnstileToken: 'good-token' });
    expect(r.status).toBe(201);
    const last = seen.at(-1)!;
    expect(last.get('secret')).toBe(SECRET);
    expect(last.get('response')).toBe('good-token');
    expect(last.get('remoteip')).toBeTruthy();
    const view = await pub().get(`/v1/public/bookings/${r.body.manageToken}`);
    expect(JSON.stringify(view.body)).not.toContain('good-token');
  });

  it('token ของหน้าอื่น (action ไม่ตรง) = ไม่รับ', async () => {
    mode = 'wrong-action';
    const r = await pub().post(`/v1/public/shops/${shopSlug()}/bookings`).set(json).send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 004', hasLicense: true, pickupAt: hours(100), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '', turnstileToken: 'good-token' });
    expect(r.body.error).toBe('captcha_failed');
    mode = 'ok';
  });

  it('Cloudflare ล่ม = 503 captcha_unavailable (ไม่เปิดทางให้บอท)', async () => {
    mode = 'down';
    const r = await pub().post(`/v1/public/shops/${shopSlug()}/bookings`).set(json).send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 005', hasLicense: true, pickupAt: hours(110), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '', turnstileToken: 'good-token' });
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('captcha_unavailable');
    mode = 'ok';
  });

  it('token ผิดไม่กินเพดานต่อเบอร์/ต่อร้าน', async () => {
    await valkey.del(...((await valkey.keys('rl:pub-book-*')) as string[]).concat('rl:none'));
    for (let i = 0; i < 6; i++) {
      await valkey.del(...((await valkey.keys('rl:pub-book-ip:*')) as string[]).concat('rl:none'));
      await pub().post(`/v1/public/shops/${shopSlug()}/bookings`).set(json).send({ fullName: 'Ana Silva', whatsapp: '+351 912 000 006', hasLicense: true, pickupAt: hours(120), days: 1, items: [{ typeId, quantity: 1 }], startedAt: Date.now() - 10_000, website: '', turnstileToken: 'bot' });
    }
    expect(await valkey.get(`rl:pub-book-shop:${shopSlug()}`)).toBeNull();
    expect(await valkey.get('rl:pub-book-phone:351912000006'.slice(-9))).toBeNull();
  });
});

describe('ค่าตั้งของ Turnstile', () => {
  it('production ต้องตั้ง site key กับ secret คู่กัน และที่ตรวจต้องเป็น https', () => {
    const key = () => randomBytes(32).toString('base64');
    const prod = { ...process.env, NODE_ENV: 'production', TOTP_ENC_KEY: key(), CHANNEL_ENC_KEY: key() };
    expect(() => loadConfig({ ...prod, TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_VERIFY_URL: 'https://challenges.cloudflare.com/turnstile/v0/siteverify' })).not.toThrow();
    expect(() => loadConfig({ ...prod, TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: '' })).toThrow(/TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY/);
    expect(() => loadConfig({ ...prod, TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_VERIFY_URL: 'http://evil.example/' })).toThrow(/TURNSTILE_VERIFY_URL must be https/);
  });
});
