// ตัวช่วยร่วมของ harness ตรวจความพร้อม · ใช้กับระบบในเครื่องที่ตั้งแยกไว้ (compose project moto-audit) เท่านั้น
// กันชี้ผิดที่: BASE ต้องเป็น loopback + port ของ audit · container moto-audit ต้องรันอยู่
// · หลังสมัครร้านแรก ต้องเจอ slug นั้นในฐานข้อมูล moto-audit (ไม่เจอ = API ต่อฐานข้อมูลอื่น → หยุดทันที)
import { execFileSync } from 'node:child_process';

export const AUDIT_PROJECT = 'moto-audit';
const ALLOWED_PORTS = new Set(['3391', '4191']);

export function guardBase(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`AUDIT_BASE is not a URL: ${raw}`);
  }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || !ALLOWED_PORTS.has(u.port)) {
    throw new Error(`refusing non-audit target ${u.origin} (only http://127.0.0.1:3391 or :4191)`);
  }
  return u.origin;
}

function docker(args) {
  return execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
}

export function guardAuditStack() {
  const names = docker(['ps', '--filter', `label=com.docker.compose.project=${AUDIT_PROJECT}`, '--format', '{{.Names}}']).split('\n');
  for (const n of [`${AUDIT_PROJECT}-postgres-1`, `${AUDIT_PROJECT}-valkey-1`]) if (!names.includes(n)) throw new Error(`audit container ${n} is not running`);
}

/**
 * ก่อนเขียนอะไร: พิสูจน์ว่า BASE → API → Valkey ของ moto-audit จริง
 * (เคยเกิดแล้ว: Next ฝัง API_ORIGIN ตอน build → proxy ไปหา API ตัวอื่นบน :4100)
 * วิธี: ล้าง key rate limit ของ pub-read ใน Valkey ของ audit → GET หน้าร้านที่ไม่มีอยู่ (อ่านอย่างเดียว) → key ต้องโผล่ใน Valkey ของ audit
 */
export async function guardWiring(base) {
  const vk = (cmd) => docker(['exec', `${AUDIT_PROJECT}-valkey-1`, 'sh', '-c', cmd]);
  vk('valkey-cli --scan --pattern "rl:pub-read*" | xargs -r valkey-cli del >/dev/null');
  const r = await fetch(`${base}/api/v1/public/shops/zz-audit-wiring-probe`);
  const keys = vk('valkey-cli --scan --pattern "rl:pub-read*"');
  if (!keys) throw new Error(`${base} is not wired to the ${AUDIT_PROJECT} API (probe status ${r.status}, no rate-limit key in audit Valkey); aborting before any write`);
}

/** slug ที่เพิ่งสมัครต้องอยู่ในฐานข้อมูล moto-audit (อ่านอย่างเดียว) */
export function assertSlugInAuditDb(slug) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('bad slug');
  const n = docker(['exec', `${AUDIT_PROJECT}-postgres-1`, 'psql', '-U', 'rental_owner', '-d', 'rental', '-tAc', `select count(*) from orgs where slug = '${slug}'`]);
  if (n !== '1') throw new Error(`slug ${slug} not found in ${AUDIT_PROJECT} DB — the API is wired to another database; aborting`);
}

/** ผลการตรวจ · AUDIT_MUTATE=<ชื่อข้อ> ทำให้ข้อนั้นคาดค่าผิดโดยตั้งใจ (พิสูจน์ว่า harness จับความผิดได้) */
export function makeChecker() {
  const results = [];
  const mutate = process.env.AUDIT_MUTATE ?? '';
  function check(name, actual, expected) {
    const exp = name === mutate ? { __mutated: true, was: expected } : expected;
    const ok = JSON.stringify(actual) === JSON.stringify(exp);
    results.push({ name, ok, actual, expected: exp });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} :: actual=${JSON.stringify(actual)}${ok ? '' : ` expected=${JSON.stringify(exp)}`}`);
    return ok;
  }
  function finish() {
    const fail = results.filter((r) => !r.ok).length;
    if (mutate && !results.some((r) => r.name === mutate)) {
      console.log(`FAIL mutation target "${mutate}" was never checked`);
      process.exitCode = 1;
    } else process.exitCode = fail > 0 ? 1 : 0;
    console.log(JSON.stringify({ total: results.length, pass: results.length - fail, fail, mutate: mutate || null }));
  }
  return { check, finish, results };
}

/** fetch + cookie jar ต่อ "คน" */
export function makeClient(base) {
  const jars = {};
  return async function req(who, method, path, body, { headers = {}, raw, noCsrf } = {}) {
    const h = { ...(noCsrf ? {} : { 'x-requested-with': 'fetch' }), ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers };
    if (jars[who]) h.cookie = Object.entries(jars[who]).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(base + path, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined), redirect: 'manual' });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      (jars[who] ??= {})[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const buf = Buffer.from(await r.arrayBuffer());
    let data = null;
    try {
      data = JSON.parse(buf.toString());
    } catch {
      data = null;
    }
    return { status: r.status, data, buf, headers: r.headers };
  };
}

/** รัน main แล้วให้ exception = exit 1 */
export function run(main, checker) {
  main()
    .then(() => checker.finish())
    .catch((e) => {
      console.log(`FAIL exception: ${e?.message ?? e}`);
      checker.finish();
      process.exitCode = 1;
    });
}
