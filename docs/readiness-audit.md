# ตรวจความพร้อมใช้งานทดลอง (เฟส 0–3) · 2026-11-21

- branch `fix/moto-readiness-audit` · ฐาน `origin/main` 4326e76
- ทั้งหมดทดสอบในเครื่อง กับฐานข้อมูลแยกเฉพาะงานนี้ (compose project `moto-audit` · Postgres `127.0.0.1:54391` · Valkey `:63891` · role `rental_api` รหัสสำหรับทดสอบ) — **ไม่แตะ VPS, ไม่แตะ Friday, ไม่ใช้ `.env` เดิม**
- ⚠️ ข้อยกเว้นที่เกิดจริง (รอบแรก 1d740a0): harness live รอบแรกยิงผ่าน web ที่ build ชี้ `:4100` = API dev ของ checkout หลัก → เขียนข้อมูลทดสอบลง `rental-dev` (ดู F5 และข้อ 7.8) · รอบนี้แก้แล้วและมี guard
- คำสั่ง/ค่าที่ใช้: ข้อ 6 · หลักฐานปัจจุบัน `docs/evidence/` · หลักฐานเก่า `docs/evidence/historical-1d740a0/` (มีป้ายว่าอันไหนใช้ไม่ได้)
- ไม่ได้อ้างว่าครอบคลุม OWASP ทั้งหมด · ไม่ได้ทดสอบด้วยเบราว์เซอร์จริง (ไม่มีเครื่องมือเบราว์เซอร์ในงานนี้) — ทดสอบหน้าเว็บที่ระดับ HTTP ผ่าน Next proxy

## 1. อาการ `/book/zo-test` 200 แต่ `/api/v1/public/shops/zo-test` 404

**สรุป: เป็นการตั้งค่า ไม่ใช่บั๊ก** (ทำซ้ำได้ตรงอาการ)

- `/book/[slug]` เป็นหน้าเปล่าฝั่ง client → ได้ 200 เสมอ แล้วค่อยถาม API
- API เช็ก `pub.booking_enabled(slug)` (migration 0009) = `org_settings.public_booking_enabled` ของร้านที่ `status='active'` · ค่าเริ่มต้นของร้านใหม่ = `false` (จงใจ กันคำขอจองปลอมก่อนร้านพร้อม) → ตอบ `404 {"error":"shop_not_found"}` ตามที่ออกแบบ
- ทำซ้ำ (`docs/evidence/harness-v2-flow.log` ข้อ `public-shop.disabled` / `public-shop.enabled.status`): สมัครร้านใหม่ → หน้า 200 / API 404 `shop_not_found` → เจ้าของเปิดสวิตช์ → API 200
- มีเทสต์อยู่แล้ว: `apps/api/test/fixes-public.e2e.test.ts` (“ร้านต้องเปิดหน้าจองเอง” · พนักงานเปิดไม่ได้ 403)
- **วิธีแก้สำหรับผู้ใช้ (ไม่ได้แก้ข้อมูลจริงให้):** เจ้าของ (`zo.owner`) เข้าระบบ → ตั้งค่า → ร้าน → การ์ด “หน้าจองออนไลน์” → เปิดสวิตช์ (บันทึกทันที + ลง audit) · ควรมีของให้เช่าอย่างน้อย 1 ประเภทก่อน ไม่งั้นหน้าจองว่าง
- ไม่ได้เลี่ยงกติกาปิดหน้าจองเพื่อให้ 404 หาย

## 2. สิ่งที่แก้ในงานนี้

| # | ปัญหา | ระดับ | แก้ | หลักฐาน |
|---|---|---|---|---|
| F1 | `infra/vps/compose.yml` ใน source ยังให้ network `edge` = **`friday_default`** · บนเครื่องที่ใช้ได้เพราะมี `/opt/moto/compose.override.yml` เท่านั้น ถ้า deploy ด้วย `-f` เอง หรือ override หาย web/api ของเราจะกลับเข้า network ของ Friday | สูง (กระทบ Friday) | เปลี่ยนเป็น external `moto_edge` · ไม่สร้าง/ต่อ network อัตโนมัติ | ดู F2/F3 (guard รุ่นแรกถูก review ว่าไม่พอ) |
| F2 (review P1) | guard รุ่นแรกตรวจ `compose.yml` อย่างเดียว (ไม่รวม override ของเครื่อง) และตรวจหลัง migrate/up ไปแล้ว | สูง | `deploy.sh` ใหม่: (2) render effective config **บนเครื่อง** แบบอ่านอย่างเดียว (compose.yml ใหม่ทาง stdin + override จริง · `-p moto` · `--no-interpolate` · ตัด `COMPOSE_FILE/PROJECT_NAME/PROFILES`) แล้วตรวจบน Mac **ก่อนเขียนอะไรบนเครื่อง** (ก่อนส่ง image/ไฟล์/site Caddy) → (3) render ซ้ำจากไฟล์ที่วางแล้วต้องได้ hash เดิม (ตรวจ 2 รอบ: ก่อนและหลังเตรียม `.env`) ไม่งั้นหยุดก่อน migrate → ตรึง config ที่แทนค่าแล้วเป็น `.deploy/compose.<TAG>.<เวลา>.yml` (umask 077 · 0400 · ไม่พิมพ์ออกจอ) ทุกคำสั่ง compose หลังจากนั้นใช้ไฟล์นี้ → (4) network จริงของทุก container ต้องตรงพอดี → แล้วค่อยเขียน site + reload Caddy · ฟังก์ชัน render ใช้ร่วมกันใน `infra/vps/remote-render.sh` | `infra/vps/test/render.test.mjs` 4 ข้อ (จำลอง /opt/moto ใน scratch): hash ตรงกันทั้งสองขั้นแม้ `.env` ตั้ง `COMPOSE_PROJECT_NAME=friday`/`COMPOSE_FILE` · override ถูกแก้ระหว่างขั้น → hash ไม่ตรง · override ชี้ friday_default → ตกที่ขั้น 2 · ไฟล์ตรึงยังผ่าน validator · `bash -n` ผ่าน · **ยังไม่ได้รันบน VPS** |
| F3 (review P1) | validator รุ่นแรกเช็กแค่ชื่อ `friday_default` | สูง | `infra/vps/isolation-validate.mjs`: project = `moto` · service ครบพอดี 5 ตัว · network ต่อ service ตรงพอดี · alias ได้เฉพาะ `moto-*` ที่กำหนด · network/volume ชื่อ `moto_*` พอดี · volume ห้าม external/`driver_opts` · mount ตรงรายการ (bind ได้เฉพาะ `<project>/postgres-init.sh` read-only) · ห้าม `network_mode`/`pid`/`ipc`/`uts`/`userns_mode`/`privileged`/`cap_add`/`devices`/`ports`/`container_name`/`extra_hosts`/`volumes_from` ฯลฯ · ห้าม docker.sock · ห้าม `${...}` ในช่องที่ตรวจ | RED: validator เดิมรับ friday_pgdata / pid host / docker.sock / alias web (`isolation-v2-red-old-validator.log`) → GREEN 29/29 (`isolation-v2-tests.log`: ผ่าน 2 แบบ = compose อย่างเดียว และ + override ของเครื่อง moto_edge + `OWNER_TOTP_REQUIRED=false` · ไม่ผ่าน 23 แบบ) |
| F4 (review P2) | harness รุ่นแรกมี assertion ที่ผ่านเสมอ, สรุปหน้าเว็บผ่านเสมอ, media ไม่ใส่ filter, exit 0 แม้ตก · ไม่ assert header/เนื้อไฟล์ | กลาง | ย้ายไป `scripts/audit/` · เทียบค่าตรงตัว (status+error) ทุกข้อ · fixture แยก: รถ 1 คันเต็ม → `409 not_available` / รถ 2 คันยืนยันซ้ำคันเดิม → `409 asset_reserved` แล้วลูกค้ายกเลิก → `cancelled` · ผลรายหน้า · media มี filter (200) + ไม่มี filter (`400 invalid_input`) · ไฟล์: bytes ตรงกัน, `content-type`, `nosniff`, `private, no-store` · ตก/exception = exit 1 · `AUDIT_MUTATE` คาดผิดโดยตั้งใจ (ต้องตกข้อเดียวคือข้อนั้น) · แก้ fixture บิล (บิลรวมต่อลูกค้า ไม่ใช่ต่อสัญญา) โดยไม่ลดสัญญา | `harness-v2-run.txt`: self-test 8/8 · flow 61/61 · media 15/15 · ปฏิเสธ URL สาธารณะ/พอร์ตอื่น/IP อื่น 3/3 |
| F5 (พบเองระหว่างแก้) | **หลักฐาน live รอบแรกยิงผิดระบบ**: Next ฝัง `API_ORIGIN` ตอน build ไม่ใช่ตอน start → proxy ไป `:4100` = API dev ของ checkout หลัก | สูง (กระบวนการ) | harness ต้องผ่าน `guardWiring` ก่อนเขียน (GET อ่านอย่างเดียวแล้วต้องเห็น key rate limit ใน Valkey ของ moto-audit) + หลังสมัครร้านต้องเจอ slug ในฐานข้อมูล moto-audit · build web ใหม่ด้วย `API_ORIGIN=http://127.0.0.1:4191` | RED: `harness-v2-red-miswired-proxy.log` (หยุดก่อนเขียน exit 1) · ผลข้างเคียงดูข้อ 7.8 · **delta review: guard นี้ยังไม่พอ (Valkey อย่างเดียว) → ดู F7** |
| F6 (delta review P1 · TOCTOU) | ac49c71 ตรวจ hash แล้ว**อ่าน compose.yml/override ใหม่**เพื่อสร้างไฟล์ตรึง → ถ้าไฟล์ถูกแก้ในช่วงนั้น config ที่ไม่ผ่าน validator จะถูกใช้ migrate/up | สูง | ไฟล์ตรึง = **JSON ที่ตรวจแล้วตามไบต์เดิม** (ไม่แทนค่า env · ไม่มี secret) ส่งขึ้นเครื่อง 0400 · ทุกคำสั่ง compose ผ่าน `moto_dc` (`remote-render.sh`) ที่ตรวจ sha256 ก่อนทุกครั้งแล้วใช้ `-f <ไฟล์ตรึง>` เท่านั้น · ไม่อ่านต้นฉบับซ้ำ · compose แทนค่าได้แค่ค่า scalar จาก `.env` | RED: `toctou-red-ac49c71.log` (ขั้นตอนเดิม: hash ผ่าน → แก้ override เป็น friday_default → ไฟล์ตรึงไม่ผ่าน validator) → GREEN `isolation-v3-tests.log` 30/30: แก้ override+compose.yml หลังตรวจ แล้ว `moto_dc` ยังใช้ config ที่ตรวจ (moto_edge · alias moto-web · bind path เดิม) · ไฟล์ตรึงถูกแก้ → `moto_dc` หยุดและ shim ยืนยันว่า**ไม่เรียก docker เลย** · ไฟล์ตรึงให้ผลเท่าไฟล์ต้นฉบับทุกไบต์ (รวม `$$`) |
| F7 (delta review P1 · ฐานข้อมูลปลายทาง) | guard ของ harness ยืนยันแค่ Valkey ก่อน POST แรก · API ที่ใช้ Valkey ของ audit แต่ DB = `rental-dev` จะผ่าน | สูง | `scripts/audit/target.mjs` (อ่านอย่างเดียว ไม่ส่ง HTTP): process ที่ฟัง port → ถ้าเป็น Next อ่านปลายทาง proxy ที่ฝังตอน build จาก `<cwd>/.next/routes-manifest.json` → process ของ API → `DATABASE_APP_URL`/`VALKEY_URL` จาก env ของ process (ไม่พิมพ์ค่า) ต้องเป็น loopback + port ที่ container `moto-audit` publish จริง + DB `rental` · ไม่มี/กำกวม/หลาย process = หยุดพร้อมวิธีแก้ · client HTTP ได้จาก `prepareHarness` เท่านั้น (ตรวจก่อนสร้าง) | `guard-v3-tests.log` 18/18 (mock ทั้งหมด ไม่ต่อ DB): Valkey audit + DB rental-dev ถูกปฏิเสธทั้งผ่าน Next และยิงตรง · proxy ฝัง :4100 · env หาย/กำกวม · port/host ผิด · ต่อผิด → **fetch spy ถูกเรียก 0 ครั้ง** · `guard-v3-live-positive.log`: กับ stack audit จริงของ parent ผ่านทั้ง :3391 (next→api:4191) และ :4191 · DB `localhost:54391/rental` |
| BUG-01 (browser QA) | `/fleet` → popup รถ → “แก้ไข / รูป / QR” เปลี่ยน URL เป็น `?edit=` แต่ไม่เปิด editor (หน้าเดิมไม่ mount ใหม่ · โค้ดอ่าน query แค่ตอนเปิดหน้า) | กลาง | `fleet/use-fleet-query.ts`: sync ทุกครั้งที่ `edit/asset/scan` ใน URL เปลี่ยน · `?edit` ปิด popup รายละเอียดแล้วเปิด editor · `?asset` เปิดรายละเอียด · แล้วล้าง query เหมือนเดิม (ลิงก์ตรงยังทำงาน) · ไม่เปลี่ยน UI | RED `bug01-red.log` (hook แบบเดิม mount-only: test BUG-01 ตก) → GREEN `web-v3-tests.log` 22/22 + tsc · **เป็นเทสต์ JSDOM/hook ไม่ใช่หลักฐานเบราว์เซอร์** — host ต้องตรวจซ้ำในเบราว์เซอร์ (ข้อ 6.1) |
| T1 | `OWNER_TOTP_REQUIRED=false` (ใช้อยู่บนเครื่องทดลอง) ไม่มีเทสต์เลย | กลาง | เพิ่ม `apps/api/test/owner-totp-override.e2e.test.ts` (เทสต์อธิบายพฤติกรรม ไม่ได้แก้โค้ด) | 3/3 ผ่าน |

ผลของ `OWNER_TOTP_REQUIRED=false` ที่ล็อกด้วยเทสต์แล้ว: เจ้าของที่**ยังไม่เปิด 2 ชั้น** เข้าจากเครื่องใหม่ได้ด้วยรหัสผ่านอย่างเดียว (ใครได้รหัสผ่านไปก็เข้าได้) และบันทึก `device.owner_self_approved` เป็นรายการเสี่ยง · งานสำคัญ (เชิญพนักงาน ฯลฯ) ยังต้องเปิด 2 ชั้น · เปิด 2 ชั้นแล้วเครื่องใหม่ต้องใส่รหัส 6 หลักเหมือนเดิม · ค่าเริ่มต้นในโค้ดยังเป็น `true` · ไม่เกี่ยวกับ Friday

## 3. รายการ route ทั้งหมด

### API (118 decorator · `apps/api/src`)
สถานะ: **E** = ผ่าน harness v2 (`scripts/audit/*`, ระบบ audit ในเครื่อง) · **T** = มี e2e/DB test ผ่าน · **N** = ไม่มีหน้าเว็บเรียก

| กลุ่ม | route | สถานะ |
|---|---|---|
| health | `GET /health` `GET /ready` (Caddy ปิดจากภายนอก) | E T |
| auth | `POST /v1/auth/login` `GET pending` `POST login/totp` `POST logout` `GET me` | T (logout CSRF E) |
| auth | `POST /v1/auth/signup` | E T · **N: หน้า login ไม่มีปุ่มสมัคร** (ต้องใช้ API) |
| 2FA | `GET /v1/auth/2fa` `POST setup/enable/verify/backup-codes/disable` | T |
| สมาชิก/เครื่อง | `POST invitations` `GET/POST invitations/:token(/accept)` `POST invitations/:id/revoke` `GET members` `POST members/:id/close|reset-link|sign-out-everywhere` `GET devices` `POST devices/:id/approve|revoke` | T · GET members/devices E |
| ร้าน/ตั้งค่า | `GET/PATCH /v1/settings` `PATCH orgs/current` `PATCH members/:id/discount-limit` | E (เปิดหน้าจอง) T |
| ของให้เช่า | `GET/POST asset-types` `PATCH asset-types/:id` `POST asset-types/:id/variants` `PATCH asset-variants/:id` `GET/POST assets` `PATCH assets/:id` `GET assets/by-qr/:token` `POST assets/:id/qr-token/rotate` `GET assets/:id/detail` `GET asset-types/:id/detail` | สร้าง E · ทั้งหมด T |
| ลูกค้า | `GET/POST customers` `GET/PATCH customers/:id` | E T · ข้ามร้าน 404 E |
| สัญญา | `POST/GET rentals` `GET rentals/:id` `GET :id/return-preview` `POST :id/extend|return|cancel` | ปล่อย/preview/คืน E · ทั้งหมด T |
| เซ็น | `POST rentals/:id/customer-mode` `POST rentals/:id/sign` `POST auth/confirm-staff` | T |
| บิล | `GET bills` `GET bills/:id` `POST :id/lines|payments|void` | จ่ายเต็ม E · พร้อมกัน/ส่วนลด/ออฟไลน์ซ้ำ T |
| วันนี้/ปิดยอด | `GET today` `GET/POST day-close` | GET E · POST T |
| ไฟล์ | `POST media` `GET media?…` `GET media/:id/content` `POST media/purge-now` | อัปโหลด/อ่าน/ข้ามร้าน E · purge-now **N** (เรียกได้ทาง API เท่านั้น) |
| ซ่อม/สต็อก | `GET maintenance(/due)` `POST maintenance` `PATCH assets/:id/service-info` `PATCH asset-types/:id/service-interval` `POST asset-variants/:id/adjust` `GET :id/adjustments` | GET E · T |
| รายงาน/ประวัติ | `GET reports/summary(.csv)` `GET audit(.csv)` | E T |
| คำขอจอง (ร้าน) | `GET bookings` `GET bookings/calendar` `GET bookings/:id` `POST :id/confirm|reject|no-show` | confirm E · T |
| เทมเพลต | `GET message-templates` `PUT/PATCH :key` `POST :key/render` | GET E · T |
| สาธารณะ | `GET public/shops/:slug` `…/types/:id/cover` `…/availability` (N) `…/calendar` `POST …/bookings` `GET public/bookings/:token` `POST …/cancel` `GET public/q/:token(/cover)` | shop/submit/manage E · ทั้งหมด T |

ตรวจการเชื่อมหน้าเว็บ↔API: ดึงทุก path `/v1/...` ในหน้าเว็บ (`apps/web/src`) แล้วเทียบกับ route ของ API — ไม่พบ path ที่หน้าเว็บเรียกแต่ API ไม่มี · API ที่ไม่มีหน้าเว็บเรียก: `auth/signup`, `media/purge-now`, `public/…/availability` (หน้าจองใช้ `calendar` แทน)

### หน้าเว็บ (Next build ผ่าน · 32 route)
`/` `/login` `/checkout` `/rentals` `/rentals/[id]` `/fleet` `/fleet/stickers` `/bills` `/bills/[id]` `/customers` `/customers/[id]` `/bookings` `/bookings/calendar` `/day-close` `/maintenance` `/reports` `/audit` `/more` `/settings/{shop,staff,assets,messages,poster}` · สาธารณะ `/book/[slug]` `/book/[slug]/done` `/b/[token]` `/q/[token]` `/sign/[rentalId]` `/invite/[token]` · `/dev/responsive` (production → notFound)

- 20 หน้าของพนักงานตอบ 200 ผ่าน `next start` (E) — **ตรวจแค่ว่าได้ shell ของหน้า ไม่ได้กดปุ่ม/ป๊อปอัปในเบราว์เซอร์**
- ป๊อปอัป/ฟอร์มสำคัญ (ตรวจจากโค้ด + API ที่เรียก ไม่ได้คลิกจริง): สวิตช์หน้าจอง (settings/shop) · ยืนยัน/ปฏิเสธ/ไม่มารับ คำขอจอง · ป๊อปอัปรายละเอียดรถ (fleet) · ปรับสต็อก · บันทึกซ่อม · เชิญพนักงาน/อนุมัติเครื่อง/ตั้งรหัสใหม่ · เปิด/ปิด 2 ชั้น · รูปถ่ายรอบคัน (photo-slots) · โหมดลูกค้าเซ็น · รับเงิน/ส่วนลด/ยกเลิกบิล · ปิดยอด · ต่อ/คืน/ยกเลิกสัญญา · คิวออฟไลน์ (`lib/offline`)

## 4. ตามลำดับความสำคัญ

| เรื่อง | สถานะ | หมายเหตุ |
|---|---|---|
| เข้าระบบ / เครื่องใหม่ / สร้างบัญชีแรก | ใช้ได้ (T) · override มีเทสต์แล้ว | **ยังไม่ทำ:** สมัครร้านผ่านหน้าเว็บ (ต้องมี mock+story ก่อน · ไม่ได้ทำในงานนี้) |
| ตั้งค่าหน้าจอง | ใช้ได้ (E) | 404 = ปิดอยู่ (ข้อ 1) |
| ส่ง/ดู/ยกเลิก/ยืนยันคำขอจอง | ใช้ได้ (E: ส่ง/ดู/ยืนยัน · T: ยกเลิก/ปฏิเสธ/ไม่มารับ) | |
| กันจองซ้อน | ใช้ได้ | E: รถ 1 คันถูกยืนยันแล้ว คำขอที่ทับเวลาได้ `409 not_available` · T: ส่งพร้อมกัน/ยืนยันชนกับปล่อยเช่า/exclusion constraint |
| รถ / QR | ใช้ได้ (T) | สติกเกอร์ QR, หมุน token, หน้า `/q/` |
| ลูกค้า / เอกสาร | ใช้ได้ (E) | อัปโหลด PNG ผ่าน · ร้านอื่นอ่านไม่ได้ (404) · `nosniff` + `private, no-store` |
| ปล่อยเช่า / เซ็น / รูป | ปล่อยเช่า E · เซ็น/รูป T | |
| คืน / ค่าปรับช้า | คืน E · ค่าปรับ T (`packages/core` lateFee) | |
| เงิน / บิล / ปิดยอด | จ่ายเต็ม E · ที่เหลือ T | |
| ซ่อม / สต็อก / รายงาน / ตั้งค่า / พนักงาน / audit | GET E · เขียน T | |
| ไฟล์ (VPS local) | ใช้ได้ (E กับ `STORAGE_DIR`) | ข้อจำกัด: API ตัวเดียว · สำรองใน `backup.sh` · ไม่ได้ตั้ง R2 (ตามคำสั่ง) |
| งานเบื้องหลัง | ลบเอกสารครบกำหนด: ทุก interval + lock ใน Valkey (T: “ลบเอกสารที่ครบกำหนด (PDPA)”) | `outbox_events` ถูกเขียนแต่**ยังไม่มีตัวอ่าน** (รอเชื่อม Marketplace · ไม่ได้ทำ) |

## 5. ความปลอดภัยที่ตรวจแบบเจาะจง

| เรื่อง | ผล | วิธี |
|---|---|---|
| CSRF | ผ่าน | middleware `jsonOnly` (`app.module.ts`): POST ไม่มี body ไม่มี `x-requested-with` → `403 csrf_header_required` · body ไม่ใช่ JSON → `415 json_required` และค่าไม่เปลี่ยน · multipart ไม่มี header → `403` (E) · cookie `SameSite=Lax; HttpOnly; Secure` (production) |
| แยกข้อมูลข้ามร้าน | ผ่าน | RLS tests (`packages/db/test/rls.test.ts` 17 ข้อ) + E: ลูกค้า/เอกสารร้านอื่น `404 not_found` · ผูกไฟล์กับลูกค้าร้านอื่น `404 not_found` |
| สิทธิ์ตามบทบาท | ผ่าน (T) | พนักงานเปิดหน้าจอง/ดู audit/เชิญ ไม่ได้ |
| อัปโหลด/อ่านไฟล์ | ผ่าน (E) | magic bytes (SVG ปลอมเป็น PNG → `415 image_only`) · อ่านคืนได้ไบต์ตรงกัน + `content-type: image/png` + `nosniff` + `private, no-store` · ไม่เข้าระบบ 401 · จำกัด 15 MB/1 ไฟล์ · key สร้างฝั่งเซิร์ฟเวอร์ |
| rate limit | มี (T) | login/signup(5/ชม./IP)/หน้าจองสาธารณะ/QR · `trust proxy 1` ถูกต้องเมื่ออยู่หลัง Caddy ชั้นเดียว |
| secret | ไม่พบใน source · production ต้องมี `TOTP_ENC_KEY` (ไม่มี = API ไม่ขึ้น) | ไม่ได้อ่าน `.env` ของเครื่องจริง |
| Caddy header | CSP/HSTS/nosniff/frame-ancestors none ตั้งใน `moto.caddy` | ตรวจจากไฟล์เท่านั้น |

## 6. หลักฐาน (`docs/evidence/`)

### รอบแก้ล่าสุด (F6/F7/BUG-01) · รันเฉพาะเทสต์ที่เกี่ยวข้อง
| ชุด | คำสั่ง | ผล |
|---|---|---|
| isolation + TOCTOU | `node --test infra/vps/test/*.test.mjs` | 30/30 (`isolation-v3-tests.log`) · RED `toctou-red-ac49c71.log` |
| guard ปลายทาง | `node --test scripts/audit/test/*.test.mjs` | 18/18 (`guard-v3-tests.log`) |
| guard จริง (อ่านอย่างเดียว) | `verifyTarget` กับ stack audit ของ parent | ผ่าน :3391 / :4191 · ปฏิเสธ :3100 / :4100 (`guard-v3-live-positive.log`) |
| web | `cd apps/web && npx tsc --noEmit && npx vitest run` | 22/22 (`web-v3-tests.log`) · RED `bug01-red.log` |
| syntax | `node --check scripts/audit/*.mjs infra/vps/*.mjs` · `bash -n` deploy/run/check | ผ่าน |

**ยังไม่ได้รัน**ในรอบนี้: harness เต็ม (`scripts/audit/run.sh`) กับ source ใหม่ — parent จะรันหลัง freeze · `pnpm test` ของ DB/API ไม่ได้รันซ้ำ (source ส่วนนั้นไม่เปลี่ยน)

### หลักฐานจาก host บน ac49c71 (ประวัติ · host รันเอง)
- isolation/render 29 ข้อ + guard + bash syntax + typecheck ผ่าน
- `run.sh` รอบแรก `fetch failed` เพราะ server ของ author ปิดไปแล้ว (เขียนข้อมูล 0 ครั้ง) · parent เปิด server แล้วรันใหม่: self-test 8/8 · flow 61/61 · media 15/15 · URL guard 3/3

### 6.1 ตรวจ BUG-01 ซ้ำในเบราว์เซอร์ (host · หลัง rebuild web จาก candidate)
1. rebuild web: `cd apps/web && API_ORIGIN=http://127.0.0.1:4191 pnpm build` แล้ว restart web :3391 (parent เป็นเจ้าของ process)
2. ที่ 390px และ 1440px: เข้าร้าน QA → `/fleet` → แตะรถ → “แก้ไข / รูป / QR” → ต้องเห็น popup “แก้ไข <รหัส>” มีช่องกรอก (QA เดิมนับได้ 4) และ popup รายละเอียดปิดไปแล้ว · URL กลับเป็น `/fleet`
3. ปิด editor → ไม่เปิดซ้ำเอง · เปิดรถอีกคันแล้วกดแก้ไขอีกครั้ง → ต้องเปิด editor ของคันใหม่
4. control: เปิด `/fleet?edit=<id>` ด้วย full navigation → editor เปิดเหมือนเดิม · `/fleet?asset=<id>` → popup รายละเอียด
5. ปุ่ม back หลังเปิด editor → อยู่ที่ `/fleet` (query ถูกล้างด้วย replace เหมือนพฤติกรรมเดิมของลิงก์ตรง)

### รอบก่อน (ac49c71) · source ของ DB/API ยังเหมือนเดิม
| ชุด | คำสั่ง | ผล |
|---|---|---|
| typecheck | `pnpm typecheck` | ผ่านทั้ง 4 package (`typecheck-v2.log`) |
| unit/DB/e2e | `pnpm test` (env ชี้ moto-audit) | web 18 · core 18 · db 56 · api 156 — ผ่านทั้งหมด 0 skip (`test-v2.summary.txt`) |
| isolation | `node --test infra/vps/test/*.test.mjs` | 29/29 (`isolation-v2-tests.log`) · RED ของ validator เดิม (`isolation-v2-red-old-validator.log`) |
| harness | `scripts/audit/run.sh <dir>` (web :3391 → api :4191 → moto-audit) | self-test 8/8 · flow 61/61 · media 15/15 · guard 3/3 (`harness-v2-run.txt`, `harness-v2-flow.log`, `harness-v2-media.log`) |
| guard ผิดระบบ | `node scripts/audit/flow.mjs` กับ web ที่ build ชี้ :4100 | หยุดก่อนเขียน exit 1 (`harness-v2-red-miswired-proxy.log`) |
| build | `pnpm --filter @rental/api build` · `API_ORIGIN=http://127.0.0.1:4191 pnpm --filter @rental/web build` | ผ่าน |

ไม่ได้ทดสอบในเบราว์เซอร์จริง: “หน้า … 200” = ได้ HTML shell ผ่าน `next start` เท่านั้น

คำสั่งรันซ้ำ (ในเครื่อง · รหัสสำหรับทดสอบเท่านั้น · `S` = โฟลเดอร์ scratch แยกของงานนี้):
```sh
sed -e 's/54330:5432/54391:5432/; s/63800:6379/63891:6379/; s/name: rental-dev/name: moto-audit/' infra/dev/compose.yml > $S/compose.yml
docker compose -f $S/compose.yml up -d --wait
export DATABASE_OWNER_URL=postgres://rental_owner:rental_owner_dev@localhost:54391/rental
export DATABASE_APP_URL=postgres://rental_api:audit_api_pw@localhost:54391/rental RENTAL_API_DB_PASSWORD=audit_api_pw
export VALKEY_URL=redis://localhost:63891 COOKIE_SECURE=false WEB_ORIGIN=http://localhost:3391 STORAGE_DIR=$S/storage AUDIT_SCRATCH=$S
pnpm db:migrate && pnpm db:roles && pnpm typecheck && pnpm test
node --test infra/vps/test/*.test.mjs
pnpm --filter @rental/api build && (cd apps/api && API_PORT=4191 node dist/main.js &)
(cd apps/web && API_ORIGIN=http://127.0.0.1:4191 pnpm build && npx next start --port 3391 --hostname 127.0.0.1 &)   # API_ORIGIN ต้องตั้งตอน build
scripts/audit/run.sh $S/run
```

## 7. ยังค้าง (ต้องทำต่อ)

1. **เปิดหน้าจองของ zo-test** — เจ้าของกดเอง (ข้อ 1)
2. **ทดสอบในเบราว์เซอร์จริง** ทั้งมือถือและคอม: คลิกป๊อปอัป/ฟอร์มตามข้อ 3, กล้อง/รูป, ลายเซ็น, คิวออฟไลน์ — งานนี้ตรวจแค่ระดับ HTTP
3. **สมัครร้านผ่านหน้าเว็บ** — ยังไม่มี UI · ต้องทำ mock+story ให้ Zo อนุมัติก่อน
4. **deploy config ใหม่ขึ้น VPS** — ทำตาม `docs/readiness-deploy-handoff.md` (ผู้ดูแลเครื่องเท่านั้น) แล้วตรวจทั้งสองระบบ
5. ตั้ง `OWNER_TOTP_REQUIRED=true` (หรือลบบรรทัด) เมื่อเลิกทดลอง/เจ้าของเปิด 2 ชั้นแล้ว
6. outbox consumer (Marketplace) · R2 เมื่อจะมี API มากกว่า 1 ตัว
7. delta review ของ F6/F7/BUG-01 · parent รัน harness เต็มกับ candidate · ตรวจ BUG-01 ในเบราว์เซอร์ (ข้อ 6.1) · ผู้ดูแลเครื่องรัน `deploy.sh` ใหม่ (ขั้นตรวจบนเครื่องจริงยังไม่เคยรัน) · ยังไม่มีการยืนยันว่าเบราว์เซอร์ทดสอบครบทุกหน้า (รอรายงาน QA)
- ข้อมูลที่แก้ (data-changing) ของ live test รอบแรก (1d740a0) ที่ลง `rental-dev` ในเครื่อง = ใช้เป็นหลักฐานไม่ได้ทั้งหมด
8. **ผลข้างเคียงจากรอบแรก (F5) รอเจ้าของตัดสินใจ:** ร้านทดสอบ 5 ร้านในฐานข้อมูล dev ของ checkout หลัก (`rental-dev`): `audit-mwq6mm8z`, `ma-mwq6n1xq`, `mb-mwq6n1xq`, `ma-mwq6n5us`, `mb-mwq6n5us` (มีลูกค้า/รถ/คำขอจอง/สัญญาทดสอบ) และไฟล์ PNG 1x1 `Motocycle/apps/api/.data/uploads/org/01a1fd5a-6b9e-7244-b25b-71a8d903b71a/document/01a1fd5a-6bd9-767c-8a5b-0f83337db466.png` · ไม่ใช่ Friday ไม่ใช่ VPS · ไม่ได้ลบ เพราะงานนี้ห้ามแตะ DB ของ checkout หลักเพิ่ม

## 9. แก้ guard ปลายทางรอบสุดท้าย (final review · F8)
- ปัญหา: `checkService` ตรวจแค่ authority ของ URL แต่ pg/libpq และ redis client อ่าน `host`/`port`/`dbname` จาก query ได้ → `postgres://…@127.0.0.1:54391/rental?port=54330` ผ่าน guard แต่จะต่อ `rental-dev`
- แก้ (`scripts/audit/target.mjs`): ปฏิเสธ URL ที่มี `?` หรือ `#` ในสตริงดิบทุกแบบ (รวม `?`/`#` เปล่า) · DB ต้องเป็น `postgres:`/`postgresql:` · Valkey ต้องเป็น `redis:` · กติกา loopback/port/`/rental` เดิมไม่เปลี่ยน
- RED `guard-v4-red.log`: 17 กรณีใหม่ตก (query port/host/dbname/database ทับ · key encode `%70ort` · param ซ้ำ · `?`/`#` เปล่า · hash · protocol ผิด ทั้ง DB และ Valkey)
- GREEN `guard-v4-tests.log`: 36/36 (mock ทั้งหมด) · ทุกกรณีผ่าน `prepareHarness` ทั้งทาง :3391 และ :4191 → HTTP 0 ครั้ง
- ตรวจกับ stack audit จริงของ parent แบบอ่านอย่างเดียว `guard-v4-live-positive.log`: ผ่าน :3391 และ :4191
- ไม่ได้รัน harness เต็มหรือ suite อื่นในรอบนี้ (ไม่ได้แก้ส่วนอื่น)
