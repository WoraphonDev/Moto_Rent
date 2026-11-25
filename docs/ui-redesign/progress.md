# ความคืบหน้า · หน้าตาใหม่ทั้งระบบ

branch `feat/ui-redesign` แตกจาก `feat/moto-shop-readiness` @ `7624e69` · แผนอยู่ที่ `plan.html`
สถานะแต่ละช่วงแยกเป็น: เขียนเสร็จ · เทสต์ผ่าน · Codex ตรวจ · push · merge · deploy (ยังไม่มีการ push/merge/deploy)

## ช่วง 0 · เตรียมที่ทำงาน (25 พ.ย. 2569)

- worktree `Motocycle-ui-redesign` + ติดตั้ง dependencies ตาม lock (`pnpm install --frozen-lockfile`)
- ฐานข้อมูลทดสอบแยก: compose project `moto-redesign` พอร์ต 127.0.0.1:54332 (Postgres) / 63802 (Valkey) · `.env` ของ worktree ชี้มาที่นี่ (API 4102 · เว็บ 3102) ไม่ใช้ฐาน `rental-dev` ที่ 54330 ร่วมกับ worktree อื่น
- รันเทสต์โดยโหลด `.env` ก่อน: `set -a; . ./.env; set +a; pnpm typecheck && pnpm test`

### Baseline ก่อนแก้โค้ด (source = `7624e69`)

| ชุด | ผล |
|---|---|
| typecheck ทุก package | ผ่าน (exit 0) |
| web | 287/287 ผ่าน · 45 ไฟล์ |
| core | 59/59 ผ่าน · 7 ไฟล์ |
| db (RLS) | 136/136 ผ่าน · 16 ไฟล์ |
| api (e2e กับฐานจริง) | 358 ผ่าน · 5 ข้าม (`upgrade-0019.e2e.test.ts` ทั้งไฟล์) · 41 ไฟล์ |

ทุกช่วงถัดไปต้องได้อย่างน้อยเท่านี้ เทสต์เก่าที่แก้ได้มีเฉพาะที่ผูกกับคำหรือหน้าตาบนจอ ห้ามแก้เพื่อให้กฎเงินหรือสิทธิ์ผ่าน
