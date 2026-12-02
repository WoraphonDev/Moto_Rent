#!/usr/bin/env bash
# ตั้งบัญชีส่งอีเมล (ใบเสร็จลูกค้า · ยืนยันอีเมล · กู้บัญชี) บนเซิร์ฟเวอร์ · ถามค่าในเครื่อง ไม่ผ่านแชต และไม่แสดงรหัสผ่านบนจอ
#   ssh -t -i ~/.ssh/friday_vps root@<vps> /opt/moto/set-smtp.sh        ตั้ง/เปลี่ยนบัญชี
#   ssh -t -i ~/.ssh/friday_vps root@<vps> /opt/moto/set-smtp.sh --off  ปิด (ลบค่า · production จะส่งอีเมลไม่ได้)
# แล้ว deploy อีกครั้งให้ API ใช้ค่าใหม่
# เก็บเป็น SMTP_URL (รหัสผ่าน URL-encode แล้ว · ไม่มี $ ให้ compose แปลความ) + MAIL_FROM ใน /opt/moto/.env (0600)
# Gmail: smtp.gmail.com · พอร์ต 465 · ผู้ใช้ = อีเมล Gmail · รหัสผ่าน = App password 16 ตัว (ไม่ใช่รหัสผ่านปกติ) · ผู้ส่งต้องเป็นอีเมลเดียวกัน
set -euo pipefail
# นับ/encode เป็นไบต์ (รหัสผ่านที่มีอักขระนอก ASCII ก็ encode ถูก)
export LC_ALL=C
cd "$(dirname "$0")"
touch .env && chmod 600 .env
backup() { cp .env ".env.bak-$(date +%Y%m%d-%H%M%S)" && chmod 600 .env.bak-*; }
if [ "${1:-}" = "--off" ]; then
  backup
  sed -i '/^SMTP_URL=/d;/^MAIL_FROM=/d' .env
  echo "ปิดแล้ว · deploy อีกครั้งให้ API ใช้ค่าใหม่"
  exit 0
fi
# URL-encode ทุกตัวที่ไม่ใช่ A-Z a-z 0-9 - . _ ~ (รหัสผ่านมี @ : / $ % ได้)
enc() {
  local s="$1" out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in [A-Za-z0-9.~_-]) out+="$c" ;; *) out+="$(printf '%%%02X' "'$c")" ;; esac
  done
  printf '%s' "$out"
}
read -r -p "SMTP host (เช่น smtp.gmail.com): " host
read -r -p "พอร์ต [465]: " port
read -r -p "ชื่อผู้ใช้ (อีเมล): " user
read -r -s -p "รหัสผ่าน / App password (ไม่แสดง): " pass
echo
read -r -p "ชื่อผู้ส่งที่ลูกค้าเห็น [Moto Rent]: " name
read -r -p "อีเมลผู้ส่ง [$user]: " from
host="$(printf '%s' "$host" | tr -d '[:space:]')"
port="$(printf '%s' "${port:-465}" | tr -d '[:space:]')"
user="$(printf '%s' "$user" | tr -d '[:space:]')"
pass="$(printf '%s' "$pass" | tr -d '[:space:]')"
from="$(printf '%s' "${from:-$user}" | tr -d '[:space:]')"
name="${name:-Moto Rent}"
[[ "$host" =~ ^[A-Za-z0-9.-]{3,253}$ ]] || { echo "host รูปแบบไม่ถูก (ไม่ได้บันทึก)" >&2; exit 1; }
[[ "$port" =~ ^(25|465|587|2465|2587)$ ]] || { echo "พอร์ตต้องเป็น 465 หรือ 587 (หรือ 25/2465/2587) (ไม่ได้บันทึก)" >&2; exit 1; }
[[ "$user" =~ ^[^[:space:]]{1,200}$ ]] || { echo "ชื่อผู้ใช้ว่าง (ไม่ได้บันทึก)" >&2; exit 1; }
[ -n "$pass" ] || { echo "รหัสผ่านว่าง (ไม่ได้บันทึก)" >&2; exit 1; }
[[ "$from" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "อีเมลผู้ส่งรูปแบบไม่ถูก (ไม่ได้บันทึก)" >&2; exit 1; }
case "$name" in *[\"\<\>\$\`\\]*) echo "ชื่อผู้ส่งมีตัวอักษรที่ใช้ไม่ได้ (\" < > \$ \` \\) (ไม่ได้บันทึก)" >&2; exit 1 ;; esac
# นับเป็นตัวอักษร ไม่ใช่ไบต์ (ภาษาไทย 1 ตัว = 3 ไบต์ · ตัดไบต์ต่อท้ายของ UTF-8 ออกก่อนนับ)
chars=$(printf '%s' "$name" | tr -d '\200-\277' | wc -c | tr -d ' ')
[ "$chars" -ge 1 ] && [ "$chars" -le 80 ] || { echo "ชื่อผู้ส่งยาว $chars ตัว · ได้ไม่เกิน 80 ตัว (ไม่ได้บันทึก)" >&2; exit 1; }
# 465 = TLS ตั้งแต่ต้น (smtps) · 587/25 = STARTTLS (smtp + บังคับ TLS)
if [ "$port" = "465" ] || [ "$port" = "2465" ]; then scheme="smtps"; tls=""; else scheme="smtp"; tls="?requireTLS=true"; fi
url="$scheme://$(enc "$user"):$(enc "$pass")@$host:$port$tls"
backup
sed -i '/^SMTP_URL=/d;/^MAIL_FROM=/d' .env
{
  echo "SMTP_URL=$url"
  echo "MAIL_FROM=\"$name <$from>\""
} >> .env
echo "บันทึกแล้ว ($scheme · $host:$port · ผู้ส่ง $name <$from>) · deploy อีกครั้งให้ API ใช้ค่าใหม่"
