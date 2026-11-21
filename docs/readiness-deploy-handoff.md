# ส่งต่อการ deploy (สำหรับผู้ดูแลเครื่องเท่านั้น · งานนี้ไม่ได้รันอะไรบน VPS)

ขอบเขต: Motocycle (`/opt/moto`, project `moto`) เท่านั้น · **ห้าม**แตะ container/volume/ฐานข้อมูล/ไฟล์/secret ของ Friday · ห้าม `docker system prune`, `down -v`, restore, migration ที่ลบข้อมูล
ตรวจตาม `.claude/rules/vps-system-isolation.md` ของ checkout หลัก

## สิ่งที่เปลี่ยนใน source

| ไฟล์ | เปลี่ยน | ผลบนเครื่อง |
|---|---|---|
| `infra/vps/compose.yml` | network `edge` = external **`moto_edge`** (เดิม `friday_default`) + คอมเมนต์กติกา | ตรงกับ `/opt/moto/compose.override.yml` ที่ใช้อยู่ → พฤติกรรมไม่เปลี่ยน แต่ไม่พึ่ง override อีก |
| `infra/vps/check-isolation.sh` (ใหม่) | ตรวจในเครื่องว่า compose ไม่พา service เข้า `friday_default` | รันบน Mac ก่อน deploy |
| `infra/vps/deploy.sh` | เรียก check-isolation · หยุดถ้าไม่มี `moto_edge` หรือ `friday-caddy-1` ไม่ได้ต่อ `moto_edge` · หลัง `up` หยุดก่อน reload Caddy ถ้า container ของเราอยู่ใน `friday_default` · เลิกเช็ก `friday_default` | ไม่สร้าง/ต่อ network ให้เอง |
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

deploy (บน Mac จาก worktree ที่ commit แล้ว):
```sh
infra/vps/check-isolation.sh
infra/vps/deploy.sh
```
- ไม่ใช้ `-f` เอง (ให้ compose โหลด `compose.override.yml` อัตโนมัติ) · `scp` เขียนทับเฉพาะ `compose.yml`/`postgres-init.sh`/`backup.sh`/`set-r2.sh` — **override ทั้งสองไฟล์ยังอยู่**

ตรวจหลัง deploy:
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  docker network inspect friday_default -f "{{range .Containers}}{{.Name}} {{end}}" | grep -c moto- || true   # ต้องได้ 0
  docker ps --format "{{.Names}} {{.Status}}" | grep friday'                                                  # Friday ต้องเหมือนก่อนเริ่ม
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w "%{http_code} " https://rent.45-141-26-85.sslip.io/login; done; echo
# login ของ Friday 6 ครั้ง (ใช้ URL เดิมที่ตรวจไว้ในกติกา) ต้องได้ 200 ทุกครั้ง
```

## Rollback (Motocycle เท่านั้น)
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  cd /opt/moto
  cp compose.yml.bak-<เวลา> compose.yml
  sed -i "s/^TAG=.*/TAG=<TAG เดิม>/" .env
  docker compose up -d --remove-orphans api web
  cp backups/moto.caddy.bak-<เวลา> /opt/friday/sites/moto.caddy
  docker exec friday-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
```
ไม่มี migration ในรอบนี้ จึงไม่ต้องกู้ฐานข้อมูล · ห้าม `down -v`

## หลัง deploy (ฝั่งร้าน ไม่ใช่งานเครื่อง)
- เปิดหน้าจองของ `zo-test`: เจ้าของเข้าระบบ → ตั้งค่า → ร้าน → เปิด “หน้าจองออนไลน์” แล้ว `/api/v1/public/shops/zo-test` จะได้ 200
- `OWNER_TOTP_REQUIRED=false` ยังเป็นค่าชั่วคราวที่ Zo อนุมัติ · ผล: รหัสผ่านอย่างเดียวพอสำหรับเจ้าของที่ยังไม่เปิด 2 ชั้นบนเครื่องใหม่ (บันทึกเป็นรายการเสี่ยงใน audit) · เมื่อเจ้าของเปิด 2 ชั้นแล้วควรลบบรรทัดนี้ออกจาก `/opt/moto/.env` แล้ว `docker compose up -d api`
