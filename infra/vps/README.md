# VPS ช่วงทดลอง (เครื่องเดียวกับ Friday)

- ระบบอยู่ที่ `/opt/moto` (docker compose project `moto`) · ไม่ยุ่งกับ container ของ Friday
- HTTPS ผ่าน Caddy ของ Friday: site ของเราอยู่ที่ `/opt/friday/sites/moto.caddy` (Friday import ไว้ · PR Friday_Manage#276)
- network แยกจาก Friday (**ห้าม**เอา container ของเราเข้า `friday_default`)
  - `moto_edge` (ของเราเอง · external): web/api ของเรา (`moto-web` / `moto-api`) + `friday-caddy-1` เท่านั้น
  - `moto_internal`: api + Postgres/Valkey ของเรา (alias `moto-postgres` / `moto-valkey`)
  - `friday-caddy-1` เป็นตัวเดียวที่อยู่ทั้งสอง network · เข้า `moto_edge` ผ่าน `/opt/friday/compose.override.yml` · ห้ามแก้/ลบ
  - `/opt/moto/compose.override.yml` เก็บค่าชั่วคราวช่วงทดสอบ (`OWNER_TOTP_REQUIRED=false`) · `docker compose` โหลดให้เอง ห้ามลบ · ถ้าใช้ `-f` เองต้องใส่ไฟล์นี้ด้วย
  - ผู้ดูแลเครื่องสร้าง `moto_edge` และต่อ Caddy ไว้เอง · `deploy.sh` ไม่สร้าง/ต่อให้ (ไม่มี = หยุด)
- `deploy.sh` (รายละเอียด: `docs/readiness-deploy-handoff.md`)
  - ตรวจในเครื่องด้วย `infra/vps/check-isolation.sh` · แล้ว render effective config บนเครื่องจริง (compose.yml ใหม่ + override) แบบอ่านอย่างเดียว ตรวจด้วย `isolation-validate.mjs` **ก่อนเขียนอะไรบนเครื่อง**
  - ตรึง config ที่ตรวจผ่านไว้ที่ `/opt/moto/.deploy/compose.<TAG>.<เวลา>.json` (ไม่มี secret) · ทุกคำสั่ง compose ใช้ไฟล์นี้และตรวจ hash ก่อน
  - หลัง up ตรวจ network จริง (ของเราตรงพอดี · สมาชิก `moto_edge`/`moto_internal` ตรงรายชื่อตายตัว · ไม่มี `moto-*` ใน `friday_default` · inspect ไม่สำเร็จ = หยุด) · reload Caddy เฉพาะเมื่อไฟล์ site เปลี่ยนและผ่าน validate (validate หรือ reload ไม่ผ่าน = คืนไฟล์เดิม · คืนไม่ได้ = แจ้งชัดแล้วหยุด) · ท้ายสุดตรวจว่า container ของ Friday ไม่ถูก restart
  - **ตอนนี้ยังไม่ได้รับอนุญาตให้ rollout จริง หรือเขียน/reload Caddy ที่ใช้ร่วมกับ Friday** · ต้องขอ Zo แยกทุกครั้ง
  - rollback/กู้คืน: ห้ามย้อนแค่ TAG แล้ว `docker compose up` (release นี้มี migration `0014`–`0017` · ข้ามการตรวจ config) · ดูหัวข้อ “การกู้คืน” ใน `docs/readiness-deploy-handoff.md`
- ห้าม `down -v`, prune หรือแตะ volume/ข้อมูลของ Friday (`friday_pgdata`, `friday_valkeydata`, `friday_uploads`) · volume ของเรา: `moto_pgdata`, `moto_valkeydata`, `moto_uploads`
- จำกัดหน่วยความจำทุก service (เครื่อง 2 GB ใช้ร่วมกับ Friday)

## ที่เก็บรูป: ดิสก์ของเครื่อง (ช่วงทดลอง) หรือ R2
- **ยังไม่ตั้ง R2:** deploy ได้เลย · `deploy.sh` ตั้ง `ALLOW_LOCAL_STORAGE=true` ให้ · รูป (รวมรูปปล่อยรถ/รูปพาสปอร์ต) อยู่ใน volume `moto_uploads`
  ข้อจำกัด: API ได้ตัวเดียว · เครื่องเสีย = ต้องกู้จาก backup
- **ตั้ง R2 แล้ว** (`S3_BUCKET` ใน `.env`): `deploy.sh` ตั้ง `ALLOW_LOCAL_STORAGE=false` · ต้องย้ายไฟล์จาก `moto_uploads` ขึ้น bucket ก่อนเปิดใช้

## ครั้งแรก
1. `infra/vps/deploy.sh` (ส่ง image + สุ่มรหัสใน `.env` บนเครื่อง · ยังไม่มี R2 = เก็บรูปบนดิสก์) → https://rent.45-141-26-85.sslip.io
2. เมื่อพร้อมใช้ R2: สร้าง Cloudflare R2 bucket + API token (Object Read & Write เฉพาะ bucket นั้น)
3. `ssh -t -i ~/.ssh/friday_vps root@45.141.26.85 /opt/moto/set-r2.sh` (ใส่ค่า R2 บนเครื่อง ไม่ผ่านแชต) · ย้ายไฟล์เดิมขึ้น bucket
4. `infra/vps/deploy.sh` อีกครั้ง

## ฝั่งทีมแพลตฟอร์ม (/ops)
`deploy.sh` สุ่มรหัส `RENTAL_PLATFORM_DB_PASSWORD` ให้ครั้งแรก · migrate สร้างบัญชี `rental_platform_api` (ไม่ใช่สมาชิก role ร้าน) · API ได้ `DATABASE_PLATFORM_URL`
สร้างผู้ดูแลคนแรก (พิมพ์รหัสผ่านใน terminal เท่านั้น ไม่ผ่านแชต):
`ssh -t -i ~/.ssh/friday_vps root@45.141.26.85 docker exec -it moto-api-1 node dist/scripts/ops-create-admin.js`
แล้วเข้า `https://<APP_HOST>/ops/login` · ครั้งแรกระบบบังคับตั้งยืนยันตัวตน 2 ชั้นก่อนใช้งาน · คนถัดไปเชิญจากหน้า ทีมงาน

## แจ้งเตือนบนมือถือ (Web Push · ฟรี ไม่ต้องมีบัญชี)
`deploy.sh` สร้างคู่กุญแจ VAPID ใน `.env` ให้เองครั้งแรก (`WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY`) และตั้ง `WEB_PUSH_SUBJECT=https://<APP_HOST>`
ห้ามลบหรือเปลี่ยนกุญแจคู่นี้ ไม่งั้นทุกเครื่องที่เปิดแจ้งเตือนไว้ต้องเปิดใหม่ (กุญแจอยู่ใน `/opt/moto/.env` ที่เดียว · `backup.sh` ไม่ได้สำรอง `.env`)

## กันบอทหน้าจอง (Cloudflare Turnstile · ฟรี)
1. dash.cloudflare.com › Turnstile › Add widget · Hostname = โดเมนเว็บ (ตอนนี้ `rent.45-141-26-85.sslip.io`) · Widget mode = Managed
2. `ssh -t -i ~/.ssh/friday_vps root@45.141.26.85 /opt/moto/set-turnstile.sh` (พิมพ์ site key + secret key บนเครื่อง ไม่ผ่านแชต · ตรวจรูปแบบก่อนบันทึก)
3. `infra/vps/deploy.sh` อีกครั้ง · ปิดด้วย `set-turnstile.sh --off` แล้ว deploy
4. เปลี่ยนโดเมนเมื่อไหร่ ต้องเพิ่ม hostname ใหม่ใน widget ก่อน ไม่งั้นลูกค้าจองไม่ได้

## ทุกครั้งที่อัปเดต
commit แล้ว `infra/vps/deploy.sh` (ตรวจ config บนเครื่อง → build linux/amd64 บน Mac → `docker save | ssh docker load` → migrate → up → ตรวจ network → Caddy)
ใส่ `FRIDAY_URL=https://<friday>/login` เพื่อให้ตรวจหน้า Friday จากภายนอกด้วย

## ส่งอีเมล (ใบเสร็จลูกค้า · ยืนยันอีเมล · กู้บัญชี)
ไม่ตั้ง = production ส่งอีเมลไม่ได้ (ปุ่มส่งใบเสร็จทางอีเมลแจ้ง `mail_unavailable`)

**ทางหลัก: ops › ตั้งค่า › อีเมลระบบ (admin)** · ทดสอบเชื่อมต่อผ่านก่อนจึงบันทึกได้ · ใช้ทันทีไม่ต้อง deploy · มีส่งทดสอบ / ปิด-เปิดการส่ง / สถิติ / ประวัติ
- รหัสผ่านเข้ารหัสในฐานข้อมูลด้วยกุญแจที่ได้จาก `CHANNEL_ENC_KEY` · ห้ามเปลี่ยน `CHANNEL_ENC_KEY` (เปลี่ยน = ต้องตั้งรหัสผ่านอีเมลใหม่ที่หน้านั้น และเชื่อมช่องทางแชตใหม่)
- ค่าที่ตั้งที่หน้านั้นมาก่อน `SMTP_URL` · ไม่ได้ตั้งที่หน้านั้น = ใช้ `SMTP_URL` ด้านล่าง (ค่าสำรอง) · ปิดที่หน้านั้น = ไม่ส่งทุกแหล่ง
- production ต่อได้เฉพาะเซิร์ฟเวอร์อีเมลภายนอก (ไม่ใช่ที่อยู่ภายใน) พอร์ต 25 / 465 / 587 / 2465 / 2525 / 2587

**ทางสำรอง (ก่อนมีหน้า หรือเข้าหน้า ops ไม่ได้):**
1. Gmail (ไม่ต้องมีโดเมน): ใช้บัญชีแยกของร้าน/ระบบ (ไม่ใช่อีเมลส่วนตัว) · เปิดยืนยัน 2 ขั้น · myaccount.google.com/apppasswords สร้าง App password
2. `ssh -t -i ~/.ssh/friday_vps root@45.141.26.85 /opt/moto/set-smtp.sh` (พิมพ์บนเครื่อง ไม่ผ่านแชต · รหัสผ่านไม่แสดงบนจอ · สำรอง `.env` เดิมก่อนเขียน)
   Gmail: host `smtp.gmail.com` · พอร์ต 465 · ผู้ใช้/ผู้ส่ง = อีเมล Gmail นั้น · รหัสผ่าน = App password
3. `infra/vps/deploy.sh` อีกครั้ง · ปิดด้วย `set-smtp.sh --off` แล้ว deploy

## สำรองข้อมูล (`backup.sh` · cron 03:30 ทุกวัน → `/opt/moto/backups`)
- ฐานข้อมูล: `rental-*.sql.gz` เก็บ 14 ชุดล่าสุด
- รูป: ถ้า `ALLOW_LOCAL_STORAGE=true` (ยังไม่มี R2) สำรอง `moto_uploads` เป็น `uploads-*.tar.gz` เก็บ 7 ชุดล่าสุด · ถ้าใช้ R2 รูปอยู่ที่ R2 (ไม่สำรองที่นี่)
- ไฟล์สำรองมีข้อมูลลูกค้า/พาสปอร์ต (0600) · ห้าม commit หรืออัปโหลดที่สาธารณะ
- ห้ามเปลี่ยน `TOTP_ENC_KEY` ใน `.env` (เปลี่ยน = เจ้าของทุกร้านต้องตั้ง 2 ชั้นใหม่) · สำรอง `.env` เก็บไว้ที่ปลอดภัย
- สำรองเฉพาะของ Motocycle · ข้อมูล Friday มีขั้นตอนของตัวเอง ห้ามกู้/เขียนทับ
