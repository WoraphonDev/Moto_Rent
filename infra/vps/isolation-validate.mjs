#!/usr/bin/env node
// ตรวจ effective compose config ของ Motocycle (ผลของ `docker compose -p moto -f compose.yml -f compose.override.yml config --no-interpolate --format json`)
// ว่าแยกจาก Friday จริง · อ่าน JSON จาก stdin · ไม่ผ่าน = exit 1 พร้อมรายการปัญหา (ไม่พิมพ์ค่า env)
//   node infra/vps/isolation-validate.mjs --project-dir /opt/moto < rendered.json
// ใช้ --no-interpolate: ค่าที่ตรวจทุกช่องต้องเป็นค่าตายตัว (มี ${...} = ไม่ผ่าน) จึงรู้แน่ว่า .env เปลี่ยนโครงสร้างไม่ได้
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PROJECT = 'moto';

/** network ที่ประกาศได้: key → ชื่อจริง + external */
const NETWORKS = { internal: { name: 'moto_internal', external: false }, edge: { name: 'moto_edge', external: true } };

/** service ที่ต้องมีครบพอดี · network ที่เข้าได้ (ต้องตรงทุกตัว) · alias ที่อนุญาตต่อ network · mount ที่อนุญาต */
const SERVICES = {
  migrate: { networks: { internal: [] }, mounts: [] },
  api: { networks: { internal: [], edge: ['moto-api'] }, mounts: [{ type: 'volume', source: 'uploads', target: '/data/uploads' }] },
  web: { networks: { edge: ['moto-web'] }, mounts: [] },
  postgres: {
    networks: { internal: ['moto-postgres'] },
    mounts: [
      { type: 'volume', source: 'pgdata', target: '/var/lib/postgresql' },
      { type: 'bind', source: 'postgres-init.sh', target: '/docker-entrypoint-initdb.d/10-roles.sh', readOnly: true },
    ],
  },
  valkey: { networks: { internal: ['moto-valkey'] }, mounts: [{ type: 'volume', source: 'valkeydata', target: '/data' }] },
};

/** volume ที่ประกาศได้: key → ชื่อจริง (ของ Moto เท่านั้น · ห้าม external) */
const VOLUMES = { pgdata: 'moto_pgdata', valkeydata: 'moto_valkeydata', uploads: 'moto_uploads' };

/** ช่องที่ทำให้ container หลุดจากการแยก หรือแชร์ namespace กับคนอื่น */
const FORBIDDEN_KEYS = [
  'network_mode', 'pid', 'ipc', 'uts', 'userns_mode', 'cgroup', 'cgroup_parent', 'privileged', 'cap_add', 'devices',
  'volumes_from', 'links', 'external_links', 'extra_hosts', 'container_name', 'ports', 'expose', 'security_opt',
  'device_cgroup_rules', 'runtime', 'sysctls', 'secrets', 'configs', 'build',
];

const eqSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const hasVar = (v) => typeof v === 'string' && v.includes('${');

/** คืนรายการปัญหา (ว่าง = ผ่าน) */
export function validate(c, { projectDir } = {}) {
  const f = [];
  if (!c || typeof c !== 'object') return ['config is not an object'];
  if (c.name !== PROJECT) f.push(`project name must be ${PROJECT} (got ${JSON.stringify(c.name)})`);

  // network
  const nets = c.networks ?? {};
  if (!eqSet(Object.keys(nets), Object.keys(NETWORKS))) f.push(`networks must be exactly [${Object.keys(NETWORKS)}] (got [${Object.keys(nets)}])`);
  for (const [k, want] of Object.entries(NETWORKS)) {
    const n = nets[k];
    if (!n) continue;
    if (n.name !== want.name) f.push(`network ${k} must be named ${want.name} (got ${JSON.stringify(n.name)})`);
    if (!!n.external !== want.external) f.push(`network ${k} external must be ${want.external}`);
    if (n.driver && n.driver !== 'bridge') f.push(`network ${k} driver must be bridge`);
  }

  // volume
  const vols = c.volumes ?? {};
  if (!eqSet(Object.keys(vols), Object.keys(VOLUMES))) f.push(`volumes must be exactly [${Object.keys(VOLUMES)}] (got [${Object.keys(vols)}])`);
  for (const [k, name] of Object.entries(VOLUMES)) {
    const v = vols[k];
    if (!v) continue;
    if (v.name !== name) f.push(`volume ${k} must be named ${name} (got ${JSON.stringify(v.name)})`);
    if (v.external) f.push(`volume ${k} must not be external`);
    if (v.driver && v.driver !== 'local') f.push(`volume ${k} driver must be local`);
    if (v.driver_opts) f.push(`volume ${k} must not set driver_opts (could bind another path)`);
  }

  // service
  const svcs = c.services ?? {};
  if (!eqSet(Object.keys(svcs), Object.keys(SERVICES))) f.push(`services must be exactly [${Object.keys(SERVICES)}] (got [${Object.keys(svcs)}])`);
  for (const [name, want] of Object.entries(SERVICES)) {
    const s = svcs[name];
    if (!s) continue;
    for (const k of FORBIDDEN_KEYS) if (s[k] !== undefined && s[k] !== false && !(Array.isArray(s[k]) && !s[k].length)) f.push(`${name}: ${k} is not allowed`);
    const sn = s.networks ?? {};
    if (!eqSet(Object.keys(sn), Object.keys(want.networks))) f.push(`${name}: networks must be exactly [${Object.keys(want.networks)}] (got [${Object.keys(sn)}])`);
    for (const [net, cfg] of Object.entries(sn)) {
      const aliases = cfg?.aliases ?? [];
      const allowed = want.networks[net] ?? [];
      for (const a of aliases) if (!allowed.includes(a)) f.push(`${name}: alias ${JSON.stringify(a)} on ${net} is not allowed`);
      for (const k of ['ipv4_address', 'ipv6_address', 'link_local_ips', 'mac_address']) if (cfg?.[k]) f.push(`${name}: ${k} on ${net} is not allowed`);
    }
    const mounts = s.volumes ?? [];
    if (mounts.length !== want.mounts.length) f.push(`${name}: expected ${want.mounts.length} mount(s), got ${mounts.length}`);
    for (const m of mounts) {
      const src = String(m.source ?? '');
      if (src.includes('docker.sock') || String(m.target ?? '').includes('docker.sock')) f.push(`${name}: docker socket mount is not allowed`);
      const ok = want.mounts.find((w) => {
        if (w.type !== m.type || w.target !== m.target) return false;
        if (w.readOnly && m.read_only !== true) return false;
        if (w.type === 'volume') return m.source === w.source;
        // bind: ต้องเป็นไฟล์ในโฟลเดอร์ของ project เท่านั้น
        return projectDir ? src === `${projectDir.replace(/\/$/, '')}/${w.source}` : src.endsWith(`/${w.source}`);
      });
      if (!ok) f.push(`${name}: mount ${m.type} ${JSON.stringify(src)} -> ${JSON.stringify(m.target)} is not allowed`);
    }
    if (s.tmpfs) f.push(`${name}: tmpfs is not allowed`);
    if (hasVar(s.image) && !/^moto-(api|web):\$\{TAG(:-latest)?\}$/.test(s.image)) f.push(`${name}: image must not be built from env`);
  }
  // ค่าที่ตรวจต้องเป็นค่าตายตัว
  const structural = JSON.stringify({ name: c.name, networks: nets, volumes: vols, s: Object.fromEntries(Object.entries(svcs).map(([k, s]) => [k, { n: s.networks, v: s.volumes, ...Object.fromEntries(FORBIDDEN_KEYS.map((x) => [x, s[x]])) }])) });
  if (structural.includes('${')) f.push('network/volume/namespace fields must not use ${...} interpolation');
  return f;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const i = process.argv.indexOf('--project-dir');
  const projectDir = i > 0 ? process.argv[i + 1] : undefined;
  let c;
  try {
    c = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    console.error('ISOLATION FAIL: rendered config is not valid JSON');
    process.exit(1);
  }
  const problems = validate(c, { projectDir });
  if (problems.length) {
    console.error(`ISOLATION FAIL:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log('isolation ok: project=moto · services/networks/volumes/mounts exact · moto_edge external · no namespace sharing');
}
