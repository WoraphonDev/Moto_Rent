// จำลองขั้น 2/3 ของ deploy.sh ในเครื่อง (โฟลเดอร์จำลอง /opt/moto ใน scratch · ไม่แตะ VPS/container)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate } from '../isolation-validate.mjs';

const VPS = dirname(dirname(fileURLToPath(import.meta.url)));
const LIB = readFileSync(join(VPS, 'remote-render.sh'), 'utf8');
const OVERRIDE = 'networks:\n  edge:\n    name: moto_edge\n    external: true\nservices:\n  api:\n    environment:\n      OWNER_TOTP_REQUIRED: "false"\n';

function fakeHost(override = OVERRIDE) {
  const dir = mkdtempSync(join(process.env.AUDIT_SCRATCH ?? tmpdir(), 'fakehost-'));
  if (override) writeFileSync(join(dir, 'compose.override.yml'), override);
  // .env ที่พยายามเปลี่ยนไฟล์/ชื่อ project ต้องไม่มีผล (deploy ใช้ -p/-f ชัดเจน)
  writeFileSync(join(dir, '.env'), 'COMPOSE_PROJECT_NAME=friday\nCOMPOSE_FILE=/nonexistent.yml\nTAG=abc\n');
  return dir;
}
/** ขั้น 2: compose.yml ใหม่ทาง stdin (base64 แบบเดียวกับ deploy.sh) */
function phaseA(dir) {
  const b64 = readFileSync(join(VPS, 'compose.yml')).toString('base64');
  const script = `${LIB}\nset -euo pipefail\ncd "$APP_DIR"\nprintf %s "${b64}" | base64 -d | moto_render -\n`;
  return execFileSync('bash', ['-s'], { input: script, env: { PATH: process.env.PATH, HOME: process.env.HOME, APP_DIR: dir } }).toString();
}
/** ขั้น 3: render ซ้ำจากไฟล์ที่วางแล้ว → hash */
function phaseB(dir) {
  const r = spawnSync('bash', ['-s'], { input: `${LIB}\nset -euo pipefail\ncd "$APP_DIR"\nmoto_render compose.yml | moto_sha\n`, env: { PATH: process.env.PATH, HOME: process.env.HOME, APP_DIR: dir } });
  assert.equal(r.status, 0, r.stderr.toString());
  return r.stdout.toString().trim();
}
const sha = (s) => execFileSync('shasum', ['-a', '256'], { input: s }).toString().split(' ')[0];

test('ขั้น 2 ผ่าน validator (project=moto แม้ .env ตั้ง COMPOSE_PROJECT_NAME/COMPOSE_FILE) · ขั้น 3 ได้ hash เดียวกัน', () => {
  const dir = fakeHost();
  const json = phaseA(dir);
  assert.deepEqual(validate(JSON.parse(json), { projectDir: dir }), []);
  copyFileSync(join(VPS, 'compose.yml'), join(dir, 'compose.yml'));
  assert.equal(phaseB(dir), sha(json));
});

test('override ถูกแก้ระหว่างขั้น 2 กับ 3 → hash ไม่ตรง (deploy หยุด)', () => {
  const dir = fakeHost();
  const json = phaseA(dir);
  copyFileSync(join(VPS, 'compose.yml'), join(dir, 'compose.yml'));
  writeFileSync(join(dir, 'compose.override.yml'), `${OVERRIDE}  web:\n    networks:\n      edge:\n        aliases: [web]\n`);
  assert.notEqual(phaseB(dir), sha(json));
});

test('override บนเครื่องพาเข้า friday_default → ขั้น 2 ไม่ผ่าน (ก่อนเขียนอะไร)', () => {
  const dir = fakeHost('networks:\n  edge:\n    name: friday_default\n    external: true\n');
  const p = validate(JSON.parse(phaseA(dir)), { projectDir: dir });
  assert.ok(p.some((x) => /moto_edge/.test(x)), JSON.stringify(p));
});

test('ไฟล์ config ที่ตรึงไว้ (แทนค่า env แล้ว) ยังผ่าน validator และใช้ project moto', () => {
  const dir = fakeHost();
  writeFileSync(join(dir, '.env'), 'COMPOSE_PROJECT_NAME=friday\nTAG=abc\nTOTP_ENC_KEY=render-only\n');
  copyFileSync(join(VPS, 'compose.yml'), join(dir, 'compose.yml'));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, APP_DIR: dir };
  const script = `${LIB}\nset -euo pipefail\ncd "$APP_DIR"\nargs=(); while IFS= read -r a; do args+=("$a"); done < <(moto_files compose.yml)\ndocker compose -p moto --project-directory "$APP_DIR" "\${args[@]}" config > frozen.yml\ndocker compose -p moto --project-directory "$APP_DIR" -f "$APP_DIR/frozen.yml" config --no-interpolate --format json\n`;
  const c = JSON.parse(execFileSync('bash', ['-s'], { input: script, env }).toString());
  assert.deepEqual(validate(c, { projectDir: dir }), []);
  assert.equal(c.services.api.image, 'moto-api:abc');
});
