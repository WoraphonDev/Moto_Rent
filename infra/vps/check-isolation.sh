#!/usr/bin/env bash
# ตรวจในเครื่อง (ไม่แตะ VPS · ใช้แค่ `docker compose config`) ว่า compose ของ Motocycle แยกจาก Friday
# ใช้ render แบบเดียวกับที่ deploy.sh ใช้บนเครื่องจริง (remote-render.sh) + isolation-validate.mjs
#   infra/vps/check-isolation.sh
#   OVERRIDE=<สำเนา compose.override.yml ของเครื่อง> infra/vps/check-isolation.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=remote-render.sh
. "$here/remote-render.sh"
if [ -n "${OVERRIDE:-}" ]; then
  APP_DIR="$(mktemp -d "${AUDIT_SCRATCH:-${TMPDIR:-/tmp}}/moto-iso.XXXXXX")"
  trap 'rm -rf "$APP_DIR"' EXIT
  cp "$here/compose.yml" "$APP_DIR/compose.yml"
  cp "$OVERRIDE" "$APP_DIR/compose.override.yml"
else
  APP_DIR="$here"
fi
export APP_DIR
moto_render compose.yml | node "$here/isolation-validate.mjs" --project-dir "$APP_DIR"
