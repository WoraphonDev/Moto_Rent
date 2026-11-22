# ส่งต่อการ deploy (สำหรับผู้ดูแลเครื่องเท่านั้น · งานนี้ไม่ได้รันอะไรบน VPS)

> **ยังไม่ได้รับอนุญาตให้ rollout จริง และยังไม่ได้รับอนุญาตให้เขียน/reload Caddy ที่ใช้ร่วมกับ Friday**
> เอกสารนี้อธิบาย source เท่านั้น · ทุกขั้นที่แตะเครื่องจริง (รวม deploy, migrate, rollback, กู้ข้อมูล, `/opt/friday/sites/*`, `caddy reload`) ต้องขออนุมัติจาก Zo แยกทุกครั้ง หลังทบทวนผลต่อ Caddy/เครื่องที่ใช้ร่วมกัน
> ห้ามกระทบ Friday Manage: ไม่ใช่แค่ข้อมูลไม่หาย แต่ต้องไม่กระทบการใช้งาน (availability) ด้วย · บันทึกการแยกระบบใน `.claude/rules/vps-system-isolation.md` เป็นผลตรวจในอดีต ไม่ใช่การยืนยันสถานะปัจจุบัน

ขอบเขต: Motocycle (`/opt/moto`, project `moto`) เท่านั้น · **ห้าม**แตะ container/volume/ฐานข้อมูล/ไฟล์/secret ของ Friday · ห้าม `docker system prune`, `down -v`, restore ทับ Friday, migration ที่ลบข้อมูล
ตรวจตาม `.claude/rules/vps-system-isolation.md` ของ checkout หลัก

## สิ่งที่เปลี่ยนใน source

| ไฟล์ | เปลี่ยน | ผลบนเครื่อง |
|---|---|---|
| `infra/vps/compose.yml` | network `edge` = external **`moto_edge`** (เดิม `friday_default`) + คอมเมนต์กติกา | ตรงกับ `/opt/moto/compose.override.yml` ที่ใช้อยู่ → พฤติกรรมไม่เปลี่ยน แต่ไม่พึ่ง override อีก |
| `infra/vps/isolation-validate.mjs` (ใหม่) | validator แบบเข้ม (project/service/network/alias/volume/mount/namespace) | รันบน Mac |
| `infra/vps/remote-render.sh` (ใหม่) | ฟังก์ชัน render effective config (`-p moto` · compose.yml + override · `--no-interpolate` · ตัด `COMPOSE_*` จาก env) ใช้ร่วมกัน deploy/เทสต์ | ส่งไปรันบนเครื่องทาง ssh stdin (อ่านอย่างเดียว) |
| `infra/vps/check-isolation.sh` | ตรวจในเครื่องด้วย render+validator ชุดเดียวกัน · `OVERRIDE=<สำเนา override>` ตรวจรวม override ได้ | รันบน Mac |
| `infra/vps/deploy.sh` | **ลำดับใหม่:** (1) ตรวจในเครื่อง → (2) render effective config บนเครื่องจริงแบบอ่านอย่างเดียวแล้วตรวจบน Mac — ไม่ผ่าน = หยุดก่อนเขียนอะไรบนเครื่อง → ส่ง image/ไฟล์ → (3) ส่ง **JSON ที่ตรวจผ่านตามไบต์เดิม** ไปตรึงที่ `/opt/moto/.deploy/compose.<TAG>.<เวลา>.json` (0400 · ไม่แทนค่า env จึงไม่มี secret) · ต้องมี `moto_edge` + `friday-caddy-1` ต่ออยู่ · ทุกคำสั่ง compose (migrate/up/run/ps) ผ่าน `moto_dc` = `-p moto --project-directory /opt/moto -f <ไฟล์ตรึง>` และตรวจ sha256 ก่อนทุกครั้ง · **ไม่อ่าน compose.yml/override ซ้ำหลังตรวจ** · `.env` ให้ได้แค่ค่า scalar → (4) ตรวจ network จริง (ดูข้างล่าง) → ค่อยวาง `/opt/friday/sites/moto.caddy` + reload Caddy | ไม่สร้าง/ต่อ network ให้เอง · เพิ่มไฟล์ใหม่บนเครื่อง `.deploy/*`, `moto.caddy.new`, `moto.caddy.prev` (ใน `/opt/moto`) |
| `infra/vps/test/deploy-safety.test.mjs` (ใหม่) | รันสคริปต์ฝั่งเครื่องตัวจริงจาก `deploy.sh` กับ docker ปลอมใน scratch (ไม่มี Docker/SSH จริง) | – |
| `scripts/audit/*` (ใหม่) | harness ตรวจในเครื่อง · ปฏิเสธ URL ที่ไม่ใช่ loopback :3391/:4191 และ URL ที่มี query/fragment · ก่อนคำขอแรกพิสูจน์ว่า API ปลายทางต่อ DB/Valkey ของ moto-audit (`target.mjs`) | **ห้ามใช้กับเครื่องจริง** (ออกแบบให้ใช้ไม่ได้) |
| `apps/web/src/app/(app)/fleet/*` | BUG-01: ลิงก์ “แก้ไข / รูป / QR” ใน popup เปิด editor ได้ (sync query ทุกครั้งที่เปลี่ยน) | image ของ web เปลี่ยน |
| `infra/vps/README.md` | แก้ข้อความ network + ที่เก็บรูป/สำรอง | – |
| `apps/api/test/owner-totp-override.e2e.test.ts` (ใหม่) | เทสต์อย่างเดียว | – |

**release นี้รวม owner-control (`7994d82`) จึงมี migration `0014_owner_control` · `0015_owner_control_security` · `0016_cancel_line` · `0017_cancel_line_guard`** และ image ของ API/web เปลี่ยนจริง (ดู `docs/release-baseline.md`) · ไม่มี env ใหม่ที่ต้องตั้ง

### ขั้น (4) ของ `deploy.sh` (หลัง up · ก่อนแตะ Caddy)
- network ของ container เราต้องตรงพอดี: api = `moto_edge moto_internal` · web = `moto_edge` · postgres/valkey = `moto_internal`
- สมาชิกของ network ตรงรายชื่อตายตัว: `moto_edge` = `friday-caddy-1`, `moto-api-1`, `moto-web-1` · `moto_internal` = `moto-api-1`, `moto-postgres-1`, `moto-valkey-1` · `friday_default` ต้องไม่มี `moto-*`
- inspect network ใดไม่สำเร็จ = **หยุด** (ไม่ถือผลว่างว่าผ่าน)
- site ของ Caddy: เปลี่ยนเท่านั้นจึงวาง · `caddy validate` หรือ `caddy reload` ไม่ผ่าน = คืนไฟล์เดิม (เดิมไม่มี = ลบไฟล์ใหม่) แล้วหยุด · คืนไม่สำเร็จ = ข้อความ “คืนไฟล์ site เดิมไม่สำเร็จ” แล้วหยุด → **ห้ามแก้เองต่อ แจ้ง Zo/ผู้ดูแล Friday ทันที**
- ท้ายสุดตรวจว่า container ของ Friday ไม่ถูก restart/สร้างใหม่

## ข้อควรรู้: `deploy.sh` แตะไฟล์ของ Friday 1 จุด
`deploy.sh` เขียน `/opt/friday/sites/moto.caddy` (site ของเราที่ Caddy ของ Friday import) และรัน `docker exec friday-caddy-1 caddy validate/reload` — นี่คือ “shared proxy write/reload” · **ตอนนี้ยังไม่ได้รับอนุญาต** · ต้องขอ Zo และประสานกับ Friday ก่อนทุกครั้ง

## ขั้นตอน (ผู้ดูแลเครื่อง · ทำได้เมื่อได้รับอนุญาตแยกแล้วเท่านั้น)

ก่อนเริ่ม (อ่านอย่างเดียว):
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  cat /opt/moto/compose.override.yml
  cat /opt/friday/compose.override.yml
  docker network inspect moto_edge -f "{{range .Containers}}{{.Name}} {{end}}"
  docker network inspect moto_internal -f "{{range .Containers}}{{.Name}} {{end}}"
  docker network inspect friday_default -f "{{range .Containers}}{{.Name}} {{end}}"
  docker ps --format "{{.Names}} {{.Status}}"
  ls -l /opt/moto/.deploy/'
```
คาดว่า: `moto_edge` มีแค่ `friday-caddy-1`, `moto-web-1`, `moto-api-1` · `moto_internal` มีแค่ `moto-api-1`, `moto-postgres-1`, `moto-valkey-1` · `friday_default` **ไม่มี** `moto-*` · ไม่ตรง = หยุดแล้วแจ้งกลับ

สำรอง (เฉพาะของ Motocycle · **ต้องมีก่อน migrate** เพราะ release นี้มี migration):
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '/opt/moto/backup.sh && ls -lt /opt/moto/backups | head -3
  cp /opt/moto/compose.yml /opt/moto/compose.yml.bak-$(date +%Y%m%d-%H%M)
  cp /opt/friday/sites/moto.caddy /opt/moto/backups/moto.caddy.bak-$(date +%Y%m%d-%H%M)
  grep "^TAG=" /opt/moto/.env'   # จด TAG เดิม (ไม่แสดงค่าอื่นใน .env)
```
จดชื่อไฟล์ `rental-*.sql.gz` ที่ได้ (ฐานข้อมูลก่อน migrate) + ชื่อไฟล์ตรึงล่าสุดใน `/opt/moto/.deploy/` + sha256 ของไฟล์นั้น · ไฟล์สำรองมีข้อมูลลูกค้า/พาสปอร์ต ห้ามคัดลอกออกไปที่สาธารณะ

ตรวจก่อน deploy (บน Mac · อ่านอย่างเดียวบนเครื่อง · ไม่มี secret ออกจอเพราะ `--no-interpolate`):
```sh
node --test infra/vps/test/*.test.mjs
scp -i ~/.ssh/friday_vps root@45.141.26.85:/opt/moto/compose.override.yml "$S/host-override.yml"   # ไฟล์นี้ไม่ควรมี secret · ตรวจด้วยตาก่อน
OVERRIDE="$S/host-override.yml" infra/vps/check-isolation.sh
```
ถ้า override ของเครื่องมีอะไรนอกจาก `networks.edge` (moto_edge) และ `services.api.environment` → validator จะไม่ผ่าน = **หยุด** แล้วแจ้งกลับ (อย่าแก้ validator ให้ผ่าน)

deploy (บน Mac จาก worktree ที่ commit แล้ว · ขั้น 2 ของ deploy.sh ตรวจ effective config บนเครื่องซ้ำเองก่อนเขียน):
```sh
infra/vps/deploy.sh
```
- ไม่ใช้ `-f` เอง · `scp` เขียนทับเฉพาะ `compose.yml`/`postgres-init.sh`/`backup.sh`/`set-r2.sh` — **override ทั้งสองไฟล์ยังอยู่** และถูกรวมใน config ที่ตรวจ/ตรึง
- `backup.sh`/`set-r2.sh` ยังใช้ `docker compose` แบบปกติใน `/opt/moto` (ไม่เปลี่ยนโครงสร้าง container) — ไม่ใช่ทางสำหรับ up/rollback
- ถ้าหยุดที่ขั้น 2: ยังไม่มีอะไรถูกเขียนบนเครื่อง · ถ้าหยุดที่ขั้น 3 ก่อน “ตรึง config”: มีแค่ image/ไฟล์ใน `/opt/moto` ยังไม่ได้ migrate/สร้าง container · ถ้าหยุดที่ขั้น 4 ก่อน Caddy: migrate/up ไปแล้ว แต่ยังไม่ได้แตะ Caddy

ตรวจหลัง deploy:
```sh
ssh -i ~/.ssh/friday_vps root@45.141.26.85 '
  docker network inspect friday_default -f "{{range .Containers}}{{.Name}} {{end}}" | grep -c moto- || true   # ต้องได้ 0
  docker ps --format "{{.Names}} {{.Status}}" | grep friday'                                                  # Friday ต้องเหมือนก่อนเริ่ม
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w "%{http_code} " https://rent.45-141-26-85.sslip.io/login; done; echo
# login ของ Friday 6 ครั้ง (ใช้ URL เดิมที่ตรวจไว้ในกติกา) ต้องได้ 200 ทุกครั้ง
```

## การกู้คืน (Recovery) — ตัดสินใจก่อน ไม่มีสูตรสั่งรันในเอกสารนี้
ขั้นตอน rollback เดิม (เปลี่ยน TAG แล้ว `docker compose up`) **ยกเลิก** เพราะ:
1. **ย้อน image ไม่ย้อน migration:** `0015` backfill สถานะปล่อยรถ/มัดจำของสัญญาเดิมและเปลี่ยน guard · `0016`–`0017` เปลี่ยน constraint/guard ของการยกเลิก · migration รันแล้วไม่ย้อนเองเมื่อคืน TAG · **ยังไม่ได้พิสูจน์ว่า image เก่าทำงานกับ schema หลัง `0017` ได้** (ไม่เคยซ้อมในที่แยก)
2. **`docker compose up` แบบปกติอ่าน `compose.yml`/override ที่แก้ได้ใหม่** โดยไม่ผ่าน validator และไม่ตรวจ hash = ข้ามการแยกจาก Friday

กติกาสำหรับการเปลี่ยนแปลงบนเครื่องเพื่อกู้คืนทุกครั้ง:
- **ต้องได้รับอนุญาตจาก Zo แยก** (การอนุญาต deploy ไม่รวมการกู้คืน) · ถ้ากระทบ Caddy ร่วมต้องประสาน Friday ด้วย
- คำสั่ง compose ที่เปลี่ยน container ต้องใช้ **ไฟล์ตรึงที่อนุมัติแล้ว** ใน `/opt/moto/.deploy/` เท่านั้น: ไฟล์นั้นต้องเคยผ่าน `isolation-validate.mjs` และ sha256 ต้องตรงกับที่จดไว้ **ก่อน**คำสั่งแรก (แบบเดียวกับ `moto_frozen_ok`/`moto_dc` ใน `remote-render.sh`) · ไม่ตรง = หยุด · ห้าม `docker compose up` จาก `compose.yml`/override ตรง ๆ
- ถ้าต้องย้อน image: ต้องมีหลักฐานก่อนว่า image นั้นเข้ากับ schema ปัจจุบัน (ซ้อมในที่แยกจากเครื่องจริง เช่น harness `moto-audit`) · ไม่มีหลักฐาน = ไม่ย้อน image
- ถ้าต้องย้อนฐานข้อมูล: กู้จาก `rental-*.sql.gz` ที่สำรอง**ก่อน migrate** ของ Motocycle เท่านั้น (`moto_pgdata`) · ต้องอนุมัติแยกอีกครั้ง · ซ้อมกู้ในที่แยกก่อน · ข้อมูลที่เกิดหลังสำรองจะหาย · **ห้ามแตะ `friday_pgdata` / `friday_valkeydata` / `friday_uploads`** และห้าม `down -v`
- site ของ Caddy: `deploy.sh` คืนไฟล์เดิมให้เองเมื่อ validate/reload ไม่ผ่าน · ถ้าต้องคืนจาก `/opt/moto/backups/moto.caddy.bak-*` ด้วยมือ = shared proxy write ต้องอนุมัติ + ประสาน Friday ก่อน · ต้อง `caddy validate` ก่อน reload
- ทางที่ปลอดภัยที่สุดตอนมีปัญหาหลัง migrate คือ **แก้ไปข้างหน้า** (fix-forward ด้วย release ใหม่ผ่าน `deploy.sh`) มากกว่าย้อน

## หลัง deploy (ฝั่งร้าน ไม่ใช่งานเครื่อง)
- เปิดหน้าจองของ `zo-test`: เจ้าของเข้าระบบ → ตั้งค่า → ร้าน → เปิด “หน้าจองออนไลน์” แล้ว `/api/v1/public/shops/zo-test` จะได้ 200
- `OWNER_TOTP_REQUIRED=false` ยังเป็นค่าชั่วคราวที่ Zo อนุมัติ (ตั้งไว้บนเครื่องผ่าน `/opt/moto/compose.override.yml` และ/หรือ `.env` — ต้องตรวจของจริงก่อน · ไม่อยู่ใน source) · ผล: รหัสผ่านอย่างเดียวพอสำหรับเจ้าของที่ยังไม่เปิด 2 ชั้นบนเครื่องใหม่ (บันทึกเป็นรายการเสี่ยงใน audit) · เมื่อเจ้าของเปิด 2 ชั้นแล้ว การเอาค่านี้ออกเป็นการเปลี่ยนบนเครื่อง ต้องขออนุมัติ และ apply ผ่าน `deploy.sh` (render → validate → ตรึง → `moto_dc`) ไม่ใช่ `docker compose up` ตรง ๆ
