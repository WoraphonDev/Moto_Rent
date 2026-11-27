// จำลองขั้น 2/3 ของ deploy.sh ในเครื่อง (โฟลเดอร์จำลอง /opt/moto ใน scratch)
// ไม่แตะ VPS · docker ถูกเรียกแค่ `compose config` (อ่านอย่างเดียว) หรือถูกแทนด้วย shim ที่บันทึกการเรียก
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate } from '../isolation-validate.mjs';

const VPS = dirname(dirname(fileURLToPath(import.meta.url)));
const LIB = readFileSync(join(VPS, 'remote-render.sh'), 'utf8');
const OVERRIDE = 'networks:\n  edge:\n    name: moto_edge\n    external: true\nservices:\n  api:\n    environment:\n      OWNER_TOTP_REQUIRED: "false"\n';
const UNSAFE = 'networks:\n  edge:\n    name: friday_default\n    external: true\nservices:\n  web:\n    networks:\n      edge:\n        aliases: [web]\n';
const scratch = () => process.env.AUDIT_SCRATCH ?? tmpdir();
const sha = (s) => execFileSync('shasum', ['-a', '256'], { input: s }).toString().split(' ')[0];

function fakeHost(override = OVERRIDE) {
  const dir = mkdtempSync(join(scratch(), 'fakehost-'));
  if (override) writeFileSync(join(dir, 'compose.override.yml'), override);
  copyFileSync(join(VPS, 'compose.yml'), join(dir, 'compose.yml'));
  // .env ที่พยายามเปลี่ยนไฟล์/ชื่อ project ต้องไม่มีผล · ค่าหลอกสำหรับ render เท่านั้น
  writeFileSync(join(dir, '.env'), 'COMPOSE_PROJECT_NAME=friday\nCOMPOSE_FILE=/nonexistent.yml\nTAG=abc\nTOTP_ENC_KEY=render-only\nCHANNEL_ENC_KEY=render-only\nRENTAL_WORKER_DB_PASSWORD=render-only\nRENTAL_PLATFORM_DB_PASSWORD=render-only\n');
  return dir;
}
function bash(script, env) {
  return spawnSync('bash', ['-s'], { input: `${LIB}\nset -euo pipefail\ncd "$APP_DIR"\n${script}\n`, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
}
/** ขั้น 2: compose.yml ใหม่ทาง stdin (base64 แบบเดียวกับ deploy.sh) → JSON ที่ Mac ตรวจ */
function phaseA(dir) {
  const b64 = readFileSync(join(VPS, 'compose.yml')).toString('base64');
  const r = bash(`printf %s "${b64}" | base64 -d | moto_render -`, { APP_DIR: dir });
  assert.equal(r.status, 0, r.stderr.toString());
  return r.stdout.toString();
}
/** ขั้น 3: วาง JSON ที่ตรวจแล้วตามไบต์เดิม (แบบเดียวกับ deploy.sh) */
function freeze(dir, json) {
  mkdirSync(join(dir, '.deploy'), { recursive: true });
  const f = join(dir, '.deploy', 'compose.abc.test.json');
  writeFileSync(f, json);
  chmodSync(f, 0o400);
  return f;
}

test('ขั้น 2 ผ่าน validator · project=moto แม้ .env ตั้ง COMPOSE_PROJECT_NAME/COMPOSE_FILE', () => {
  const dir = fakeHost();
  assert.deepEqual(validate(JSON.parse(phaseA(dir)), { projectDir: dir }), []);
});

test('override บนเครื่องพาเข้า friday_default → ขั้น 2 ไม่ผ่าน (ก่อนเขียนอะไร)', () => {
  const dir = fakeHost('networks:\n  edge:\n    name: friday_default\n    external: true\n');
  const p = validate(JSON.parse(phaseA(dir)), { projectDir: dir });
  assert.ok(p.some((x) => /moto_edge/.test(x)), JSON.stringify(p));
});

test('TOCTOU: แก้ override + compose.yml ให้อันตรายหลังตรวจ → moto_dc ยังใช้ config ที่ตรวจแล้วเท่านั้น', () => {
  const dir = fakeHost();
  const json = phaseA(dir);
  assert.deepEqual(validate(JSON.parse(json), { projectDir: dir }), []);
  const frozen = freeze(dir, json);
  // หลังตรวจ: มีคนแก้ไฟล์ต้นฉบับบนเครื่อง
  writeFileSync(join(dir, 'compose.override.yml'), UNSAFE);
  writeFileSync(join(dir, 'compose.yml'), readFileSync(join(VPS, 'compose.yml'), 'utf8').replace('name: moto_edge', 'name: friday_default'));
  // คำสั่งเดียวกับที่ deploy ใช้ (moto_dc) · แทนค่า env แล้ว (render ในเครื่องเท่านั้น)
  const r = bash('moto_dc config --format json', { APP_DIR: dir, FROZEN: frozen, EXPECTED_HASH: sha(json) });
  assert.equal(r.status, 0, r.stderr.toString());
  const used = JSON.parse(r.stdout.toString());
  assert.deepEqual(validate(used, { projectDir: dir }), []);
  assert.equal(used.name, 'moto');
  assert.equal(used.networks.edge.name, 'moto_edge');
  assert.deepEqual(used.services.web.networks.edge.aliases, ['moto-web']);
  assert.equal(used.services.postgres.volumes[1].source, `${dir}/postgres-init.sh`);
  assert.equal(used.services.api.image, 'moto-api:abc');
});

test('ไฟล์ที่ตรึงถูกแก้ (hash ไม่ตรง) → moto_dc หยุด และไม่เรียก docker เลย', () => {
  const dir = fakeHost();
  const json = phaseA(dir);
  const frozen = join(dir, '.deploy', 'compose.abc.test.json');
  mkdirSync(join(dir, '.deploy'), { recursive: true });
  writeFileSync(frozen, json.replace('"moto_edge"', '"friday_default"'));
  // shim: docker ปลอมที่บันทึกการเรียก
  const bin = mkdtempSync(join(scratch(), 'shim-'));
  const calls = join(bin, 'calls.log');
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" >> "${calls}"\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  for (const cmd of ['up -d postgres valkey', 'run -T --rm migrate', 'up -d --remove-orphans api web']) {
    const r = spawnSync('bash', ['-s'], {
      input: `${LIB}\nset -euo pipefail\ncd "$APP_DIR"\nmoto_dc ${cmd}\n`,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, APP_DIR: dir, FROZEN: frozen, EXPECTED_HASH: sha(json) },
    });
    assert.notEqual(r.status, 0, `moto_dc ${cmd} must fail`);
    assert.match(r.stderr.toString(), /ไม่ตรงกับที่ตรวจ/);
  }
  assert.equal(existsSync(calls), false, 'docker must not be invoked');
});

test('ไฟล์ที่ตรึงให้ผลเท่ากับไฟล์ต้นฉบับทุกไบต์ (bind path / project / $$ escape คงเดิม)', () => {
  const dir = fakeHost();
  const json = phaseA(dir);
  const frozen = freeze(dir, json);
  const direct = bash('args=(); while IFS= read -r a; do args+=("$a"); done < <(moto_files compose.yml)\ndocker compose -p moto --project-directory "$APP_DIR" "${args[@]}" config --format json', { APP_DIR: dir });
  const viaFrozen = bash('moto_dc config --format json', { APP_DIR: dir, FROZEN: frozen, EXPECTED_HASH: sha(json) });
  assert.equal(direct.status, 0, direct.stderr.toString());
  assert.equal(viaFrozen.status, 0, viaFrozen.stderr.toString());
  assert.equal(viaFrozen.stdout.toString(), direct.stdout.toString());
});
