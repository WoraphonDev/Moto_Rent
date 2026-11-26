// QA (เจ้ไก่) · กวาดทุก route ของ API อัตโนมัติจากตาราง route ของ Nest
// 1) ไม่มี cookie → ทุก route ที่มี guard ต้องได้ 401 · route ที่ไม่มี guard ต้องอยู่ในรายการสาธารณะที่ตรวจแล้วเท่านั้น
// 2) พนักงาน (staff) → route ที่ @Roles ไม่รวม staff ต้องได้ 403 ก่อนถึงตัวงาน
// 3) cookie ร้าน → /v1/ops/* ไม่ได้ (401/403)
// 4) ร้าน A ใช้ id ของร้าน B → ไม่เห็นข้อมูลร้าน B · ข้อมูลร้าน B ไม่เปลี่ยน
// 5) body แปลก ๆ ทุก route ที่เปลี่ยนข้อมูล → ไม่มี 5xx
// route ใหม่ที่เพิ่มเข้ามาจะถูกตรวจอัตโนมัติ ไม่ต้องแก้เทสต์
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, GUARDS_METADATA } from '@nestjs/common/constants.js';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLES_KEY, type Role } from '../src/auth/context.js';
import { addStaff, json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  guards: string[];
  roles: Role[] | undefined;
}

const METHODS: Partial<Record<RequestMethod, Route['method']>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.DELETE]: 'delete',
};

/** route ที่ไม่มี guard โดยตั้งใจ (สมัคร/เข้าระบบ/ลิงก์ในอีเมล/หน้าสาธารณะ) · ตรวจทีละตัวแล้ว */
const PUBLIC_ALLOWED = [
  /^get \/health$/,
  /^get \/(ready|healthz|readyz)$/,
  /^(get|post) \/v1\/auth\/(login|login\/totp|pending|signup|signup\/resolve)$/,
  /^(get|post) \/v1\/auth\/(recovery|email|password|reset|sign|forgot)/,
  /^(get|post) \/v1\/invitations\/:[a-zA-Z]+(\/accept)?$/,
  /^(get|post) \/v1\/public\//,
  /^(get|post) \/v1\/ops\/auth\/login$/,
  /^(get|post) \/v1\/ops\/auth\/invite\/:token(\/accept)?$/,
  /^get \/v1\/support\/contact$/,
  // ADR 0003 · webhook ของ LINE/Meta (ไม่มี session) · URL มี key สุ่ม 256 บิต + ตรวจลายเซ็นกับ body ดิบ (test/chat.e2e.test.ts)
  /^(get|post) \/v1\/webhooks\/(line|meta)\/:key$/,
];

function joinPath(a: string | string[] | undefined, b: string | string[] | undefined): string {
  const one = (x: string | string[] | undefined) => (Array.isArray(x) ? x[0] : x) ?? '';
  const p = `/${one(a)}/${one(b)}`.replace(/\/+/g, '/').replace(/\/$/, '');
  return p || '/';
}

function collectRoutes(app: INestApplication): Route[] {
  const scanner = new MetadataScanner();
  const out: Route[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: unknown[]) => unknown) | undefined;
      if (!ctrl?.prototype) continue;
      const base = Reflect.getMetadata(PATH_METADATA, ctrl);
      const classGuards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, ctrl) ?? [];
      const classRoles: Role[] | undefined = Reflect.getMetadata(ROLES_KEY, ctrl);
      for (const name of scanner.getAllMethodNames(ctrl.prototype)) {
        const handler = (ctrl.prototype as Record<string, unknown>)[name] as object;
        const m = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        const sub = Reflect.getMetadata(PATH_METADATA, handler);
        if (m === undefined || sub === undefined) continue;
        const method = METHODS[m];
        if (!method) continue;
        const guards = [...classGuards, ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]) ?? [])].map(
          (g) => (g as { name?: string }).name ?? String(g),
        );
        out.push({ method, path: joinPath(base, sub), guards, roles: Reflect.getMetadata(ROLES_KEY, handler) ?? classRoles });
      }
    }
  }
  return out;
}

const key = (r: Route) => `${r.method} ${r.path}`;
const fill = (path: string, id: () => string) => path.replace(/:[a-zA-Z]+/g, () => id());
const isOps = (r: Route) => r.path.startsWith('/v1/ops');
const xff = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

function send(agent: Agent | ReturnType<typeof request>, r: Route, path: string, body?: unknown) {
  const req = (agent as unknown as Record<string, (p: string) => request.Test>)[r.method]!(path).set('x-forwarded-for', xff());
  if (body === undefined || r.method === 'get') return req.set(nobody);
  return req.set(json).set(nobody).send(body as object);
}

let app: INestApplication;
let routes: Route[];
let ownerA: Agent;
let staffA: Agent;
let ownerB: Agent;
const B: Record<string, string> = {};
const MARK = `QAB${suffix()}`;

beforeAll(async () => {
  app = await startApp();
  routes = collectRoutes(app);
  const s = suffix();
  ownerA = await signupShop(app, `qa${s}a`);
  staffA = await addStaff(app, ownerA, `qast.${s}`);
  ownerB = await signupShop(app, `qa${s}b`);

  // ข้อมูลร้าน B ที่มีคำเฉพาะ (MARK) ไว้ตรวจว่ารั่วไปร้าน A ไหม
  const t = await ownerB.post('/v1/asset-types').set(json).send({ name: `${MARK} Click`, tracking: 'unit', codePrefix: 'Q-', pricePerDay: 25_000 });
  B.assetType = t.body.id;
  const a = await ownerB.post('/v1/assets').set(json).send({ assetTypeId: B.assetType, model: `${MARK} model`, plate: 'QA 9999' });
  B.asset = a.body.id;
  const today = new Date().toISOString().slice(0, 10);
  const c = await ownerB.post('/v1/customers').set(json).send({ fullName: `${MARK} Customer`, nationality: 'DK', hotelRoom: '909', checkoutDate: today, phone: '+4599999999' });
  B.customer = c.body.id;
  B.rental = randomUUID();
  const r = await ownerB.post('/v1/rentals').set(json).send({ id: B.rental, customerId: B.customer, days: 2, items: [{ assetId: B.asset }] });
  if (r.status !== 201) throw new Error(`B rental failed ${r.status} ${JSON.stringify(r.body)}`);
  B.org = (await ownerB.get('/v1/auth/me')).body.org?.id;
}, 120_000);

afterAll(async () => {
  await app?.close();
});

describe('QA sweep · ตาราง route', () => {
  it('อ่านตาราง route ได้ครบ (กันเทสต์นี้ว่างเปล่าโดยไม่รู้ตัว)', () => {
    expect(routes.length).toBeGreaterThan(150);
  });

  it('route ที่ไม่มี guard ต้องเป็น route สาธารณะที่ตรวจแล้วเท่านั้น', () => {
    const open = routes.filter((r) => r.guards.length === 0).map(key);
    const unexpected = open.filter((k) => !PUBLIC_ALLOWED.some((re) => re.test(k)));
    expect(unexpected, `route ไม่มี guard ที่ไม่อยู่ในรายการสาธารณะ:\n${unexpected.join('\n')}`).toEqual([]);
  });

  it('@Roles ใช้กับ route ที่มี SessionGuard เท่านั้น (ไม่งั้น Roles ไม่ถูกตรวจ)', () => {
    const bad = routes.filter((r) => r.roles && !r.guards.includes('SessionGuard') && !isOps(r)).map(key);
    expect(bad).toEqual([]);
  });
});

describe('QA sweep · ไม่มี cookie', () => {
  it('ทุก route ที่มี guard ตอบ 401 · ไม่มี 5xx', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.guards.length > 0)) {
      const res = await send(request(app.getHttpServer()), r, fill(r.path, randomUUID), r.method === 'get' ? undefined : {});
      if (res.status !== 401) bad.push(`${key(r)} → ${res.status} ${JSON.stringify(res.body).slice(0, 80)}`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
  }, 120_000);

  it('route สาธารณะ: ไม่มี 5xx เมื่อส่ง id/body มั่ว', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.guards.length === 0)) {
      for (const body of [undefined, {}, { a: 1 }]) {
        const res = await send(request(app.getHttpServer()), r, fill(r.path, () => 'zz%27%22%3Cx'), body);
        if (res.status >= 500) bad.push(`${key(r)} body=${JSON.stringify(body)} → ${res.status}`);
      }
    }
    expect(bad, bad.join('\n')).toEqual([]);
  }, 120_000);
});

describe('QA sweep · สิทธิ์', () => {
  it('cookie ร้าน (เจ้าของ) เรียก /v1/ops/* ไม่ได้', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => isOps(x) && x.guards.length > 0)) {
      const res = await send(ownerA, r, fill(r.path, randomUUID), r.method === 'get' ? undefined : {});
      if (res.status !== 401 && res.status !== 403) bad.push(`${key(r)} → ${res.status}`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
  }, 120_000);

  it('พนักงานเรียก route ที่ไม่ได้ให้ staff → 403', async () => {
    const bad: string[] = [];
    const targets = routes.filter((x) => !isOps(x) && x.guards.includes('SessionGuard') && x.roles && !x.roles.includes('staff'));
    expect(targets.length).toBeGreaterThan(10);
    for (const r of targets) {
      const res = await send(staffA, r, fill(r.path, randomUUID), r.method === 'get' ? undefined : {});
      if (res.status !== 403) bad.push(`${key(r)} → ${res.status} ${JSON.stringify(res.body).slice(0, 80)}`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
    expect((await staffA.get('/v1/auth/me')).status).toBe(200);
  }, 120_000);
});

describe('QA sweep · ข้ามร้าน', () => {
  it('ร้าน A อ่านทุก GET ด้วย id ของร้าน B → ไม่เห็นข้อมูลร้าน B', async () => {
    const leaks: string[] = [];
    const ids = Object.values(B).filter(Boolean);
    const gets = routes.filter((x) => x.method === 'get' && !isOps(x) && x.guards.includes('SessionGuard'));
    for (const r of gets) {
      const variants = r.path.includes(':') ? ids : [''];
      for (const id of variants) {
        const path = fill(r.path, () => id);
        for (const q of ['', `?rentalId=${B.rental}&customerId=${B.customer}&assetId=${B.asset}&q=${MARK}`]) {
          const res = await send(ownerA, r, path + q);
          if (res.status >= 500) leaks.push(`5xx ${key(r)} ${path}${q} → ${res.status}`);
          if (res.text.includes(MARK) || (id && res.status === 200 && res.text.includes(id) && !r.path.includes('content')))
            leaks.push(`LEAK ${key(r)} ${path}${q} → ${res.status} ${res.text.slice(0, 120)}`);
        }
      }
    }
    expect(leaks, leaks.join('\n')).toEqual([]);
  }, 300_000);

  it('ร้าน A ส่งคำสั่งเปลี่ยนข้อมูลด้วย id ร้าน B → ข้อมูลร้าน B ไม่เปลี่ยน · ไม่มี 5xx', async () => {
    const snap = async () =>
      JSON.stringify([
        (await ownerB.get(`/v1/rentals/${B.rental}`)).body,
        (await ownerB.get(`/v1/customers/${B.customer}`)).body,
        (await ownerB.get('/v1/assets')).body,
      ]).replace(/"serverNow":"[^"]*"/g, '');
    const before = await snap();
    const body = {
      customerId: B.customer, assetId: B.asset, rentalId: B.rental, assetTypeId: B.assetType, orgId: B.org,
      items: [{ assetId: B.asset }], days: 1, amount: 100, reason: 'qa', note: 'qa', fullName: 'QA hijack', name: 'QA hijack',
      model: 'QA hijack', plate: 'QA 0000', pricePerDay: 1, status: 'available', method: 'cash', code: '000000',
    };
    const fivexx: string[] = [];
    const statuses: Record<number, number> = {};
    const muts = routes.filter(
      (x) => x.method !== 'get' && !isOps(x) && x.guards.includes('SessionGuard') && x.path.includes(':') && !/logout|sign-out|close|devices|2fa|members/.test(x.path),
    );
    for (const r of muts) {
      for (const id of Object.values(B)) {
        const res = await send(ownerA, r, fill(r.path, () => id), body);
        statuses[res.status] = (statuses[res.status] ?? 0) + 1;
        if (res.status >= 500) fivexx.push(`${key(r)} → ${res.status}`);
        if (res.status >= 200 && res.status < 300) fivexx.push(`2xx (ตรวจด้วยตา) ${key(r)} ${fill(r.path, () => id)} → ${res.status} ${res.text.slice(0, 100)}`);
      }
    }
    console.log('QA cross-tenant mutation statuses', muts.length, 'routes', statuses);
    expect(await snap()).toBe(before);
    expect(fivexx, fivexx.join('\n')).toEqual([]);
  }, 300_000);
});

describe('QA sweep · body ผิดรูป', () => {
  it('ทุก route ที่เปลี่ยนข้อมูล (เจ้าของ) → ไม่มี 5xx', async () => {
    const owner = await signupShop(app, `qa${suffix()}f`);
    const bodies: unknown[] = [[], [1, 2], { id: 'not-a-uuid' }, { amount: -1e308, days: 1e9, quantity: -5 }, { name: 'x'.repeat(100_000) }, { a: { b: { c: { d: {} } } } }, { __proto__: { admin: true }, constructor: { prototype: {} } }];
    const bad: string[] = [];
    const muts = routes.filter((x) => x.method !== 'get' && !isOps(x) && x.guards.includes('SessionGuard') && !/logout|sign-out|close|2fa\/disable/.test(x.path));
    for (const r of muts) {
      for (const b of bodies) {
        const res = await send(owner, r, fill(r.path, randomUUID), b);
        if (res.status >= 500) bad.push(`${key(r)} body=${JSON.stringify(b).slice(0, 40)} → ${res.status}`);
      }
    }
    expect(bad, bad.join('\n')).toEqual([]);
  }, 300_000);

  it('JSON เสีย / body ใหญ่เกิน / content-type ผิด → 4xx ไม่ใช่ 5xx', async () => {
    const http = () => request(app.getHttpServer());
    const broken = await http().post('/v1/auth/login').set(json).send('{"identifier":');
    expect(broken.status).toBeGreaterThanOrEqual(400);
    expect(broken.status).toBeLessThan(500);
    const big = await http().post('/v1/auth/login').set(json).send(JSON.stringify({ identifier: 'x', password: 'y'.repeat(300_000) }));
    expect(big.status).toBe(413);
    const form = await http().post('/v1/auth/login').set('content-type', 'application/x-www-form-urlencoded').send('identifier=a&password=b');
    expect(form.status).toBe(415);
  });
});
