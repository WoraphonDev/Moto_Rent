// เทสต์ความปลอดภัยของสคริปต์ฝั่งเครื่องใน deploy.sh (ส่วน heredoc REMOTE) แบบ mock ล้วน
// - รัน "ตัวจริง": ดึงไฟล์ที่ deploy.sh cat ต่อกัน (remote-render.sh ฯลฯ) + เนื้อ heredoc REMOTE จาก deploy.sh ทุกครั้ง
//   ไม่เขียน logic ซ้ำในเทสต์ · ถ้าย้าย logic ไปไฟล์ helper ที่ deploy.sh cat ต่อท้าย เทสต์ก็รันไฟล์นั้นด้วยอัตโนมัติ
// - ไม่มี Docker/SSH/เครือข่ายจริง: docker/openssl/crontab/sed(-i) เป็น shim ใน PATH · ssh/scp/curl/wget/nc/sudo = กับดัก (exit 99)
// - APP_DIR / FRIDAY_DIR / HOME อยู่ใน scratch ใต้ AUDIT_SCRATCH หรือ scratch ของ profile ที่อนุมัติเท่านั้น (ไม่ใช้ TMPDIR · ห้าม /opt/*)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const VPS = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO = dirname(dirname(VPS));
const DEPLOY = readFileSync(join(VPS, 'deploy.sh'), 'utf8');
const REAL_SED = execFileSync('/bin/sh', ['-c', 'command -v sed']).toString().trim();
const REAL_OPENSSL = execFileSync('/bin/sh', ['-c', 'command -v openssl']).toString().trim();

const OLD_SITE = 'old.example.invalid {\n  reverse_proxy moto-web:3000\n}\n';
const NEW_SITE = 'rent.example.invalid {\n  reverse_proxy moto-web:3000\n}\n';

/** topology ที่ถูกต้อง (ตามกติกา vps-system-isolation) */
const GOOD = {
  MOCK_MEMBERS_moto_edge: 'friday-caddy-1 moto-api-1 moto-web-1',
  MOCK_MEMBERS_moto_internal: 'moto-api-1 moto-postgres-1 moto-valkey-1',
  MOCK_MEMBERS_friday_default: 'friday-caddy-1 friday-web-1 friday-api-1 friday-postgres-1 friday-valkey-1',
  MOCK_NETS_friday_caddy_1: 'friday_default moto_edge',
  MOCK_NETS_moto_api_1: 'moto_edge moto_internal',
  MOCK_NETS_moto_web_1: 'moto_edge',
  MOCK_NETS_moto_postgres_1: 'moto_internal',
  MOCK_NETS_moto_valkey_1: 'moto_internal',
};

// ---------- ดึงสคริปต์ฝั่งเครื่องจาก deploy.sh ----------
function remoteScript() {
  const lines = DEPLOY.split('\n');
  const start = lines.findIndex((l) => /^\{ (?:cat [^;]+; )+cat <<'REMOTE'$/.test(l));
  assert.ok(start >= 0, "deploy.sh: ไม่พบบรรทัด `{ cat …; cat <<'REMOTE'`");
  const end = lines.indexOf('REMOTE', start + 1);
  assert.ok(end > start, 'deploy.sh: ไม่พบตัวปิด heredoc REMOTE');
  const files = [...lines[start].matchAll(/cat ([^;<]+);/g)].map((m) => m[1].trim());
  for (const f of files) assert.match(f, /^infra\/vps\/[\w.-]+\.sh$/, `ไฟล์ที่ส่งขึ้นเครื่องต้องอยู่ใน infra/vps: ${f}`);
  const body = lines.slice(start + 1, end).join('\n');
  // กันพลาด: คำสั่ง (ไม่ใช่คอมเมนต์) ห้ามอ้าง path จริงบนเครื่องตรง ๆ · ต้องผ่าน $APP_DIR / $FRIDAY_DIR
  const code = body.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(code, /\/opt\//, 'สคริปต์ฝั่งเครื่องอ้าง /opt/ ตรง ๆ · เทสต์ไม่รันเพื่อไม่แตะ path จริง');
  return `${files.map((f) => readFileSync(join(REPO, f), 'utf8')).join('\n')}\n${body}\n`;
}

// ---------- scratch + shim ----------
// scratch ที่อนุมัติ: AUDIT_SCRATCH หรือ scratch ของ profile ที่ใช้อยู่ (ไม่ใช้ TMPDIR ของ OS) · ไม่มีโฟลเดอร์ = หยุด ไม่สร้างเอง
const DEFAULT_SCRATCH = '/Users/mickitang/.hermes/profiles/friday/cache/scratch';
const scratchRoot = () => {
  const root = process.env.AUDIT_SCRATCH || DEFAULT_SCRATCH;
  assert.ok(existsSync(root), `ไม่พบ scratch ที่อนุมัติ: ${root} (ตั้ง AUDIT_SCRATCH)`);
  return realpathSync(root);
};
function guarded(p) {
  const root = scratchRoot();
  const real = realpathSync(p);
  assert.ok(root !== sep && real.startsWith(root + sep), `scratch ต้องอยู่ใต้ ${root}: ${real}`);
  assert.doesNotMatch(real, /^\/opt(\/|$)/, 'ห้ามใช้ /opt');
  return real;
}

// String.raw + "$\{" แทน "${" (กัน JS แทนค่า) แล้วแปลงกลับเป็น bash "${" ตอนท้าย
const SHIM_DOCKER = String.raw`#!/usr/bin/env bash
printf '%s\n' "$*" >> "$MOCK_DIR/docker.log"
has() { case ",$1," in *",$2,"*) return 0;; esac; return 1; }
case "$\{1:-}" in
  ps) printf 'fid1\nfid2\n' ;;
  compose) : ;;
  exec)
    [ "$\{2:-}" = friday-caddy-1 ] && [ "$\{3:-}" = caddy ] || { echo "mock docker: unexpected exec $*" >&2; exit 97; }
    case "$\{4:-}" in
      validate) exit "$\{MOCK_VALIDATE_RC:-0}" ;;
      reload)
        if [ -n "$\{MOCK_RELOAD_BREAK:-}" ]; then
          # ทำให้การคืนไฟล์ล้ม: แทนโฟลเดอร์ sites ด้วยไฟล์ (เฉพาะใน scratch)
          case "$MOCK_RELOAD_BREAK" in
            "$MOCK_ROOT"/*) rm -rf "$MOCK_RELOAD_BREAK"; echo blocker > "$MOCK_RELOAD_BREAK" ;;
            *) echo "mock docker: refuse path outside scratch" >&2; exit 98 ;;
          esac
        fi
        exit "$\{MOCK_RELOAD_RC:-0}" ;;
      *) echo "mock docker: unexpected caddy $*" >&2; exit 97 ;;
    esac ;;
  network)
    [ "$\{2:-}" = inspect ] || { echo "mock docker: unexpected network $*" >&2; exit 97; }
    if [ "$\{3:-}" = -f ]; then
      net="$\{5:-}"
      if has "$\{MOCK_FAIL_MEMBERS:-}" "$net"; then echo "Error: mock inspect failure for $net" >&2; exit 1; fi
      v="MOCK_MEMBERS_$net"; printf '%s \n' "$\{!v:-}"
    else
      net="$\{3:-}"; v="MOCK_MEMBERS_$net"
      [ -n "$\{!v:-}" ] || { echo "Error: No such network: $net" >&2; exit 1; }
    fi ;;
  inspect)
    [ "$\{2:-}" = -f ] || { echo "mock docker: unexpected inspect $*" >&2; exit 97; }
    fmt="$3"; shift 3
    case "$fmt" in
      *State.Health.Status*) for n in "$@"; do echo healthy; done ;;
      *NetworkSettings.Networks*)
        for n in "$@"; do
          v="MOCK_NETS_$\{n//-/_}"
          [ -n "$\{!v:-}" ] || { echo "Error: No such object: $n" >&2; exit 1; }
          printf '%s \n' "$\{!v}"
        done ;;
      *State.StartedAt*) for n in "$@"; do echo "/friday-$n $n 2026-11-01T00:00:00Z"; done ;;
      *) echo "mock docker: unexpected format $fmt" >&2; exit 97 ;;
    esac ;;
  *) echo "mock docker: unexpected $*" >&2; exit 97 ;;
esac
`.replaceAll('$\\{', '${');
const SHIM_OPENSSL = `#!/usr/bin/env bash
case "$*" in
  "rand -hex 24") echo 000000000000000000000000000000000000000000000000 ;;
  "rand -base64 32") echo AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= ;;
  # กุญแจแจ้งเตือน (VAPID) · คำนวณในเครื่องอย่างเดียว ไม่มีเครือข่าย → ใช้ openssl จริง
  "ecparam -name prime256v1 -genkey -noout -out "*|"ec -in "*|"base64 -A") exec "$REAL_OPENSSL" "$@" ;;
  *) echo "mock openssl: unexpected $*" >&2; exit 97 ;;
esac
`;
const SHIM_CRONTAB = `#!/usr/bin/env bash
case "\${1:-}" in
  -l) [ -f "$MOCK_DIR/crontab" ] && cat "$MOCK_DIR/crontab" || exit 1 ;;
  -) cat > "$MOCK_DIR/crontab" ;;
  *) exit 97 ;;
esac
`;
// sed -i แบบ GNU (บนเครื่องจริง) ให้ทำงานบน macOS ได้ · อย่างอื่นส่งต่อ sed จริง
const SHIM_SED = `#!/usr/bin/env bash
if [ "\${1:-}" = -i ]; then
  shift; f="\${!#}"; set -- "\${@:1:$(($# - 1))}"
  "$REAL_SED" "$@" "$f" > "$f.mocksed" && cat "$f.mocksed" > "$f" && rm -f "$f.mocksed"
  exit
fi
exec "$REAL_SED" "$@"
`;
const TRIPWIRE = `#!/usr/bin/env bash
echo "$(basename "$0") $*" >> "$MOCK_DIR/tripwire.log"
exit 99
`;

/**
 * รันสคริปต์ฝั่งเครื่องตัวจริงใน scratch
 * @param {{ prior?: string|null, candidate?: string, env?: Record<string,string>, breakRestore?: boolean }} o
 */
function runRemote(t, { prior = OLD_SITE, candidate = NEW_SITE, env = {}, breakRestore = false, priorEnv = null } = {}) {
  const root = guarded(mkdtempSync(join(scratchRoot(), 'deploy-safety-')));
  t.after(() => rmSync(guarded(root), { recursive: true, force: true }));
  const appDir = join(root, 'host-moto');
  const fridayDir = join(root, 'host-friday');
  const mock = join(root, 'mock');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  for (const d of [appDir, join(appDir, '.deploy'), fridayDir, mock, bin, home]) mkdirSync(d, { recursive: true });

  for (const f of ['backup.sh', 'set-r2.sh', 'set-turnstile.sh', 'postgres-init.sh']) writeFileSync(join(appDir, f), '#!/bin/sh\n');
  writeFileSync(join(appDir, 'moto.caddy.new'), candidate);
  if (priorEnv !== null) writeFileSync(join(appDir, '.env'), priorEnv);
  const frozenJson = '{"name":"moto","services":{}}\n';
  const frozen = join(appDir, '.deploy', 'compose.abc.test.json');
  writeFileSync(frozen, frozenJson);
  chmodSync(frozen, 0o400);
  const site = join(fridayDir, 'sites', 'moto.caddy');
  if (prior !== null) {
    mkdirSync(join(fridayDir, 'sites'));
    writeFileSync(site, prior);
  }

  const shims = { docker: SHIM_DOCKER, openssl: SHIM_OPENSSL, crontab: SHIM_CRONTAB, sed: SHIM_SED };
  for (const w of ['ssh', 'scp', 'curl', 'wget', 'nc', 'sudo']) shims[w] = TRIPWIRE;
  for (const [n, s] of Object.entries(shims)) {
    writeFileSync(join(bin, n), s);
    chmodSync(join(bin, n), 0o755);
  }

  const r = spawnSync('bash', ['-s'], {
    input: remoteScript(),
    cwd: root,
    timeout: 60_000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      REAL_SED,
      REAL_OPENSSL,
      MOCK_DIR: mock,
      MOCK_ROOT: root,
      APP_DIR: appDir,
      FRIDAY_DIR: fridayDir,
      APP_HOST: 'rent.example.invalid',
      TAG: 'abc',
      FROZEN: frozen,
      EXPECTED_HASH: createHash('sha256').update(frozenJson).digest('hex'),
      ...GOOD,
      ...(breakRestore ? { MOCK_RELOAD_BREAK: join(fridayDir, 'sites') } : {}),
      ...env,
    },
  });
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
  return {
    status: r.status,
    stdout: r.stdout?.toString() ?? '',
    stderr: r.stderr?.toString() ?? '',
    site: read(site),
    sitesDirExists: existsSync(join(fridayDir, 'sites')),
    dockerLog: read(join(mock, 'docker.log')) ?? '',
    tripwire: read(join(mock, 'tripwire.log')),
    crontab: read(join(mock, 'crontab')),
    envFile: read(join(appDir, '.env')) ?? '',
  };
}

const caddyCalls = (r) => r.dockerLog.split('\n').filter((l) => /^exec friday-caddy-1 caddy (validate|reload)\b/.test(l));
const reloads = (r) => caddyCalls(r).filter((l) => / reload\b/.test(l)).length;
const why = (r) => `status=${r.status}\n--- stderr\n${r.stderr}\n--- docker\n${r.dockerLog}`;

function assertSafe(r) {
  assert.equal(r.tripwire, null, `ห้ามเรียก ssh/scp/curl/wget/nc/sudo: ${r.tripwire}`);
  assert.doesNotMatch(r.stderr, /mock (docker|openssl): unexpected/, why(r));
}
/** หยุดก่อนแตะ site ของ Caddy: ไฟล์เดิมทุกไบต์ · ไม่ validate/reload · ไม่ลง cron */
function assertSiteUntouched(r, prior) {
  assert.notEqual(r.status, 0, `ต้องหยุด (exit ≠ 0)\n${why(r)}`);
  assert.deepEqual(caddyCalls(r), [], `ห้าม validate/reload Caddy\n${why(r)}`);
  if (prior === null) assert.equal(r.sitesDirExists, false, 'ห้ามสร้าง sites/ ของ Friday');
  else assert.equal(r.site, prior, 'site ของ Caddy ต้องเหมือนเดิมทุกไบต์');
  assert.equal(r.crontab, null, 'ยังไม่ควรลง cron');
}

// ---------- ข้อ 1: การ inspect สมาชิก network ล้ม = หยุดก่อนแตะ site ----------
for (const net of ['moto_edge', 'moto_internal', 'friday_default']) {
  test(`network gate: inspect สมาชิกของ ${net} ล้ม → exit ≠ 0 ก่อนเขียน/reload site ใด ๆ`, (t) => {
    const r = runRemote(t, { env: { MOCK_FAIL_MEMBERS: net } });
    assertSafe(r);
    assertSiteUntouched(r, OLD_SITE);
  });
}

test('network gate: inspect friday_default ล้ม และยังไม่มี site เดิม → ไม่สร้าง sites/ ของ Friday', (t) => {
  const r = runRemote(t, { prior: null, env: { MOCK_FAIL_MEMBERS: 'friday_default' } });
  assertSafe(r);
  assertSiteUntouched(r, null);
});

// ---------- ข้อ 4: สมาชิก moto_internal ต้องตรงรายชื่อพอดี ----------
test('network gate: moto-debug-1 แปลกปลอมใน moto_internal → ปฏิเสธ ก่อนแตะ site', (t) => {
  const r = runRemote(t, { env: { MOCK_MEMBERS_moto_internal: `${GOOD.MOCK_MEMBERS_moto_internal} moto-debug-1` } });
  assertSafe(r);
  assertSiteUntouched(r, OLD_SITE);
  assert.match(r.stderr, /moto-debug-1/, 'ข้อความต้องบอกชื่อ container ที่แปลกปลอม');
});

test('network gate: moto-debug-1 แปลกปลอมใน moto_edge → ปฏิเสธ ก่อนแตะ site', (t) => {
  const r = runRemote(t, { env: { MOCK_MEMBERS_moto_edge: `${GOOD.MOCK_MEMBERS_moto_edge} moto-debug-1` } });
  assertSafe(r);
  assertSiteUntouched(r, OLD_SITE);
});

test('network gate: container ของเราอยู่ใน friday_default → ปฏิเสธ ก่อนแตะ site', (t) => {
  const r = runRemote(t, { env: { MOCK_MEMBERS_friday_default: `${GOOD.MOCK_MEMBERS_friday_default} moto-web-1` } });
  assertSafe(r);
  assertSiteUntouched(r, OLD_SITE);
});

// ---------- topology ถูกต้อง ----------
test('topology ถูกต้อง + site เปลี่ยน → วาง site ใหม่ · validate 1 · reload 1 · Friday ไม่ถูก restart · ลง cron', (t) => {
  const r = runRemote(t);
  assertSafe(r);
  assert.equal(r.status, 0, why(r));
  assert.equal(r.site, NEW_SITE);
  assert.equal(reloads(r), 1);
  assert.match(r.stdout, /Friday: container เดิมทั้งหมด/);
  assert.match(r.crontab ?? '', /backup\.sh/);
});

// ---------- ข้อ 5: การวาง/คืน site ของ Caddy ----------
test('site ไม่เปลี่ยน → ไม่ validate/reload · ไฟล์เดิม', (t) => {
  const r = runRemote(t, { prior: NEW_SITE, candidate: NEW_SITE });
  assertSafe(r);
  assert.equal(r.status, 0, why(r));
  assert.equal(r.site, NEW_SITE);
  assert.deepEqual(caddyCalls(r), []);
});

test('validate ไม่ผ่าน (มี site เดิม) → คืนไฟล์เดิม · ไม่ reload · exit ≠ 0', (t) => {
  const r = runRemote(t, { env: { MOCK_VALIDATE_RC: '1' } });
  assertSafe(r);
  assert.notEqual(r.status, 0, why(r));
  assert.equal(r.site, OLD_SITE);
  assert.equal(reloads(r), 0);
});

test('reload ไม่ผ่าน (มี site เดิม) → คืนไฟล์เดิม · exit ≠ 0', (t) => {
  const r = runRemote(t, { env: { MOCK_RELOAD_RC: '1' } });
  assertSafe(r);
  assert.notEqual(r.status, 0, why(r));
  assert.equal(r.site, OLD_SITE, `ไฟล์ใหม่ค้างอยู่หลัง reload ล้ม\n${why(r)}`);
});

test('validate ไม่ผ่าน (เดิมไม่มี site) → ลบไฟล์ใหม่ออก · exit ≠ 0', (t) => {
  const r = runRemote(t, { prior: null, env: { MOCK_VALIDATE_RC: '1' } });
  assertSafe(r);
  assert.notEqual(r.status, 0, why(r));
  assert.equal(r.site, null);
  assert.equal(reloads(r), 0);
});

test('reload ไม่ผ่าน (เดิมไม่มี site) → ลบไฟล์ใหม่ออก · exit ≠ 0', (t) => {
  const r = runRemote(t, { prior: null, env: { MOCK_RELOAD_RC: '1' } });
  assertSafe(r);
  assert.notEqual(r.status, 0, why(r));
  assert.equal(r.site, null, `ไฟล์ใหม่ค้างอยู่หลัง reload ล้ม\n${why(r)}`);
});

test('เดิมไม่มี site + ผ่านทั้งหมด → สร้าง site ใหม่', (t) => {
  const r = runRemote(t, { prior: null });
  assertSafe(r);
  assert.equal(r.status, 0, why(r));
  assert.equal(r.site, NEW_SITE);
  assert.equal(reloads(r), 1);
});

test('reload ไม่ผ่าน และคืนไฟล์เดิมไม่สำเร็จ → exit ≠ 0 พร้อมข้อความ "คืนไฟล์ site เดิมไม่สำเร็จ"', (t) => {
  const r = runRemote(t, { env: { MOCK_RELOAD_RC: '1' }, breakRestore: true });
  assertSafe(r);
  assert.notEqual(r.status, 0, why(r));
  assert.match(r.stderr, /คืนไฟล์ site เดิมไม่สำเร็จ/, why(r));
});

// ---------- แจ้งเตือนบนมือถือ: สร้างกุญแจ VAPID ครั้งแรกเท่านั้น ----------
const envVal = (r, k) => (r.envFile.match(new RegExp(`^${k}=(.*)$`, 'm')) ?? [])[1];
test('ครั้งแรก → สร้างกุญแจ VAPID คู่ใหม่ + subject เป็นที่อยู่เว็บ · ครั้งต่อไปใช้คู่เดิม', (t) => {
  const r = runRemote(t, { prior: NEW_SITE, candidate: NEW_SITE });
  assertSafe(r);
  assert.equal(r.status, 0, why(r));
  const pub = envVal(r, 'WEB_PUSH_PUBLIC_KEY');
  const priv = envVal(r, 'WEB_PUSH_PRIVATE_KEY');
  assert.match(pub ?? '', /^[A-Za-z0-9_-]{87}$/);
  assert.match(priv ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.equal(envVal(r, 'WEB_PUSH_SUBJECT'), 'https://rent.example.invalid');
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(priv), 'ห้ามแสดงกุญแจลับบนจอ');
  const again = runRemote(t, { prior: NEW_SITE, candidate: NEW_SITE, priorEnv: r.envFile });
  assert.equal(again.status, 0, why(again));
  assert.equal(envVal(again, 'WEB_PUSH_PUBLIC_KEY'), pub);
  assert.equal(envVal(again, 'WEB_PUSH_PRIVATE_KEY'), priv);
  assert.equal(again.envFile.match(/^WEB_PUSH_PUBLIC_KEY=/gm)?.length, 1);
});
