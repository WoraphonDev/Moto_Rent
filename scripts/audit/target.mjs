// พิสูจน์ก่อน POST แรกว่า harness ยิงเข้า API ที่ต่อฐานข้อมูล/Valkey ของ moto-audit จริง (อ่านอย่างเดียว ในเครื่องเท่านั้น)
//   BASE (loopback) → process ที่ฟัง port นั้น
//     · ถ้าเป็น Next: อ่านปลายทาง proxy ที่ฝังตอน build จาก <cwd>/.next/routes-manifest.json → port ของ API
//   → process ของ API → env DATABASE_APP_URL / VALKEY_URL (อ่านจาก process · ไม่พิมพ์ค่า)
//   → host ต้องเป็น loopback · port ต้องเป็น port ที่ container ของ moto-audit publish อยู่จริง · ชื่อฐานข้อมูล = rental
// พิสูจน์ไม่ได้ = หยุด (fail closed) พร้อมบอกวิธีแก้
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** การเรียกระบบจริง (อ่านอย่างเดียว) · เทสต์แทนด้วย mock */
export const osDeps = {
  listenerPid(port) {
    try {
      const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      return out ? [...new Set(out.split('\n'))] : [];
    } catch {
      return [];
    }
  },
  command(pid) {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)]).toString().trim();
  },
  cwd(pid) {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']).toString();
    return out.split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? null;
  },
  /** env ของ process (เฉพาะ key ที่ขอ) · ค่าไม่ถูกพิมพ์ */
  env(pid, keys) {
    const raw = execFileSync('ps', ['eww', '-o', 'command=', '-p', String(pid)]).toString();
    const found = {};
    for (const k of keys) {
      const m = [...raw.matchAll(new RegExp(`(?:^|\\s)${k}=(\\S+)`, 'g'))].map((x) => x[1]);
      if (m.length) found[k] = m;
    }
    return found;
  },
  readFile: (p) => readFileSync(p, 'utf8'),
  auditPorts() {
    const port = (c, p) => execFileSync('docker', ['port', c, p]).toString().trim().split('\n').map((l) => l.split(':').pop());
    return { postgres: port('moto-audit-postgres-1', '5432/tcp'), valkey: port('moto-audit-valkey-1', '6379/tcp') };
  },
};

class TargetError extends Error {}
const fail = (msg) => {
  throw new TargetError(`target verification failed: ${msg}`);
};

function singlePid(d, port, what) {
  const pids = d.listenerPid(port);
  if (pids.length === 0) fail(`nothing listens on ${what} port ${port} — start the audit ${what} first`);
  if (pids.length > 1) fail(`ambiguous: ${pids.length} processes listen on ${what} port ${port}`);
  return pids[0];
}

function oneValue(env, key) {
  const v = env[key];
  if (!v || v.length === 0) fail(`API process has no ${key} in its environment — export it (see docs/readiness-audit.md §6) instead of loading .env files`);
  if (new Set(v).size > 1) fail(`ambiguous ${key} in API process environment`);
  return v[0];
}

/** ตรวจ URL ของบริการ · คืนเฉพาะส่วนที่ไม่ลับ */
function checkService(raw, key, allowedPorts, wantPath, protocols) {
  // libpq/pg และ redis client อ่าน host/port/dbname จาก query ได้ (ทับ authority) · URL ของ audit ไม่ต้องมี query/hash
  // ตรวจจากสตริงดิบ: '?' หรือ '#' เปล่า ๆ ทำให้ URL.search/hash เป็น '' จึงเช็กผ่าน parser ไม่พอ
  if (/[?#]/.test(raw)) fail(`${key} must not contain a query string or fragment`);
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail(`${key} is not a URL`);
  }
  if (!protocols.includes(u.protocol)) fail(`${key} protocol ${u.protocol} is not one of [${protocols}]`);
  if (u.search || u.hash) fail(`${key} must not contain a query string or fragment`);
  if (!LOOPBACK.has(u.hostname)) fail(`${key} host ${u.hostname} is not loopback`);
  if (!allowedPorts.includes(u.port)) fail(`${key} port ${u.port || '(default)'} is not the moto-audit published port [${allowedPorts}]`);
  if (wantPath !== undefined && u.pathname !== wantPath) fail(`${key} database ${u.pathname} is not ${wantPath}`);
  return `${u.hostname}:${u.port}${wantPath ?? ''}`;
}

/** ปลายทาง proxy ที่ Next ฝังไว้ตอน build */
function nextProxyPort(d, pid) {
  const cwd = d.cwd(pid);
  if (!cwd) fail('cannot read Next server working directory');
  let manifest;
  try {
    manifest = JSON.parse(d.readFile(join(cwd, '.next', 'routes-manifest.json')));
  } catch {
    fail(`cannot read ${cwd}/.next/routes-manifest.json`);
  }
  const rw = [manifest.rewrites ?? []].flat().concat(manifest.rewrites?.beforeFiles ?? [], manifest.rewrites?.afterFiles ?? [], manifest.rewrites?.fallback ?? []);
  const api = rw.filter((r) => r && r.source === '/api/:path*');
  if (api.length !== 1) fail(`Next build has ${api.length} /api rewrites (expected exactly 1)`);
  let dest;
  try {
    dest = new URL(api[0].destination.replace('/:path*', '/'));
  } catch {
    fail('Next /api rewrite destination is not a URL');
  }
  if (dest.protocol !== 'http:' || !LOOPBACK.has(dest.hostname)) fail(`Next proxy points to ${dest.origin} (not loopback) — rebuild web with API_ORIGIN=http://127.0.0.1:4191`);
  return dest.port;
}

/**
 * คืนสรุป (ไม่มีความลับ) ถ้าพิสูจน์ได้ · ไม่งั้น throw
 * @param {string} base origin ที่ผ่าน guardBase แล้ว
 */
export function verifyTarget(base, { webPorts = ['3391'], apiPorts = ['4191'], deps = osDeps } = {}) {
  const u = new URL(base);
  if (!LOOPBACK.has(u.hostname)) fail(`base ${u.origin} is not loopback`);
  let apiPort;
  let via;
  if (webPorts.includes(u.port)) {
    const webPid = singlePid(deps, u.port, 'web');
    if (!/next/i.test(deps.command(webPid))) fail(`process on web port ${u.port} is not a Next server`);
    apiPort = nextProxyPort(deps, webPid);
    via = `next:${u.port}→api:${apiPort}`;
  } else if (apiPorts.includes(u.port)) {
    apiPort = u.port;
    via = `api:${apiPort}`;
  } else fail(`port ${u.port} is not an audit web/api port`);
  if (!apiPorts.includes(apiPort)) fail(`API port ${apiPort} is not an audit API port [${apiPorts}] — rebuild web with API_ORIGIN=http://127.0.0.1:4191`);
  const apiPid = singlePid(deps, apiPort, 'api');
  const env = deps.env(apiPid, ['DATABASE_APP_URL', 'VALKEY_URL']);
  const ports = deps.auditPorts();
  if (!ports.postgres?.length || !ports.valkey?.length) fail('moto-audit containers do not publish postgres/valkey ports');
  const db = checkService(oneValue(env, 'DATABASE_APP_URL'), 'DATABASE_APP_URL', ports.postgres, '/rental', ['postgres:', 'postgresql:']);
  const vk = checkService(oneValue(env, 'VALKEY_URL'), 'VALKEY_URL', ports.valkey, undefined, ['redis:']);
  return { via, db, valkey: vk };
}
