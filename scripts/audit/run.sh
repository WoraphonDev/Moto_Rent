#!/usr/bin/env bash
# รัน harness ตรวจความพร้อมกับระบบ audit ในเครื่อง (compose project moto-audit · web :3391 → api :4191)
#   scripts/audit/run.sh <โฟลเดอร์เก็บ log>
# 1) ทดสอบตัวเอง: ตั้งใจคาดค่าผิด (AUDIT_MUTATE) ต้องได้ exit ≠ 0 ทุกกรณี
# 2) รันจริง: ต้องได้ exit 0
set -uo pipefail
out="${1:?log dir required}"
mkdir -p "$out"
here="$(cd "$(dirname "$0")" && pwd)"
export AUDIT_BASE="${AUDIT_BASE:-http://127.0.0.1:3391}"

# ล้างตัวนับ rate limit เฉพาะ Valkey ของ moto-audit (ทุกคำขอมาจาก IP เดียวกัน)
clear_rl() {
  docker exec moto-audit-valkey-1 sh -c 'valkey-cli --scan --pattern "rl:*" | xargs -r valkey-cli del >/dev/null'
}

status=0
for spec in "flow.mjs:fixture1.overlap-request-when-full" "flow.mjs:fixture2.confirm-same-asset-overlap" "flow.mjs:page/settings/shop.status" "flow.mjs:media.list-unfiltered.rejected" \
            "media.mjs:read.own.header.nosniff" "media.mjs:read.own.bytes-identical" "media.mjs:read.other-shop" "media.mjs:upload.other-shop-customer.rejected"; do
  f="${spec%%:*}"; m="${spec#*:}"
  clear_rl
  AUDIT_MUTATE="$m" node "$here/$f" > "$out/selftest-${f%.mjs}-${m//\//_}.log" 2>&1
  rc=$?
  log="$out/selftest-${f%.mjs}-${m//\//_}.log"
  fails="$(grep -c '^FAIL' "$log")"
  # ผ่านได้เฉพาะเมื่อ exit ≠ 0 และข้อที่ตกมีข้อเดียว = ข้อที่ตั้งใจคาดผิด (ไม่ใช่ตกเพราะอย่างอื่นก่อนถึง)
  if [ $rc -ne 0 ] && [ "$fails" = 1 ] && grep -q "^FAIL $m :: " "$log"; then
    echo "selftest ok: $f detects wrong $m (exit $rc, only that check failed)"
  else
    echo "SELFTEST FAIL: $f mutate=$m exit=$rc fail-lines=$fails"; status=1
  fi
done

for f in flow.mjs media.mjs; do
  clear_rl
  node "$here/$f" > "$out/${f%.mjs}.log" 2>&1
  rc=$?
  echo "$f exit=$rc $(tail -1 "$out/${f%.mjs}.log")"
  [ $rc -eq 0 ] || status=1
done
# ชี้ไปที่อื่นต้องถูกปฏิเสธก่อนส่งคำขอใด ๆ
for bad in https://rent.45-141-26-85.sslip.io http://127.0.0.1:3100 http://10.0.0.5:3391; do
  if AUDIT_BASE="$bad" node "$here/flow.mjs" > "$out/guard-$(echo "$bad" | tr -c 'a-z0-9' _).log" 2>&1; then echo "GUARD FAIL: $bad accepted"; status=1; else echo "guard ok: refused $bad"; fi
done
exit $status
