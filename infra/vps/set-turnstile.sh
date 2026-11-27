#!/usr/bin/env bash
# ตั้งกันบอทหน้าจอง (Cloudflare Turnstile) บนเซิร์ฟเวอร์ · ถามค่าในเครื่อง ไม่ผ่านแชต และไม่แสดง secret บนจอ
#   ssh -t -i ~/.ssh/friday_vps root@<vps> /opt/moto/set-turnstile.sh        ตั้ง/เปลี่ยน key
#   ssh -t -i ~/.ssh/friday_vps root@<vps> /opt/moto/set-turnstile.sh --off  ปิด (ลบ key)
# แล้ว deploy อีกครั้งให้ API ใช้ค่าใหม่
# ตรวจรูปแบบก่อนบันทึก: API ไม่ยอมเริ่มถ้า key ผิดรูปแบบหรือมีแค่ตัวเดียว
set -euo pipefail
cd "$(dirname "$0")"
touch .env && chmod 600 .env
if [ "${1:-}" = "--off" ]; then
  cp .env ".env.bak-$(date +%Y%m%d-%H%M%S)" && chmod 600 .env.bak-*
  sed -i '/^TURNSTILE_SITE_KEY=/d;/^TURNSTILE_SECRET_KEY=/d' .env
  echo "ปิดแล้ว · deploy อีกครั้งให้ API ใช้ค่าใหม่"
  exit 0
fi
read -r -p "Turnstile site key: " site
read -r -s -p "Turnstile secret key (ไม่แสดง): " secret
echo
site="$(printf '%s' "$site" | tr -d '[:space:]')"
secret="$(printf '%s' "$secret" | tr -d '[:space:]')"
[[ "$site" =~ ^[0-9A-Za-z_-]{10,100}$ ]] || { echo "site key รูปแบบไม่ถูก (ไม่ได้บันทึก)" >&2; exit 1; }
[[ "$secret" =~ ^[0-9A-Za-z_-]{10,200}$ ]] || { echo "secret key รูปแบบไม่ถูก (ไม่ได้บันทึก)" >&2; exit 1; }
[ "$site" != "$secret" ] || { echo "site key กับ secret key ต้องเป็นคนละค่า (ไม่ได้บันทึก)" >&2; exit 1; }
cp .env ".env.bak-$(date +%Y%m%d-%H%M%S)" && chmod 600 .env.bak-*
sed -i '/^TURNSTILE_SITE_KEY=/d;/^TURNSTILE_SECRET_KEY=/d' .env
{
  echo "TURNSTILE_SITE_KEY=$site"
  echo "TURNSTILE_SECRET_KEY=$secret"
} >> .env
echo "บันทึกแล้ว · deploy อีกครั้งให้ API ใช้ค่าใหม่"
