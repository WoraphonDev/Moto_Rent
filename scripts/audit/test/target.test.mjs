// node --test scripts/audit/test/*.test.mjs · ใช้ process/manifest/env จำลองทั้งหมด (ไม่ต่อฐานข้อมูลใด ๆ)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareHarness } from '../lib.mjs';
import { verifyTarget } from '../target.mjs';

const AUDIT_DB = 'postgres://rental_api:pw-audit@127.0.0.1:54391/rental';
const DEV_DB = 'postgres://rental_api:pw-dev@localhost:54330/rental'; // rental-dev (ไม่ต่อจริง · แค่สตริง)
const AUDIT_VK = 'redis://localhost:63891';
const manifest = (dest) => JSON.stringify({ rewrites: { beforeFiles: [], afterFiles: [{ source: '/api/:path*', destination: `${dest}/:path*` }], fallback: [] } });

/** โลกจำลอง: port → pid · pid → command/cwd/env */
function world({ proxy = 'http://127.0.0.1:4191', db = [AUDIT_DB], vk = [AUDIT_VK], listeners = { 3391: ['10'], 4191: ['20'] }, ports = { postgres: ['54391'], valkey: ['63891'] }, webCmd = 'next-server (v16)' } = {}) {
  const procs = { 10: { cmd: webCmd, cwd: '/w/apps/web' }, 20: { cmd: 'node dist/main.js', env: { DATABASE_APP_URL: db, VALKEY_URL: vk } } };
  return {
    listenerPid: (p) => listeners[p] ?? [],
    command: (pid) => procs[pid]?.cmd ?? '',
    cwd: (pid) => procs[pid]?.cwd ?? null,
    env: (pid, keys) => Object.fromEntries(keys.filter((k) => procs[pid]?.env?.[k]?.length).map((k) => [k, procs[pid].env[k]])),
    readFile: (p) => {
      if (p === '/w/apps/web/.next/routes-manifest.json') return manifest(proxy);
      throw new Error('ENOENT');
    },
    auditPorts: () => ports,
  };
}
const WEB = 'http://127.0.0.1:3391';
const API = 'http://127.0.0.1:4191';

test('ผ่าน: Next proxy ที่ฝังไว้ → API :4191 → DB/Valkey ของ moto-audit · สรุปไม่มีรหัส', () => {
  const t = verifyTarget(WEB, { deps: world() });
  assert.deepEqual(t, { via: 'next:3391→api:4191', db: '127.0.0.1:54391/rental', valkey: 'localhost:63891' });
  assert.ok(!JSON.stringify(t).includes('pw-audit'));
});
test('ผ่าน: ยิง API ตรง', () => assert.equal(verifyTarget(API, { deps: world() }).via, 'api:4191'));

const bad = [
  ['API ใช้ Valkey ของ audit แต่ DB = rental-dev', WEB, { db: [DEV_DB] }, /DATABASE_APP_URL port 54330/],
  ['ยิง API ตรงแต่ DB = rental-dev', API, { db: [DEV_DB] }, /DATABASE_APP_URL port 54330/],
  ['Next ฝัง proxy ไว้ที่ :4100 (เหตุการณ์จริงรอบแรก)', WEB, { proxy: 'http://127.0.0.1:4100' }, /API port 4100 is not an audit API port/],
  ['Next ฝัง proxy ไปเครื่องอื่น', WEB, { proxy: 'https://rent.45-141-26-85.sslip.io' }, /not loopback/],
  ['API ไม่มี DATABASE_APP_URL ใน env (โหลดจาก .env file)', API, { db: [] }, /no DATABASE_APP_URL/],
  ['DATABASE_APP_URL กำกวม (2 ค่า)', API, { db: [AUDIT_DB, DEV_DB] }, /ambiguous DATABASE_APP_URL/],
  ['DB ชื่ออื่น', API, { db: ['postgres://u:p@127.0.0.1:54391/other'] }, /database \/other/],
  ['DB host ไม่ใช่ loopback', API, { db: ['postgres://u:p@10.0.0.5:54391/rental'] }, /not loopback/],
  ['Valkey ไม่ใช่ของ audit', API, { vk: ['redis://localhost:63800'] }, /VALKEY_URL port 63800/],
  ['ไม่มีใครฟัง port API', API, { listeners: { 3391: ['10'] } }, /nothing listens on api port 4191/],
  ['หลาย process ฟัง port เดียวกัน', API, { listeners: { 4191: ['20', '21'] } }, /ambiguous: 2 processes/],
  ['process บน :3391 ไม่ใช่ Next', WEB, { webCmd: 'python -m http.server' }, /not a Next server/],
  ['container audit ไม่ publish port', API, { ports: { postgres: [], valkey: [] } }, /do not publish/],
];
for (const [name, base, w, re] of bad) {
  test(`ปฏิเสธ: ${name}`, () => assert.throws(() => verifyTarget(base, { deps: world(w) }), re));
}
test('ปฏิเสธ: port ที่ไม่ใช่ของ audit / host ไม่ใช่ loopback', () => {
  assert.throws(() => verifyTarget('http://127.0.0.1:3100', { deps: world() }), /not an audit web\/api port/);
  assert.throws(() => verifyTarget('http://10.0.0.5:3391', { deps: world() }), /not loopback/);
});

test('ต่อผิด DB → prepareHarness throw โดยไม่มีคำขอ HTTP ออกไปเลย (0 POST / 0 request)', () => {
  const calls = [];
  const spy = async (...a) => {
    calls.push(a);
    throw new Error('must not be called');
  };
  assert.throws(() => prepareHarness(WEB, { deps: world({ db: [DEV_DB] }), fetchImpl: spy, checkContainers: false }), /DATABASE_APP_URL/);
  assert.equal(calls.length, 0);
});
test('ต่อถูก → ได้ client และ client ใช้ fetch ที่ส่งเข้าไป', async () => {
  const calls = [];
  const spy = async (url, init) => {
    calls.push([url, init.method]);
    return new Response('{}', { status: 200 });
  };
  const req = prepareHarness(WEB, { deps: world(), fetchImpl: spy, checkContainers: false });
  await req('x', 'GET', '/api/health');
  assert.deepEqual(calls, [[`${WEB}/api/health`, 'GET']]);
});

// ---- final review: libpq/ioredis อ่าน host/port/dbname จาก query ได้ (ทับ authority) → ต้องปฏิเสธ query/hash ทุกแบบ + บังคับ protocol
const A = '127.0.0.1:54391';
const overrides = [
  ['query port ทับ (?port=54330 = rental-dev)', { db: [`postgres://u:p@${A}/rental?port=54330`] }],
  ['query host ทับ', { db: [`postgres://u:p@${A}/rental?host=10.0.0.5`] }],
  ['query dbname ทับ', { db: [`postgres://u:p@${A}/rental?dbname=other`] }],
  ['query database ทับ', { db: [`postgresql://u:p@${A}/rental?database=other`] }],
  ['key ถูก encode (%70ort)', { db: [`postgres://u:p@${A}/rental?%70ort=54330`] }],
  ['routing param ซ้ำ', { db: [`postgres://u:p@${A}/rental?port=54391&port=54330`] }],
  ['query ว่าง (?)', { db: [`postgres://u:p@${A}/rental?`] }],
  ['hash ว่าง (#)', { db: [`postgres://u:p@${A}/rental#`] }],
  ['hash มีค่า', { db: [`postgres://u:p@${A}/rental#port=54330`] }],
  ['sslmode ก็ไม่รับ (ไม่ต้องใช้ query เลย)', { db: [`postgres://u:p@${A}/rental?sslmode=disable`] }],
  ['DB protocol ผิด (mysql)', { db: [`mysql://u:p@${A}/rental`] }],
  ['DB protocol ผิด (http)', { db: [`http://u:p@${A}/rental`] }],
  ['Valkey query ทับ', { vk: ['redis://localhost:63891?port=63800'] }],
  ['Valkey query ว่าง', { vk: ['redis://localhost:63891?'] }],
  ['Valkey hash', { vk: ['redis://localhost:63891#x'] }],
  ['Valkey protocol ผิด (http)', { vk: ['http://localhost:63891'] }],
  ['Valkey protocol ผิด (postgres)', { vk: ['postgres://localhost:63891'] }],
];
for (const [name, w] of overrides) {
  test(`ปฏิเสธผ่าน prepareHarness: ${name} · 0 HTTP`, () => {
    let calls = 0;
    const spy = async () => {
      calls++;
      throw new Error('must not be called');
    };
    for (const base of [WEB, API]) assert.throws(() => prepareHarness(base, { deps: world(w), fetchImpl: spy, checkContainers: false }), /target verification failed/);
    assert.equal(calls, 0);
  });
}
test('ยังผ่าน: postgresql:// และ redis:// ที่ไม่มี query/hash', () => {
  assert.equal(verifyTarget(API, { deps: world({ db: [`postgresql://u:p@${A}/rental`] }) }).db, `${A}/rental`);
});
