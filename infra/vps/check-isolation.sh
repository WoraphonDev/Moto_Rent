#!/usr/bin/env bash
# ตรวจ (ในเครื่อง ไม่แตะ VPS) ว่า compose ของ Motocycle แยกจาก Friday:
#   - web/api ใช้ network ภายนอกชื่อ moto_edge เท่านั้น · ไม่มี service ไหนเข้า friday_default
#   - postgres/valkey อยู่ใน network ภายในเท่านั้น
# ใช้ค่าหลอกสำหรับ render เท่านั้น (ไม่ใช่รหัสจริง) · รันจากรากของ repo: infra/vps/check-isolation.sh
set -euo pipefail
cd "$(dirname "$0")"
files=(-f compose.yml)
# ถ้ามี override ของเครื่อง (เช่นคัดลอกมาจาก /opt/moto) ให้ตรวจรวมด้วย
[ -n "${OVERRIDE:-}" ] && files+=(-f "$OVERRIDE")
out="$(env -i PATH="$PATH" HOME="$HOME" TOTP_ENC_KEY=render-only docker compose "${files[@]}" config --format json 2>/dev/null)"
node -e '
const c = JSON.parse(process.argv[1]);
const fail = [];
const nets = c.networks || {};
for (const [k, n] of Object.entries(nets)) if (n.name === "friday_default") fail.push(`network ${k} -> friday_default`);
const edge = Object.entries(nets).find(([, n]) => n.name === "moto_edge" && n.external);
if (!edge) fail.push("no external network named moto_edge");
for (const [svc, s] of Object.entries(c.services || {})) {
  const used = Object.keys(s.networks || {});
  if (["postgres", "valkey", "migrate"].includes(svc) && edge && used.includes(edge[0])) fail.push(`${svc} must not join moto_edge`);
  if (["api", "web"].includes(svc) && edge && !used.includes(edge[0])) fail.push(`${svc} must join moto_edge`);
}
if (fail.length) { console.error("ISOLATION FAIL:\n  " + fail.join("\n  ")); process.exit(1); }
console.log("isolation ok: edge=moto_edge (external) · no friday_default");
' "$out"
