# ส่งต่อการ deploy (สำหรับผู้ดูแลเครื่องเท่านั้น · งานนี้ไม่ได้รันอะไรบน VPS)

ขอบเขต: Motocycle (`/opt/moto`, project `moto`) เท่านั้น · **ห้าม**แตะ container/volume/ฐานข้อมูล/ไฟล์/secret ของ Friday · ห้าม `docker system prune`, `down -v`, restore, migration ที่ลบข้อมูล
ตรวจตาม `.claude/rules/vps-system-isolation.md` ของ checkout หลัก

## สิ่งที่เปลี่ยนใน source

| ไฟล์ | เปลี่ยน | ผลบนเครื่อง |
|---|---|---|
| `infra/vps/compose.yml` | network `edge` = external **`moto_edge`** (เดิม `friday_default`) + คอมเมนต์กติกา | ตรงกับ `/opt/moto/compose.override.yml` ที่ใช้อยู่ → พฤติกรรมไม่เปลี่ยน แต่ไม่พึ่ง override อีก |
| `infra/vps/isolation-validate.mjs` (ใหม่) | validator แบบเข้ม (project/service/network/alias/volume/mount/namespace) | รันบน Mac |
| `infra/vps/remote-render.sh` (ใหม่) | ฟังก์ชัน render effective config (`-p moto` · compose.yml + override · `--no-interpolate` · ตัด `COMPOSE_*` จาก env) ใช้ร่วมกัน deploy/เทสต์ | ส่งไปรันบนเครื่องทาง ssh stdin (อ่านอย่างเดียว) |
| `infra/vps/check-isolation.sh` | ตรวจในเครื่องด้วย render+validator ชุดเดียวกัน · `OVERRIDE=<สำเนา override>` ตรวจรวม override ได้ | รันบน Mac |
| `infra/vps/deploy.sh` | **ลำดับใหม่:** (1) ตรวจในเครื่อง → (2) render effective config บนเครื่องจริงแบบอ่านอย่างเดียวแล้วตรวจบน Mac — ไม่ผ่าน = หยุดก่อนเขียนอะไรบนเครื่อง → ส่ง image/ไฟล์ → (3) ส่ง **JSON ที่ตรวจผ่านตามไบต์เดิม** ไปตรึงที่ `/opt/moto/.deploy/compose.<TAG>.<เวลา>.json` (0400 · ไม่แทนค่า env จึงไม่มี secret) · ต้องมี `moto_edge` + `friday-caddy-1` ต่ออยู่ · ทุกคำสั่ง compose (migrate/up/run/ps) ผ่าน `moto_dc` = `-p moto --project-directory /opt/moto -f <ไฟล์ตรึง>` และตรวจ sha256 ก่อนทุกครั้ง · **ไม่อ่าน compose.yml/override ซ้ำหลังตรวจ** (แก้ไฟล์เหล่านั้นระหว่าง deploy ไม่มีผล) · `.env` ให้ได้แค่ค่า scalar (validator ห้าม `${…}` ในช่องโครงสร้าง) → network จริงของทุก container ต้องตรงพอดี → (4) ค่อยเขียน `/opt/friday/sites/moto.caddy` + reload Caddy | ไม่สร้าง/ต่อ network ให้เอง · เพิ่มไฟล์ใหม่บนเครื่องแค่ `.deploy/*` |
| `scripts/audit/*` (ใหม่) | harness ตรวจในเครื่อง · ปฏิเสธ URL ที่ไม่ใช่ loopback :3391/:4191 · ก่อนคำขอแรกพิสูจน์ว่า API ปลายทางต่อ DB/Valkey ของ moto-audit (`target.mjs`) | **ห้ามใช้กับเครื่องจริง** (ออกแบบให้ใช้ไม่ได้) |
| `apps/web/src/app/(app)/fleet/*` | BUG-01: ลิงก์ “แก้ไข / รูป / QR” ใน popup เปิด editor ได้ (sync query ทุกครั้งที่เปลี่ยน) | image ของ web เปลี่ยน |
| `infra/vps/README.md` | แก้ข้อความ network | – |
| `apps/api/test/owner-totp-override.e2e.test.ts` (ใหม่) | เทสต์อย่างเดียว | image ของ API **ไม่เปลี่ยน** (TAG คิดจาก `apps/` จึงเปลี่ยน → deploy.sh จะ build ใหม่ แต่โค้ดที่รันเหมือนเดิม) |

ไม่มี migration ใหม่ · ไม่มีการเปลี่ยน env ที่ต้องตั้ง

## ข้อควรรู้: `deploy.sh` แตะไฟล์ของ Friday 1 จุด
`deploy.sh` เขียนทับ `/opt/friday/sites/moto.caddy` (site ของเราที่ Caddy ของ Friday import) และรัน `docker exec friday-caddy-1 caddy reload` — นี่คือ “shared proxy reload” ต้องทำภายใต้การประสานงานของ Friday · ไฟล์ `moto.caddy` ใน branch นี้**ไม่ได้เปลี่ยน**

## ขั้นตอน (ผู้ดูแลเครื่อง)

ก่อนเริ่ม (อ่านอย่างเดียว):
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  cat /opt/moto/compose.override.yml
  cat /opt/friday/compose.override.yml
  docker network inspect moto_edge -f "{{range .Containers}}{{.Name}} {{end}}"
  docker network inspect friday_default -f "{{range .Containers}}{{.Name}} {{end}}"
  docker ps --format "{{.Names}} {{.Status}}"'
```
คาดว่า: `moto_edge` มี `friday-caddy-1`, `moto-web-1`, `moto-api-1` · `friday_default` **ไม่มี** `moto-*`

สำรอง (เฉพาะของ Motocycle):
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '/opt/moto/backup.sh && ls -lt /opt/moto/backups | head -3
  cp /opt/moto/compose.yml /opt/moto/compose.yml.bak-$(date +%Y%m%d-%H%M)
  cp /opt/friday/sites/moto.caddy /opt/moto/backups/moto.caddy.bak-$(date +%Y%m%d-%H%M)
  grep "^TAG=" /opt/moto/.env'   # จด TAG เดิมไว้ใช้ rollback (ไม่แสดงค่าอื่นใน .env)
```

ตรวจก่อน deploy (บน Mac · อ่านอย่างเดียวบนเครื่อง · ไม่มี secret ออกจอเพราะ `--no-interpolate`):
```sh
node --test infra/vps/test/*.test.mjs               # 29/29
scp -i ~/.ssh/friday_vps root@45.141.26.85:/opt/moto/compose.override.yml "$S/host-override.yml"   # ไฟล์นี้ไม่ควรมี secret · ตรวจด้วยตาก่อน
OVERRIDE="$S/host-override.yml" infra/vps/check-isolation.sh
```
ถ้า override ของเครื่องมีอะไรนอกจาก `networks.edge` (moto_edge) และ `services.api.environment` → validator จะไม่ผ่าน = **หยุด** แล้วแจ้งกลับ (อย่าแก้ validator ให้ผ่าน)

deploy (บน Mac จาก worktree ที่ commit แล้ว · ขั้น 2 ของ deploy.sh ตรวจ effective config บนเครื่องซ้ำเองก่อนเขียน):
```sh
infra/vps/deploy.sh
```
- ไม่ใช้ `-f` เอง · `scp` เขียนทับเฉพาะ `compose.yml`/`postgres-init.sh`/`backup.sh`/`set-r2.sh` — **override ทั้งสองไฟล์ยังอยู่** และถูกรวมใน config ที่ตรวจ/ตรึง
- `backup.sh`/`set-r2.sh` ยังใช้ `docker compose` แบบปกติใน `/opt/moto` (compose.yml + override = ชุดเดียวกับที่ตรวจ)
- ถ้าหยุดที่ขั้น 2: ยังไม่มีอะไรถูกเขียนบนเครื่อง · ถ้าหยุดที่ขั้น 3 ก่อน “ตรึง config”: มีแค่ image/ไฟล์ใน `/opt/moto` ถูกวาง ยังไม่ได้ migrate/สร้าง container · ถ้าหยุดที่การตรวจ network หลัง up: ยังไม่ได้แตะ Caddy

ตรวจหลัง deploy:
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  docker network inspect friday_default -f "{{range .Containers}}{{.Name}} {{end}}" | grep -c moto- || true   # ต้องได้ 0
  docker ps --format "{{.Names}} {{.Status}}" | grep friday'                                                  # Friday ต้องเหมือนก่อนเริ่ม
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w "%{http_code} " https://rent.45-141-26-85.sslip.io/login; done; echo
# login ของ Friday 6 ครั้ง (ใช้ URL เดิมที่ตรวจไว้ในกติกา) ต้องได้ 200 ทุกครั้ง
```

## Rollback (Motocycle เท่านั้น)
**อย่าคืน `compose.yml` เดิม** (ตัวเดิมชี้ `friday_default` ปลอดภัยได้เพราะ override อย่างเดียว) · โครงสร้างใหม่ให้ผลเหมือนเดิมเมื่อรวม override จึงย้อนแค่ image (TAG):
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  set -e; cd /opt/moto
  sed -i "s/^TAG=.*/TAG=<TAG เดิม>/" .env
  docker compose -p moto config --no-interpolate --format json > /dev/null   # ต้องไม่ error
  docker compose -p moto up -d api web
  for c in moto-api-1 moto-web-1; do docker inspect -f "{{range \$k,\$v := .NetworkSettings.Networks}}{{\$k}} {{end}}" $c; done'   # ต้องไม่มี friday_default
```
ถ้าต้องคืน site ของ Caddy ด้วย (ไฟล์นี้รอบนี้ไม่เปลี่ยน ปกติไม่ต้อง) — ประสานกับ Friday ก่อน:
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 'cp /opt/moto/backups/moto.caddy.bak-<เวลา> /opt/friday/sites/moto.caddy && docker exec friday-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
```
ไม่มี migration ในรอบนี้ จึงไม่ต้องกู้ฐานข้อมูล · ห้าม `down -v` · ไฟล์ใน `/opt/moto/.deploy/compose.*.json` = config ที่ตรวจแล้วแต่ละรอบ (ไม่แทนค่า env · ไม่มี secret) · rollback แบบเข้มใช้ไฟล์ของรอบก่อนได้: `docker compose -p moto --project-directory /opt/moto -f /opt/moto/.deploy/<ไฟล์รอบก่อน>.json up -d api web` (TAG ใน `.env` ต้องคืนก่อน)

## หลัง deploy (ฝั่งร้าน ไม่ใช่งานเครื่อง)
- เปิดหน้าจองของ `zo-test`: เจ้าของเข้าระบบ → ตั้งค่า → ร้าน → เปิด “หน้าจองออนไลน์” แล้ว `/api/v1/public/shops/zo-test` จะได้ 200
- `OWNER_TOTP_REQUIRED=false` ยังเป็นค่าชั่วคราวที่ Zo อนุมัติ · ผล: รหัสผ่านอย่างเดียวพอสำหรับเจ้าของที่ยังไม่เปิด 2 ชั้นบนเครื่องใหม่ (บันทึกเป็นรายการเสี่ยงใน audit) · เมื่อเจ้าของเปิด 2 ชั้นแล้วควรลบบรรทัดนี้ออกจาก `/opt/moto/.env` แล้ว `docker compose up -d api`
