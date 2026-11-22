// node --test infra/vps/test/   (ต้องมี docker compose ในเครื่อง · ไม่แตะ container/volume ใด ๆ: ใช้แค่ `config`)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate } from '../isolation-validate.mjs';

const VPS = dirname(dirname(fileURLToPath(import.meta.url)));
const BASE = readFileSync(join(VPS, 'compose.yml'), 'utf8');
/** override ที่ใช้อยู่บนเครื่อง (ตามบันทึก): edge → moto_edge + ปิดบังคับ TOTP ของเจ้าของชั่วคราว */
const HOST_OVERRIDE = `networks:
  edge:
    name: moto_edge
    external: true
services:
  api:
    environment:
      OWNER_TOTP_REQUIRED: "false"
`;
const scratch = process.env.AUDIT_SCRATCH ?? tmpdir();

/** render แบบเดียวกับ deploy.sh (compose.yml จาก stdin · project dir = โฟลเดอร์ของ compose) */
function render(override, project = 'moto') {
  const dir = mkdtempSync(join(scratch, 'iso-'));
  const args = ['compose', '-p', project, '--project-directory', VPS, '-f', '-'];
  if (override) {
    writeFileSync(join(dir, 'override.yml'), override);
    args.push('-f', join(dir, 'override.yml'));
  }
  args.push('config', '--no-interpolate', '--format', 'json');
  return JSON.parse(execFileSync('docker', args, { input: BASE, env: { PATH: process.env.PATH, HOME: process.env.HOME } }).toString());
}
const opts = { projectDir: VPS };
const clone = (o) => JSON.parse(JSON.stringify(o));
function rejects(c, re) {
  const p = validate(c, opts);
  assert.ok(p.some((x) => re.test(x)), `expected ${re} in ${JSON.stringify(p)}`);
}

test('ผ่าน: compose.yml อย่างเดียว', () => assert.deepEqual(validate(render(), opts), []));
test('ผ่าน: compose.yml + override ของเครื่อง (moto_edge + OWNER_TOTP_REQUIRED=false)', () => assert.deepEqual(validate(render(HOST_OVERRIDE), opts), []));

const cases = [
  ['edge ชี้ friday_default', 'networks:\n  edge:\n    name: friday_default\n', /network edge must be named moto_edge/],
  ['api เข้า network ของ Friday เพิ่ม', 'networks:\n  fr:\n    external: true\n    name: friday_default\nservices:\n  api:\n    networks:\n      fr: {}\n', /networks must be exactly|api: networks must be exactly/],
  ['network ภายนอกชื่ออื่น (ไม่ใช่แค่ friday_default)', 'networks:\n  other:\n    external: true\n    name: shared_net\nservices:\n  web:\n    networks:\n      other: {}\n', /web: networks must be exactly/],
  ['postgres เข้า edge', 'services:\n  postgres:\n    networks:\n      edge: {}\n', /postgres: networks must be exactly/],
  ['alias web (ชนกับ Friday)', 'services:\n  web:\n    networks:\n      edge:\n        aliases: [web]\n', /alias "web"/],
  ['alias api บน internal', 'services:\n  api:\n    networks:\n      internal:\n        aliases: [api]\n', /alias "api"/],
  ['volume ชี้ friday_pgdata', 'volumes:\n  pgdata:\n    name: friday_pgdata\n', /volume pgdata must be named moto_pgdata/],
  ['volume external', 'volumes:\n  uploads:\n    external: true\n    name: moto_uploads\n', /uploads must not be external/],
  ['volume driver_opts bind', 'volumes:\n  uploads:\n    driver_opts: { type: none, o: bind, device: /opt/friday/uploads }\n', /driver_opts/],
  ['bind docker.sock', 'services:\n  api:\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n', /docker socket/],
  ['bind โฟลเดอร์ของ Friday', 'services:\n  web:\n    volumes:\n      - /opt/friday/uploads:/x:ro\n', /web: mount bind/],
  ['privileged', 'services:\n  api:\n    privileged: true\n', /privileged is not allowed/],
  ['pid host', 'services:\n  web:\n    pid: host\n', /pid is not allowed/],
  ['ipc แชร์กับ container อื่น', 'services:\n  web:\n    ipc: "container:friday-api-1"\n', /ipc is not allowed/],
  ['cap_add', 'services:\n  api:\n    cap_add: [NET_ADMIN]\n', /cap_add is not allowed/],
  ['เปิด port ตรง', 'services:\n  postgres:\n    ports: ["5432:5432"]\n', /ports is not allowed/],
  ['service เกิน', 'services:\n  extra:\n    image: alpine\n    networks: [edge]\n', /services must be exactly/],
  ['ชื่อ network ใช้ ${VAR}', 'networks:\n  edge:\n    name: ${EDGE_NET}\n', /must be named moto_edge|interpolation/],
];
for (const [name, ovr, re] of cases) test(`ไม่ผ่าน: ${name}`, () => rejects(render(ovr), re));

test('ไม่ผ่าน: ชื่อ project ไม่ใช่ moto', () => rejects(render(null, 'friday'), /project name must be moto/));
test('ไม่ผ่าน: network_mode host / service', () => {
  for (const mode of ['host', 'service:friday-api', 'container:friday-api-1']) {
    const c = clone(render());
    c.services.web.network_mode = mode;
    rejects(c, /network_mode is not allowed/);
  }
});
test('ไม่ผ่าน: service หาย', () => {
  const c = clone(render());
  delete c.services.valkey;
  rejects(c, /services must be exactly/);
});
test('ไม่ผ่าน: bind นอกโฟลเดอร์ project แม้ชื่อไฟล์ตรง', () => {
  const c = clone(render());
  c.services.postgres.volumes[1].source = '/opt/friday/postgres-init.sh';
  rejects(c, /postgres: mount bind/);
});
test('ไม่ผ่าน: ไม่ใช่ JSON object', () => assert.ok(validate(null).length > 0));
