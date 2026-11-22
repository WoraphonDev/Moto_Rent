# VPS ช่วงทดลอง (เครื่องเดียวกับ Friday)

- ระบบอยู่ที่ `/opt/moto` (docker compose project `moto`) · ไม่ยุ่งกับ container ของ Friday
- HTTPS ผ่าน Caddy ของ Friday: site ของเราอยู่ที่ `/opt/friday/sites/moto.caddy` (Friday import ไว้ · PR Friday_Manage#276)
- network แยกจาก Friday (ห้ามเอา container ของเราเข้า `friday_default`)
  - `moto_edge`: web/api ของเรา (`moto-web` / `moto-api`) + `friday-caddy-1` เท่านั้น
  - `moto_internal`: api + Postgres/Valkey ของเรา
  - Caddy ของ Friday เข้า `moto_edge` ผ่าน `/opt/friday/compose.override.yml` · ห้ามแก้/ลบ
  - `/opt/moto/compose.override.yml` เก็บค่าชั่วคราวช่วงทดสอบ (`OWNER_TOTP_REQUIRED=false`) · `docker compose` โหลดให้เอง ห้ามลบ · ถ้าใช้ `-f` เองต้องใส่ไฟล์นี้ด้วย
- `deploy.sh` ตรวจก่อน/หลังว่า network แยกจริง และ container ของ Friday ไม่ถูก restart · reload Caddy เฉพาะเมื่อไฟล์ site เปลี่ยนและผ่าน validate
- ห้าม `down -v`, prune หรือแตะ volume/ข้อมูลของ Friday
- จำกัดหน่วยความจำทุก service (เครื่อง 2 GB ใช้ร่วมกับ Friday)

## ยังไม่มี R2 (ช่วงทดลอง)
deploy ได้เลย · รูปเก็บบนดิสก์ของ VPS (volume `moto_uploads`) และสำรองทุกคืนใน `backups/uploads-*.tar.gz`
ข้อจำกัด: API ได้ตัวเดียว · เครื่องเสีย = ต้องกู้จาก backup · ตั้ง R2 แล้วต้องย้ายไฟล์ขึ้น bucket ก่อนเปิดใช้

## ครั้งแรก
1. สร้าง Cloudflare R2 bucket + API token (Object Read & Write เฉพาะ bucket นั้น)
2. `infra/vps/deploy.sh` (ส่ง image + สุ่มรหัสใน `.env` บนเครื่อง · หยุดรอ R2)
3. `ssh -t -i ~/.ssh/friday_vps root@45.141.26.85 /opt/moto/set-r2.sh` (ใส่ค่า R2 บนเครื่อง ไม่ผ่านแชต)
4. `infra/vps/deploy.sh` อีกครั้ง → https://rent.45-141-26-85.sslip.io

## ทุกครั้งที่อัปเดต
commit แล้ว `infra/vps/deploy.sh` (build linux/amd64 บน Mac → `docker save | ssh docker load` → migrate → up)
ใส่ `FRIDAY_URL=https://<friday>/login` เพื่อให้ตรวจหน้า Friday จากภายนอกด้วย

## สำรองข้อมูล
cron 03:30 ทุกวัน → `/opt/moto/backups` เก็บ 14 วัน · รูปอยู่ที่ R2
ห้ามเปลี่ยน `TOTP_ENC_KEY` ใน `.env` (เปลี่ยน = เจ้าของทุกร้านต้องตั้ง 2 ชั้นใหม่) · สำรอง `.env` เก็บไว้ที่ปลอดภัย
