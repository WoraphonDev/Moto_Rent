#!/usr/bin/env bash
# deploy ระบบร้านเช่าขึ้น VPS (เครื่องเดียวกับ Friday) · รันจากรากของ repo บน Mac:
#   infra/vps/deploy.sh
#   VPS_HOST=root@<ip> VPS_KEY=~/.ssh/<key> APP_HOST=<host> infra/vps/deploy.sh
# VPS มี RAM 2 GB ไม่พอ build Next.js → build image linux/amd64 บน Mac แล้วส่งด้วย docker save | ssh docker load
# ไม่ต้องมี registry และไม่ต้องเก็บ token บนเครื่อง
#
# ห้ามกระทบ Friday (ข้อมูลจริง): สคริปต์นี้ไม่ restart/แก้ container, volume, network หรือ override ของ Friday
#   - web/api ของเราอยู่ moto_edge (มี friday-caddy-1 ร่วมแค่ตัวเดียว) · ไม่เข้า friday_default เด็ดขาด
#   - แตะ Friday แค่ไฟล์ site ของเราใน /opt/friday/sites + caddy reload และทำเฉพาะเมื่อไฟล์เปลี่ยน
#   - ตรวจก่อนและหลัง: network แยกจริง และ container ของ Friday ไม่ถูก restart
set -euo pipefail

VPS_HOST="${VPS_HOST:-root@45.141.26.85}"
VPS_KEY="${VPS_KEY:-$HOME/.ssh/friday_vps}"
APP_HOST="${APP_HOST:-rent.45-141-26-85.sslip.io}"
APP_DIR=/opt/moto
FRIDAY_DIR=/opt/friday
# tag ตามโค้ดของแอป (apps/packages/Dockerfile) · แก้แค่สคริปต์ deploy ไม่ต้อง build/ส่ง image ใหม่
TAG="$(git rev-parse HEAD:apps HEAD:packages HEAD:infra/docker HEAD:pnpm-lock.yaml | shasum | cut -c1-10)"
SSH=(ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o BatchMode=yes "$VPS_HOST")

if [ -n "$(git status --porcelain)" ]; then
  echo "มีไฟล์ที่ยังไม่ commit · deploy เฉพาะโค้ดที่ commit แล้ว (TAG=$TAG)" >&2
  exit 1
fi

if "${SSH[@]}" "docker image inspect moto-api:$TAG moto-web:$TAG" >/dev/null 2>&1; then
  echo "== image $TAG มีบนเครื่องแล้ว · ข้าม build/ส่ง"
else
  echo "== build image linux/amd64 (TAG=$TAG)"
  docker buildx build --platform linux/amd64 -f infra/docker/api.Dockerfile -t "moto-api:$TAG" --load .
  docker buildx build --platform linux/amd64 -f infra/docker/web.Dockerfile -t "moto-web:$TAG" --load .
  echo "== ส่ง image ขึ้นเครื่อง"
  docker save "moto-api:$TAG" "moto-web:$TAG" | gzip -1 | "${SSH[@]}" 'gunzip | docker load'
fi

echo "== ส่งไฟล์ตั้งค่า"
"${SSH[@]}" "mkdir -p $APP_DIR/backups && chmod 700 $APP_DIR $APP_DIR/backups"
scp -i "$VPS_KEY" -o IdentitiesOnly=yes -q infra/vps/compose.yml infra/prod/postgres-init.sh infra/vps/backup.sh infra/vps/set-r2.sh "$VPS_HOST:$APP_DIR/"
# site ของเราส่งไปพักไว้ที่ /opt/moto ก่อน · ค่อยวางให้ Caddy ของ Friday ตอนท้าย (เฉพาะเมื่อเปลี่ยน + ผ่าน validate)
sed "s/__APP_HOST__/$APP_HOST/" infra/vps/moto.caddy | "${SSH[@]}" "cat > $APP_DIR/moto.caddy.new"

echo "== เตรียม .env (สุ่มรหัสบนเครื่อง ครั้งแรกเท่านั้น · ไม่แสดงบนจอ)"
"${SSH[@]}" APP_DIR="$APP_DIR" FRIDAY_DIR="$FRIDAY_DIR" APP_HOST="$APP_HOST" TAG="$TAG" 'bash -s' <<'REMOTE'
set -euo pipefail
cd "$APP_DIR"
# container ของ Friday + เวลาเริ่ม · ท้ายสคริปต์ต้องเหมือนเดิม (ไม่มีอะไรถูก restart/สร้างใหม่)
friday_state() { docker ps -aq --filter label=com.docker.compose.project=friday | sort | xargs -r docker inspect -f '{{.Name}} {{.Id}} {{.State.StartedAt}}'; }
FRIDAY_BEFORE="$(friday_state)"
chmod 700 backup.sh set-r2.sh
# postgres (ใน container ไม่ใช่ root) ต้องอ่านได้ตอนสร้างฐานข้อมูลครั้งแรก · ไฟล์นี้ไม่มีรหัส (รหัสมาจาก env)
chmod 644 postgres-init.sh
touch .env && chmod 600 .env
put() { grep -q "^$1=" .env || echo "$1=$2" >> .env; }
rnd() { openssl rand -hex 24; }
put APP_HOST "$APP_HOST"
put POSTGRES_SUPERUSER_PASSWORD "$(rnd)"
put RENTAL_OWNER_PASSWORD "$(rnd)"
put RENTAL_API_DB_PASSWORD "$(rnd)"
put VALKEY_PASSWORD "$(rnd)"
put TOTP_ENC_KEY "$(openssl rand -base64 32)"
sed -i "s/^TAG=.*//" .env && echo "TAG=$TAG" >> .env && sed -i '/^$/d' .env
sed -i '/^ALLOW_LOCAL_STORAGE=/d' .env
if grep -q '^S3_BUCKET=.' .env; then
  echo "ALLOW_LOCAL_STORAGE=false" >> .env
else
  # ช่วงทดลอง: ยังไม่มี R2 → เก็บรูปบนดิสก์ของเครื่อง (สำรองทุกคืนใน backup.sh) · ตั้ง R2 ทีหลังด้วย set-r2.sh
  echo "ALLOW_LOCAL_STORAGE=true" >> .env
  echo "คำเตือน: ยังไม่ได้ตั้ง R2 · เก็บรูปบนดิสก์ของ VPS ชั่วคราว (ssh -t <vps> $APP_DIR/set-r2.sh เมื่อพร้อม)" >&2
fi
# ---- ตรวจการแยก network ก่อนแตะ container ใด ๆ
docker network inspect moto_edge >/dev/null 2>&1 || docker network create moto_edge >/dev/null
if [ "$(docker inspect -f '{{if index .NetworkSettings.Networks "moto_edge"}}yes{{end}}' friday-caddy-1)" != yes ]; then
  echo "หยุด: friday-caddy-1 ไม่อยู่ใน moto_edge · ตรวจ $FRIDAY_DIR/compose.override.yml (ห้ามแก้ Friday เองโดยไม่ถาม Zo)" >&2
  exit 1
fi
# config ที่ compose จะใช้จริง (รวม compose.override.yml) ห้ามอ้าง network ของ Friday · ไม่แสดงบนจอเพราะมีรหัส
# (เก็บใส่ตัวแปรก่อน · grep -q ใน pipe + pipefail จะทำให้เจอแล้วกลับเป็นไม่เจอ)
COMPOSE_CFG="$(docker compose config)"
if grep -q 'friday_default' <<<"$COMPOSE_CFG"; then
  echo "หยุด: compose ของ moto อ้าง friday_default · ต้องใช้ moto_edge เท่านั้น" >&2
  exit 1
fi
docker compose up -d postgres valkey
# -T และ </dev/null: สคริปต์นี้มาทาง stdin ของ ssh · compose run ที่อ่าน stdin จะกินคำสั่งที่เหลือทั้งหมด
docker compose run -T --rm migrate </dev/null
# volume รูป (ใช้ตอนยังไม่มี R2) ให้ผู้ใช้ node ใน container เขียนได้
docker compose run -T --rm --no-deps --user 0 --entrypoint sh api -c 'chown node:node /data/uploads' </dev/null >/dev/null
docker compose up -d --remove-orphans api web
for i in $(seq 1 40); do
  bad=""
  for svc in postgres valkey api web; do
    st="$(docker inspect -f '{{.State.Health.Status}}' "moto-$svc-1" 2>/dev/null || echo missing)"
    [ "$st" = healthy ] || bad="$bad $svc:$st"
  done
  [ -z "$bad" ] && break
  sleep 3
done
docker compose ps
[ -z "${bad:-}" ] || { echo "service ยังไม่ healthy: $bad" >&2; exit 1; }
# ---- ตรวจการแยก network หลัง up
members() { docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$1" | tr ' ' '\n' | sed '/^$/d' | sort; }
leak=""
for c in $(members moto_edge); do
  case "$c" in moto-api-1|moto-web-1|friday-caddy-1) ;; *) leak="$leak moto_edge:$c" ;; esac
done
for c in $(members moto_internal); do
  case "$c" in moto-*) ;; *) leak="$leak moto_internal:$c" ;; esac
done
for c in $(members friday_default); do
  case "$c" in moto-*) leak="$leak friday_default:$c" ;; esac
done
[ -z "$leak" ] || { echo "หยุด: network ไม่แยกกัน:$leak" >&2; exit 1; }

# ---- site ของเราใน Caddy ของ Friday · reload เฉพาะเมื่อไฟล์เปลี่ยน
# caddy reload ไม่ตัดการเชื่อมต่อของ Friday · config ใช้ไม่ได้ = Caddy ใช้ config เดิมต่อ
# แต่ไฟล์เสียที่ค้างไว้จะทำให้ Caddy ของ Friday start ไม่ขึ้นครั้งหน้า → validate ไม่ผ่านต้องคืนไฟล์เดิม
SITE="$FRIDAY_DIR/sites/moto.caddy"
if cmp -s moto.caddy.new "$SITE"; then
  echo "site ใน Caddy ไม่เปลี่ยน · ไม่ reload"
  rm -f moto.caddy.new
else
  mkdir -p "$FRIDAY_DIR/sites"
  rm -f moto.caddy.prev
  [ -f "$SITE" ] && cp -p "$SITE" moto.caddy.prev
  cp moto.caddy.new "$SITE" && rm -f moto.caddy.new
  if ! docker exec friday-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    if [ -f moto.caddy.prev ]; then cp -p moto.caddy.prev "$SITE"; else rm -f "$SITE"; fi
    echo "หยุด: Caddyfile ไม่ผ่าน validate · คืนไฟล์ site เดิมแล้ว ไม่ได้ reload" >&2
    exit 1
  fi
  docker exec friday-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
fi

# ---- Friday ต้องไม่ถูก restart/สร้างใหม่
if [ "$FRIDAY_BEFORE" != "$(friday_state)" ]; then
  echo "เตือน: container ของ Friday เปลี่ยนระหว่าง deploy · ตรวจ Friday ทันที" >&2
  exit 1
fi
echo "Friday: container เดิมทั้งหมด ไม่ถูก restart"
# สำรองฐานข้อมูลทุกวัน 03:30
# (ยังไม่มี crontab = crontab -l คืน 1 · ห้ามให้ set -e หยุดสคริปต์)
{ { crontab -l 2>/dev/null || true; } | grep -v "$APP_DIR/backup.sh" || true; echo "30 3 * * * $APP_DIR/backup.sh >> $APP_DIR/backups/backup.log 2>&1"; } | crontab -
REMOTE

echo "== ตรวจจากภายนอก"
curl -fsS -o /dev/null -w "web %{http_code}\n" "https://$APP_HOST/login"
curl -fsS -o /dev/null -w "api %{http_code}\n" "https://$APP_HOST/api/v1/public/shops/__none__" || true
if [ -n "${FRIDAY_URL:-}" ]; then
  curl -sS -o /dev/null -w "friday %{http_code}\n" "$FRIDAY_URL"
fi
echo "เสร็จ · https://$APP_HOST"
