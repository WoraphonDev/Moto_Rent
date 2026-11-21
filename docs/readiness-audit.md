# ตรวจความพร้อมใช้งานทดลอง (เฟส 0–3) · 2026-11-21

- branch `fix/moto-readiness-audit` · ฐาน `origin/main` 4326e76
- ทั้งหมดทดสอบในเครื่อง กับฐานข้อมูลแยกเฉพาะงานนี้ (compose project `moto-audit` · Postgres `127.0.0.1:54391` · Valkey `:63891` · role `rental_api` รหัสสำหรับทดสอบ) — **ไม่แตะ VPS, ไม่แตะ Friday, ไม่ใช้ `.env` เดิม, ไม่ใช้ `rental-dev` ของ checkout หลัก**
- ค่าที่ใช้: `docs/evidence/local-env.example.sh` · หลักฐานทั้งหมดอยู่ใน `docs/evidence/`
- ไม่ได้อ้างว่าครอบคลุม OWASP ทั้งหมด · ไม่ได้ทดสอบด้วยเบราว์เซอร์จริง (ไม่มีเครื่องมือเบราว์เซอร์ในงานนี้) — ทดสอบหน้าเว็บที่ระดับ HTTP ผ่าน Next proxy

## 1. อาการ `/book/zo-test` 200 แต่ `/api/v1/public/shops/zo-test` 404

**สรุป: เป็นการตั้งค่า ไม่ใช่บั๊ก** (ทำซ้ำได้ตรงอาการ)

- `/book/[slug]` เป็นหน้าเปล่าฝั่ง client → ได้ 200 เสมอ แล้วค่อยถาม API
- API เช็ก `pub.booking_enabled(slug)` (migration 0009) = `org_settings.public_booking_enabled` ของร้านที่ `status='active'` · ค่าเริ่มต้นของร้านใหม่ = `false` (จงใจ กันคำขอจองปลอมก่อนร้านพร้อม) → ตอบ `404 {"error":"shop_not_found"}` ตามที่ออกแบบ
- ทำซ้ำ (`docs/evidence/live-flow.log`): สมัครร้านใหม่ → หน้า 200 / API 404 `shop_not_found` → เจ้าของเปิดสวิตช์ → API 200
- มีเทสต์อยู่แล้ว: `apps/api/test/fixes-public.e2e.test.ts` (“ร้านต้องเปิดหน้าจองเอง” · พนักงานเปิดไม่ได้ 403)
- **วิธีแก้สำหรับผู้ใช้ (ไม่ได้แก้ข้อมูลจริงให้):** เจ้าของ (`zo.owner`) เข้าระบบ → ตั้งค่า → ร้าน → การ์ด “หน้าจองออนไลน์” → เปิดสวิตช์ (บันทึกทันที + ลง audit) · ควรมีของให้เช่าอย่างน้อย 1 ประเภทก่อน ไม่งั้นหน้าจองว่าง
- ไม่ได้เลี่ยงกติกาปิดหน้าจองเพื่อให้ 404 หาย

## 2. สิ่งที่แก้ในงานนี้

| # | ปัญหา | ระดับ | แก้ | หลักฐาน |
|---|---|---|---|---|
| F1 | `infra/vps/compose.yml` ใน source ยังให้ network `edge` = **`friday_default`** · บนเครื่องที่ใช้ได้เพราะมี `/opt/moto/compose.override.yml` เท่านั้น ถ้า deploy ด้วย `-f` เอง หรือ override หาย web/api ของเราจะกลับเข้า network ของ Friday (เหตุการณ์ 404 สลับระบบที่เคยเกิด) | สูง (กระทบ Friday) | เปลี่ยนเป็น external `moto_edge` · เพิ่ม `infra/vps/check-isolation.sh` (render `docker compose config` แล้วตรวจ) · `deploy.sh` ตรวจก่อน (ต้องมี `moto_edge` + `friday-caddy-1` ต่ออยู่) และหลัง (container ของเราต้องไม่อยู่ใน `friday_default`) ก่อน reload Caddy · ไม่สร้าง/ต่อ network อัตโนมัติ | RED `docs/evidence/isolation-red.log` → GREEN `isolation-green.log` (ทั้งไฟล์เดียว และรวมกับสำเนา override ตามที่บันทึกไว้) · `bash -n deploy.sh` ผ่าน · **ยังไม่ได้รันบน VPS** |
| T1 | `OWNER_TOTP_REQUIRED=false` (ใช้อยู่บนเครื่องทดลอง) ไม่มีเทสต์เลย | กลาง | เพิ่ม `apps/api/test/owner-totp-override.e2e.test.ts` (เทสต์อธิบายพฤติกรรม ไม่ได้แก้โค้ด) | 3/3 ผ่าน |

ผลของ `OWNER_TOTP_REQUIRED=false` ที่ล็อกด้วยเทสต์แล้ว: เจ้าของที่**ยังไม่เปิด 2 ชั้น** เข้าจากเครื่องใหม่ได้ด้วยรหัสผ่านอย่างเดียว (ใครได้รหัสผ่านไปก็เข้าได้) และบันทึก `device.owner_self_approved` เป็นรายการเสี่ยง · งานสำคัญ (เชิญพนักงาน ฯลฯ) ยังต้องเปิด 2 ชั้น · เปิด 2 ชั้นแล้วเครื่องใหม่ต้องใส่รหัส 6 หลักเหมือนเดิม · ค่าเริ่มต้นในโค้ดยังเป็น `true` · ไม่เกี่ยวกับ Friday

## 3. รายการ route ทั้งหมด

### API (118 decorator · `apps/api/src`)
สถานะ: **E** = ผ่านการใช้งานจริงในงานนี้ (live flow) · **T** = มี e2e/DB test ผ่าน · **N** = ไม่มีหน้าเว็บเรียก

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
| CSRF | ผ่าน | middleware `jsonOnly` (`app.module.ts`): POST ไม่มี body ต้องมี `x-requested-with` → 403 (E) · body ที่ไม่ใช่ JSON → 415 (E) · multipart ต้องมี header → 403 (E) · cookie `SameSite=Lax; HttpOnly; Secure` (production) |
| แยกข้อมูลข้ามร้าน | ผ่าน | RLS tests (`packages/db/test/rls.test.ts` 17 ข้อ) + E: ลูกค้า/เอกสารร้านอื่น 404 |
| สิทธิ์ตามบทบาท | ผ่าน (T) | พนักงานเปิดหน้าจอง/ดู audit/เชิญ ไม่ได้ |
| อัปโหลด | ผ่าน | ตรวจ magic bytes (SVG ปลอมเป็น PNG → 415 E) · จำกัด 15 MB/1 ไฟล์ · key สร้างฝั่งเซิร์ฟเวอร์ |
| rate limit | มี (T) | login/signup(5/ชม./IP)/หน้าจองสาธารณะ/QR · `trust proxy 1` ถูกต้องเมื่ออยู่หลัง Caddy ชั้นเดียว |
| secret | ไม่พบใน source · production ต้องมี `TOTP_ENC_KEY` (ไม่มี = API ไม่ขึ้น) | ไม่ได้อ่าน `.env` ของเครื่องจริง |
| Caddy header | CSP/HSTS/nosniff/frame-ancestors none ตั้งใน `moto.caddy` | ตรวจจากไฟล์เท่านั้น |

## 6. หลักฐาน (รันจริงในงานนี้)

| ชุด | คำสั่ง | ผล |
|---|---|---|
| typecheck | `pnpm typecheck` | ผ่านทั้ง 4 package (`typecheck.log`) |
| test ก่อนแก้ | `pnpm test` | web 18 · core 18 · db 56 · api 153 — ผ่านทั้งหมด 0 skip (`test-baseline.summary.txt`) |
| test หลังแก้ | `pnpm test` | web 18 · core 18 · db 56 · api 156 — ผ่านทั้งหมด 0 skip (`test-final.summary.txt`) |
| build | `pnpm --filter @rental/api build` · `pnpm --filter @rental/web build` | ผ่าน (`web-build.log`) |
| live flow | `node docs/evidence/flow.mjs` (ผ่าน `next start` :3391 → API :4191) | 30/31 ผ่าน · ข้อที่ตก = `GET /v1/media` ไม่มี filter → 400 เป็นการเรียกผิดของสคริปต์ (API บังคับ filter ตามออกแบบ หน้าเว็บส่ง filter เสมอ) (`live-flow.log`) |
| live media | `node docs/evidence/media.mjs` | 6/6 ผ่าน (`live-media.log`) |
| isolation | `infra/vps/check-isolation.sh` | ก่อนแก้ FAIL → หลังแก้ ok |

ทุกคำสั่งรันหลัง `source docs/evidence/local-env.example.sh` (ฐานข้อมูล `moto-audit` เท่านั้น)

## 7. ยังค้าง (ต้องทำต่อ)

1. **เปิดหน้าจองของ zo-test** — เจ้าของกดเอง (ข้อ 1)
2. **ทดสอบในเบราว์เซอร์จริง** ทั้งมือถือและคอม: คลิกป๊อปอัป/ฟอร์มตามข้อ 3, กล้อง/รูป, ลายเซ็น, คิวออฟไลน์ — งานนี้ตรวจแค่ระดับ HTTP
3. **สมัครร้านผ่านหน้าเว็บ** — ยังไม่มี UI · ต้องทำ mock+story ให้ Zo อนุมัติก่อน
4. **deploy config ใหม่ขึ้น VPS** — ทำตาม `docs/readiness-deploy-handoff.md` (ผู้ดูแลเครื่องเท่านั้น) แล้วตรวจทั้งสองระบบ
5. ตั้ง `OWNER_TOTP_REQUIRED=true` (หรือลบบรรทัด) เมื่อเลิกทดลอง/เจ้าของเปิด 2 ชั้นแล้ว
6. outbox consumer (Marketplace) · R2 เมื่อจะมี API มากกว่า 1 ตัว
7. review อิสระของ branch นี้
