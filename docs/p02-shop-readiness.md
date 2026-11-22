# P02 · ความพร้อมเปิดร้านใหม่

## สรุปปัจจุบัน (ฉบับเดียวที่ใช้อ้างอิง · 2026-11-23 หลัง Friday re-review)

**นโยบาย:** Zo เลือกให้ร้านสมัครเองผ่านหน้าเว็บ (BIZ 1) · หน้าสมัครไม่บอกค่าบริการ (บอกที่ landing page) · ถ้าคำขอก่อนหน้าสร้างร้านแล้วแต่กู้จากหน้าสมัครไม่ได้ → ไปเข้าระบบ ไม่สมัครร้านใหม่จากหน้านั้น (Zo เลือก) · mock ที่อนุมัติอยู่บน canvas หน้า "ฉบับล่าสุด" หัวข้อ 10 (`NSignupMobile`, `NSignupMobileError`, `NSignupWeb`, `NFirstHome`, `NOwner2FA`, `NSignupUncertain`, `NSignupUnrecoverable`)

**ทำแล้วในโค้ด (branch `feat/moto-shop-readiness` · commit ในเครื่องเท่านั้น ยังไม่ push/merge/deploy):**

- `/signup` + ลิงก์จาก `/login` · การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" 5 ขั้น (`GET /v1/owner/setup` · เจ้าของเท่านั้น · ไม่แสดงเมื่อร้านเคยปล่อยรถแล้ว) · บรรทัดเตือน 2 ชั้นในหน้าตาเจ้าของร้าน
- กฎรหัสผ่าน: ตัดเหลือ a-z0-9 ทั้งรหัสและชื่อก่อนเทียบ (API + เว็บ)
- **วงจรรหัสคำขอสมัคร (migration 0020–0021):** หน้าสมัครสุ่มรหัส 256 บิตต่อการกดสร้างหนึ่งครั้ง (อยู่ในหน่วยความจำเท่านั้น) · ตาราง `signup_attempts` เก็บ sha256 สถานะ created/abandoned (แอปไม่มีสิทธิ์ตาราง) · `create_org` จองรหัสเป็นคำสั่งแรก · `POST /v1/auth/signup/resolve` ตอบได้แน่นอนเสมอ: รอคำขอเดิมที่ยังทำงานอยู่ให้จบ แล้วตอบ `not_created` (ปักไว้ คำขอเดิมสร้างทีหลังไม่ได้) / `ok` (กู้แล้ว) / `409 signup_attempt_unrecoverable` (สร้างแล้วแต่กู้ไม่ได้ พร้อมชื่อย่อร้าน/ชื่อผู้ใช้เดิม) · โควตาแยกจากการสมัคร (30/10 นาที/IP + 10/10 นาที/รหัสคำขอ)
- **หน้าเว็บ:** มีคำขอที่ไม่รู้ผล → ถามผลก่อนทุกครั้ง · ลืมได้เมื่อ server ตัดสินแล้วเท่านั้น (400, 409 ชื่อซ้ำ) · เน็ตขาด/คำตอบไม่ครบ/5xx/429 ยังจำคำขอไว้ · `lib/api` แยก `response_incomplete` ไม่เข้าคิวออฟไลน์ ไม่ส่งซ้ำเอง · รหัสเครื่องของการสมัครทำด้วย HMAC กุญแจฝั่ง server และส่ง cookie เฉพาะเมื่อสำเร็จ
- **กู้แบบ atomic (migration 0022):** `auth.signup_recovery_claim` ล็อกแถว users ของเจ้าของแล้วตรวจใหม่ภายใต้ lock (ยังไม่เปิด 2 ชั้น · hash รหัสผ่านยังเป็นตัวที่ตรวจผ่าน · บัญชี/สมาชิก/ร้านยังใช้งาน · ภายใน 30 นาที) ในธุรกรรมเดียวกับอนุมัติเครื่อง + ออก session + audit (`auth.signup_recovered` risky) · `totp_check` ตอนเปิด 2 ชั้นล็อกแถวเดียวกันก่อน → จุดตัดสินลำดับเดียว ไม่มีการตรวจที่ค้าง
- ไม่ได้ผ่อน `OWNER_TOTP_REQUIRED`, การอนุมัติเครื่อง, RLS หรือเพดานสมัคร (5 ครั้ง/ชม./IP)
- **Friday round 3:** หน้าเว็บยอมรับผลถามผลเฉพาะ `{status:'ok'}` / `{status:'not_created'}` ที่ตรวจตอนรันจริง · body ว่าง/`{}`/status แปลกหรือผิดรูป = ยังไม่รู้ผล จำคำขอเดิม ไม่สมัครใหม่ · migration 0020 ย้ายรหัสคำขอของร้านจากกลไก 0018–0019 (hash, ร้าน, เจ้าของคนแรก, เวลาสร้างเดิม) ลง `signup_attempts` ก่อนลบคอลัมน์ — **แก้ไฟล์ 0020 ที่มีอยู่ ตามข้อยกเว้นที่ Zo อนุมัติ 2026-11-23** เพราะยังไม่เคยรันบนฐานข้อมูลที่ยังอยู่ (0018–0022 อยู่แค่ใน branch ในเครื่อง · rental-dev = 0017, moto-audit = 0013 ตรวจแบบอ่านอย่างเดียว · image deploy ล่าสุด build 2026-11-22 12:26 ก่อน 0018 · VPS ไม่ได้ตรวจตรง) · ฐานข้อมูลใดที่เคยรัน 0020 ฉบับก่อนแก้ (มีแค่ fixture ที่ลบแล้ว) ไม่มีข้อมูลให้ย้ายแล้ว ต้องอาศัย backup

**ผลตรวจล่าสุด (fixture Postgres/Valkey ใหม่แยกเฉพาะงาน · หลักฐาน `/Users/mickitang/Documents/Project-Me/Motocycle-review-evidence/20261123-claude-round3-fixes/`):** web 98/98 · core 32/32 · DB/RLS 80/80 · API 207/207 (+ เทสต์อัปเกรด 5 เคส ข้ามในฐานข้อมูลใหม่ รันใน fixture อัปเกรด) · typecheck + build API/Web ผ่าน · Chrome: ชุดสมัคร/การ์ด/เตือน 2 ชั้น 24/24 (390/1440) + ชุดกู้การสมัคร 10/10 · **อัปเกรดจริงจาก 0019 ที่มีร้าน** (สมัครผ่าน API ของ 89d09fe ด้วยรหัสคำขอที่รู้ค่า → migrate ต่อ → ถามผลผ่าน API ใหม่): 5/5 — ร้านภายใน 30 นาทีกู้ได้ · ร้านเกินเวลา/ไม่มีเจ้าของตอบ "สร้างแล้วแต่กู้ไม่ได้" · เวลาสร้างเดิมคงไว้ · ลำดับเหตุการณ์แบบกำหนดได้ของรอบก่อนยังผ่าน (คำขอแรกยังไม่ commit, commit/rollback ระหว่างถามผล, เปิด 2 ชั้นแทรกการกู้ทั้งสองทิศ, เปลี่ยนรหัสผ่าน/ปิดบัญชีระหว่างกู้)

**ยังไม่ครบ / NOT_RUN:** A1–A15 ยังไม่ผ่านครบทุกข้อในเบราว์เซอร์ (ผลข้างบนครอบคลุมเฉพาะสมัครร้าน การ์ด และการกู้การสมัคร) · เชิญ/อนุมัติเครื่อง/ตั้งรหัสใหม่ผ่าน UI ทุกฟอร์ม · ขอบวันเมื่อเปลี่ยนเขตเวลา · กล้อง/เครื่องพิมพ์จริง · เครือข่ายมือถือจริง (จำลองด้วย Playwright route) · ปิดแท็บ/รีเฟรชระหว่างไม่รู้ผลแล้วถามผลไม่ได้ (ตั้งใจ: รหัสคำขออยู่ในหน่วยความจำเท่านั้น) · แถว signup_attempts ยังไม่มีงานล้าง (เก็บแค่ hash) · TOCTOU แบบเดียวกันในการเข้าระบบปกติเมื่อ `OWNER_TOTP_REQUIRED=false` ไม่อยู่ในขอบเขตรอบนี้

**รอ Zo ตัดสินใจ:** BIZ 2 ทางกู้บัญชีเจ้าของ — เจ้าของที่ "สร้างแล้วแต่กู้ไม่ได้" และยังไม่เปิด 2 ชั้น จะเข้าระบบจากเครื่องใหม่ไม่ได้เมื่อบังคับ 2 ชั้น · เอกสารข้อกำหนดการใช้งาน/PDPA ให้ติ๊กตอนสมัคร

> **[historical] สถานะที่ commit 89d09fe (ก่อน Friday re-review):** เก็บ hash ที่ `orgs.signup_attempt_hash` (0018–0019) และใช้ `POST /v1/auth/signup/resume` ซึ่งตอบ 404 รวมทุกกรณี — Friday re-review พบว่าแยก "ยังไม่ commit / หมดเวลา / กู้ไม่ผ่าน" ออกจาก "ไม่ได้สร้าง" ไม่ได้ และตรวจ 2 ชั้นนอกธุรกรรม · ผลตรวจตอนนั้น web 88/88 · DB/RLS 76/76 · API 197/197 · Chrome 24/24 + 7/7 (หลักฐาน `/Users/mickitang/Documents/Project-Me/Motocycle-review-evidence/20261123-claude-signup-recovery/`)

---

## ประวัติ (historical checkpoints · เก็บเป็นหลักฐาน ไม่ใช่สถานะปัจจุบัน)

> **[historical] อัปเดต 2026-11-22 (Claude Code):** Zo ตอบ BIZ 1 แล้ว = **ร้านสมัครเองผ่านหน้าเว็บ** และอนุมัติ mock + story (canvas หน้า "ฉบับล่าสุด" หัวข้อ 10 · Step 2) · Zo สั่งเพิ่ม: หน้าสมัครไม่ต้องบอกค่าบริการ เพราะบอกที่ landing page แล้ว
> ทำแล้ว (ยังไม่ commit/push/deploy): หน้า `/signup` (ใช้ `POST /v1/auth/signup` เดิม ไม่แก้ API/DB) · ลิงก์ "สมัครร้านใหม่" ที่ `/login` · การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" 5 ขั้นบนหน้าหลัก (เจ้าของเท่านั้น ติ๊กจากข้อมูลจริง) · แก้ `passwordChecks` ที่ถือว่าค่าที่ตัดแล้วว่างอยู่ในรหัสเสมอ
> ผลตรวจ: web 65/65 · core 32/32 · DB/RLS 68/68 · API 175/175 (fixture ใหม่ `moto-p02signup-*` ลบแล้ว) · typecheck + build API/Web ผ่าน · Chrome 390/1440 22/22
> ยังค้าง: BIZ 2 (กู้บัญชีเจ้าของ) ยังไม่มีคำตอบ · ยังไม่มีเอกสารข้อกำหนดการใช้งาน/PDPA ให้ติ๊กยอมรับตอนสมัคร
> **รอบแก้หลังตรวจโค้ด (Zo สั่ง "แก้ทั้งหมดตามที่แนะนำ"):** `GET /v1/owner/setup` (เจ้าของเท่านั้น) รวมข้อมูลการ์ดในคำขอเดียว · การ์ดเลิกแสดงถาวรเมื่อร้านเคยปล่อยรถแล้ว · กดสร้างซ้ำหลังเน็ตหลุดแล้วเจอชื่อซ้ำ → บอกให้เข้าระบบแทน · แถบแดงหายเมื่อแก้ช่อง · การ์ดโหลดใหม่เมื่อกลับมาที่แท็บ — web 68/68 · core 32/32 · DB/RLS 68/68 · API 178/178 · typecheck + build ผ่าน · Chrome 22/22
> Zo อนุมัติ mock `NOwner2FA` แล้ว: บรรทัดเตือน "ยังไม่เปิดยืนยันตัวตน 2 ชั้น" ในกล่อง ต้องดู ของหน้าตาเจ้าของร้าน (เจ้าของเท่านั้น) — web 71/71 · Chrome 24/24 · commit ในเครื่อง `b43a500` + `6d521f2` (ยังไม่ push/deploy)
> แก้ช่องโหว่รหัสผ่าน (Zo สั่ง): ตัดเหลือ a-z0-9 ทั้งรหัสและชื่อก่อนเทียบ ทั้ง API และหน้าเว็บ (`ton.sairee99` มี `ton.sairee` → ปฏิเสธ) ใช้กับสมัครร้านและตั้งรหัสจากลิงก์เชิญ/ลิงก์ตั้งใหม่ — web 73/73 · core 32/32 · DB/RLS 68/68 · API 186/186 · typecheck + build ผ่าน · Chrome 24/24 · commit `861ad24`

> **[historical] Checkpoint ของ Friday ก่อนมีการแก้โค้ด (2026-11-22 · ไม่ใช่สถานะปัจจุบัน):** มีผลตรวจ runtime เพิ่มแล้วใน [p02-verification.md](p02-verification.md): 20/20 grouped checks บนมือถือ/desktop เฉพาะขอบเขตที่ระบุ ไม่ใช่ A1–A15 ครบทั้งหมด ข้อความ IU/source-only ด้านล่างเป็นผล discovery เดิม เก็บเป็น provenance; ณ ตอนนั้นยังไม่มีการแก้โค้ดแอป และยังรอการตัดสินใจเรื่องเปิดร้าน/กู้บัญชีเจ้าของ (เรื่องเปิดร้านตัดสินแล้ว ดูสรุปปัจจุบันด้านบน)

### Discovery เดิม (historical · 2026-11-22)

สถานะ ณ ตอนนั้น: discovery เท่านั้น · 2026-11-22 · branch `feat/moto-shop-readiness` (base 78adaa1 = P01 merge ในเครื่อง **ยังไม่ push/ไม่อยู่บน remote main 4326e76/ไม่ deploy**)
ที่มา: อ่านโค้ดอย่างเดียว ยังไม่ได้รันอะไรเลย ทุกข้อจึง **ยังไม่ใช่ runtime PASS** · ไม่ได้แก้โค้ดหรือเทสต์ · ไม่มีการตัดสินใจแทน Zo
ขอบเขตที่ต้องคงไว้: คิด 6 บาท/คันที่ปล่อย (ADR 0002) · Marketplace, `/book`, WhatsApp เลื่อนไปก่อน

เป้าหมาย: ร้านใหม่ที่แยกขาดจากร้านอื่น ตั้งกฎร้าน/เขตเวลา/ราคา เพิ่มรถพร้อม QR เชิญพนักงาน อนุมัติเครื่อง บังคับบทบาท และให้เจ้าของเข้าถึง/กู้บัญชีได้ จนใช้ร้านได้โดยไม่ต้องใช้ SQL ของ dev

ป้ายจัดประเภท: **IU** = ทำแล้วแต่ยังไม่ได้ตรวจตอนรันจริง · **DEF** = defect ที่ยืนยันจากซอร์ส · **PROP** = ความสามารถที่เสนอ · **BIZ** = เรื่องธุรกิจที่ยังไม่ตัดสิน

---

## 1. รายการที่มีอยู่

### 1.1 สมัครร้าน (signup)
| ส่วน | ที่อยู่ | หมายเหตุ |
|---|---|---|
| API | `POST /v1/auth/signup` · `apps/api/src/auth/auth.controller.ts:112` → `AuthService.signup` `apps/api/src/auth/auth.service.ts:169` → `auth.create_org(...)` `packages/db/migrations/0001_security.sql:259` | ฟิลด์: shopName 2–80, slug `^[a-z0-9][a-z0-9-]{1,40}$`, username (ต้องมีตัวอักษร 3–32), displayName, phone (ไม่บังคับ), password (`password-policy.ts` + ห้ามมี username/phone/slug) · จำกัด 5 ครั้ง/IP/ชม. · 409 `slug_taken`/`username_taken`/`phone_taken` |
| สิ่งที่ถูกสร้าง | org + `org_settings` (ค่าเริ่มต้น) + สาขาแรก (ชื่อเดียวกับร้าน) + owner membership + เครื่องแรกที่อนุมัติให้เลย (`self_approve`) + session | เขตเวลาเริ่มต้น `Asia/Bangkok` (`0000_init.sql:94`) · `public_booking_enabled` ร้านใหม่ = false (`0009`) |
| หน้าเว็บ | **ไม่มี** ใน `apps/web/src` ไม่มีหน้า/ลิงก์/การเรียก `signup` · หน้า login (`apps/web/src/app/login/page.tsx`) ไม่มีปุ่มสมัคร | ข้อความใน `lib/messages.ts:17` (`slug_taken`) มีอยู่ แต่ไม่มีหน้าที่เรียกใช้ |
| เทสต์ | `apps/api/test/auth.e2e.test.ts:57,82,90` (สมัคร·slug ซ้ำ·รหัสอ่อน) | |

จัดประเภท: API = **IU** · การไม่มีหน้าเว็บ = **BIZ** (ใครเป็นคนเปิดร้าน: ร้านสมัครเอง หรือแพลตฟอร์มเปิดให้) — ไม่ถือเป็น defect และเอกสารนี้ไม่ได้กำหนดนโยบายการสมัครแบบสาธารณะ
ผล: ถ้าไม่มีหน้าเว็บ "ร้านใหม่โดยไม่ใช้ SQL" ยังทำได้ผ่าน HTTP ตรง (curl) ซึ่งเป็นเครื่องมือของ dev → ต้องให้ Zo ตัดสิน

### 1.2 เข้าระบบ / อุปกรณ์ / ยืนยันตัวตน 2 ชั้น
| ส่วน | ที่อยู่ |
|---|---|
| Login | `POST /v1/auth/login` (`auth.controller.ts:64`, `auth.service.ts:49`) · จำกัด 30/IP, 10/ชื่อผู้ใช้ ต่อ 15 นาที · ล็อกหลังผิดหลายครั้ง แต่เครื่องที่อนุมัติแล้วยังเข้าได้ · หลายร้าน → `choose_org` |
| โหมดเครื่องของเจ้าของ | `auth.service.ts:86`: ไม่ใช่ owner → `request` (รออนุมัติ) · owner เปิด TOTP → `totp` · ไม่เปิด + `OWNER_TOTP_REQUIRED=true` → `refuse` · ไม่เปิด + false → `self_approve` (บันทึก risky) |
| รออนุมัติ | `GET /v1/auth/pending` (cookie `rp`, ถามซ้ำทุก 3 วิ ตั๋วใช้ครั้งเดียว) · หน้า `PendingDevice` ใน `login/page.tsx:214` |
| TOTP | `apps/api/src/auth/totp.controller.ts` (`/v1/auth/2fa` GET, setup, enable, verify, backup-codes, disable) · `POST /v1/auth/login/totp` · UI `apps/web/src/components/totp.tsx` (`TwoFactorCard`, `useTotpPrompt`) แสดงที่ `settings/staff` |
| งานที่ต้องมี TOTP ล่าสุด (15 นาที) | เชิญ, ลิงก์ตั้งรหัสใหม่, อนุมัติเครื่อง (`totp.requireRecent`, `members.controller.ts:52,63,236`) · ยังไม่เปิด → 403 `totp_setup_required` (มีข้อความภาษาไทย `messages.ts:32`) |
| เทสต์ | `auth.e2e.test.ts:75–185,191–226` · `fixes-2fa.e2e.test.ts` · `owner-totp-override.e2e.test.ts` · `fixes-auth.e2e.test.ts` |

จัดประเภท: **IU** ทั้งหมด

### 1.3 พนักงานและเครื่อง — `/settings/staff`
หน้า: `apps/web/src/app/(app)/settings/staff/page.tsx` · API: `apps/api/src/members/members.controller.ts`

| การกระทำ | Endpoint | บทบาท | TOTP | audit |
|---|---|---|---|---|
| เชิญ (manager/staff เท่านั้น, ลิงก์ 24 ชม.) | `POST /v1/invitations` | owner | ✔ | `invitation.created` |
| เปิดลิงก์ / ตั้งรหัส | `GET /v1/invitations/:token` · `POST …/accept` (หน้า `apps/web/src/app/invite/[token]/page.tsx`) | ไม่ต้องเข้าระบบ · จำกัดตาม IP | – | (ผ่าน `auth.accept_invitation`) |
| ยกเลิกลิงก์ | `POST /v1/invitations/:id/revoke` | owner | – | ✔ |
| ลิงก์ตั้งรหัสใหม่ | `POST /v1/members/:userId/reset-link` | owner | ✔ | ✔ |
| ปิดบัญชี (ปิดตัวเองไม่ได้, ตัด session) | `POST /v1/members/:userId/close` | owner | – | ✔ |
| ออกจากทุกเครื่อง | `POST /v1/members/:userId/sign-out-everywhere` | owner หรือตัวเอง | – | ✔ |
| รายการเครื่อง | `GET /v1/devices` | owner, manager | – | – |
| อนุมัติ (ต้องพิมพ์รหัส 4 ตัวให้ตรง) | `POST /v1/devices/:id/approve` | owner | ✔ | ✔ |
| ตัดสิทธิ์เครื่อง (ตัด session ของเครื่องนั้น) | `POST /v1/devices/:id/revoke` | owner | – | risky |

เทสต์: `auth.e2e.test.ts:98–185` (เชิญ → ตั้งรหัส → รออนุมัติ → staff อนุมัติไม่ได้ → อนุมัติด้วยรหัส → revoke หลุดทันที → reset → close) — จัดประเภท **IU**
ข้อสังเกต (ไม่ใช่ defect): manager เห็นรายการเครื่องแต่อนุมัติไม่ได้ · เชิญ owner คนที่สองไม่ได้ (`role: manager|staff`) → ดู 2.2

### 1.4 กฎร้าน / ข้อมูลร้าน — `/settings/shop`
หน้า: `apps/web/src/app/(app)/settings/shop/page.tsx` · API: `apps/api/src/p2/settings.controller.ts`

| ส่วน | Endpoint | บทบาท | ตรวจข้อมูล |
|---|---|---|---|
| อ่าน | `GET /v1/settings` | ทุกคน (รายชื่อพนักงานเฉพาะ owner/manager) | – |
| ชื่อร้าน + เขตเวลา | `PATCH /v1/orgs/current` | owner | name 2–80 · timezone ต้องผ่าน `Intl.DateTimeFormat` · audit `org.updated` |
| กฎ: เวลาผ่อนผันคืนช้า, คิดครึ่งวันถึงนาทีที่, จำนวนวันเช่าสูงสุด, มัดจำคนนอกโรงแรม, เพดานส่วนลดพนักงาน, วันเก็บเอกสาร, ล็อกจอเมื่อไม่ใช้, เปิดหน้าจอง, เบอร์ WhatsApp/โทร | `PATCH /v1/settings` | owner | ช่วงตัวเลขใน zod · `half_day_before_grace` · CHECK ในฐานข้อมูล · เพิ่มเพดาน = risky audit |
| เพดานส่วนลดรายคน | `PATCH /v1/members/:userId/discount-limit` | owner | risky เมื่อเพิ่ม |

สกุลเงิน/slug แสดงอย่างเดียว แก้ไม่ได้ · สวิตช์ "เปิดหน้าจอง" ยังอยู่ใน API (ADR 0002 ซ่อนเมนูจองไว้) → ต้องยืนยันว่าหน้า shop ไม่ได้ทำให้ร้านใหม่เปิด `/book` โดยไม่ตั้งใจ (ตรวจตอนรันจริง)
เทสต์: `apps/api/test/p2.e2e.test.ts` (settings/role) · ข้อมูลข้ามร้าน `packages/db/test/rls.test.ts` — **IU**
ช่องว่างการทดสอบ: ไม่พบเทสต์ที่ชี้ว่าเปลี่ยน timezone แล้ว "วันนี้"/การปิดยอดเปลี่ยนตาม (`0009_security_hardening.sql:131` ใช้ `orgs.timezone`) → เทสต์ตอนรันจริง

### 1.5 ประเภทรถและราคา — `/settings/assets`
หน้า: `apps/web/src/app/(app)/settings/assets/page.tsx` · API: `apps/api/src/rental/assets.controller.ts`
- `POST /v1/asset-types` (owner/manager): name, tracking `unit|quantity`, codePrefix `^[A-Z0-9]{1,4}-?$`, `pricePerDay` (สตางค์), deposit
- `PATCH /v1/asset-types/:id` (owner/manager): ราคา/มัดจำ/ชื่อ/archive · audit `asset_type.price_changed`
- ไซส์/สต็อก: `POST …/variants`, `PATCH /v1/asset-variants/:id`, ปรับยอด · รอบเซอร์วิส `PATCH …/service-interval`
- ราคาเป็นต่อวันอย่างเดียว (ต่อประเภท, ต่อคันแทนได้) — ถ้าต้องการราคาตามช่วง/ชั่วโมง = **PROP/BIZ** (ไม่เสนอในรอบนี้)
- เทสต์: `rental.e2e.test.ts:44` (staff สร้างประเภทไม่ได้) · `photos-qr.e2e.test.ts` · `packages/core/test/pricing.test.ts` — **IU**

### 1.6 รถรายคัน + QR — `/fleet`, `/fleet/stickers`
- `POST /v1/assets` (owner/manager) · `PATCH /v1/assets/:id` (ไม่มี `@Roles` ใน controller **แต่** trigger `app.assets_staff_guard` ใน `packages/db/migrations/0013_photos_qr.sql:85` กันไม่ให้ staff แก้ประเภท/รหัส/สถานะ/ราคา/ทะเบียน/รุ่น/สี/สาขา/รูป/QR → `forbidden_field`; staff แก้เลขไมล์/หมายเหตุได้) · เทสต์ `rental.e2e.test.ts:45` คาด 403 → **ไม่ใช่ defect**, IU
- เปลี่ยนสถานะเมื่อมีสัญญา/การจอง: 409 `asset_in_use`/`asset_booked` (`fixes-logic.e2e.test.ts:206–216`)
- QR: `GET /v1/assets/by-qr/:token` (ร้านอื่น → 404 ใต้ RLS) · `POST /v1/assets/:id/qr-token/rotate` (owner/manager, ไม่เก็บ token ใน audit) · สแกนสาธารณะ `apps/web/src/app/q/[token]/page.tsx`
- สติกเกอร์: `apps/web/src/app/(app)/fleet/stickers/page.tsx` (อ่าน `/v1/assets` + `/v1/asset-types` แล้วสร้าง QR ในฝั่งเว็บ)
- เทสต์: `photos-qr.e2e.test.ts` · `packages/db/test/photos-qr.test.ts` · `apps/web/test/parse-scan.test.ts` — **IU** · ยังไม่มีเทสต์ว่าพิมพ์สติกเกอร์ได้จริง/สแกนด้วยกล้องได้ (ต้องดูในเบราว์เซอร์)

### 1.7 การกู้บัญชี
| สถานการณ์ | ทางที่มีในซอร์ส | ประเภท |
|---|---|---|
| พนักงานลืมรหัส | เจ้าของออกลิงก์ตั้งรหัสใหม่ (หน้า login เขียนว่า "ขอลิงก์ใหม่จากเจ้าของร้าน") | IU |
| เจ้าของหายมือถือ TOTP | รหัสสำรอง (`backupCode`) ที่หน้า login + สร้างชุดใหม่ได้ | IU |
| เจ้าของคนเดียวลืมรหัส | **ไม่มีทางในแอป** (reset-link ต้องให้ owner ที่เข้าระบบแล้วเป็นคนออก · ไม่มีลืมรหัสด้วยตัวเอง · เชิญ owner คนที่สองไม่ได้) | BIZ / PROP |
| เจ้าของเสียทั้งรหัสสำรองและ TOTP | ไม่มีทาง นอกจากเครื่องที่อนุมัติแล้ว + session ที่ยังอยู่ | BIZ / PROP |

---

## 2. การจัดประเภทรวม

### 2.1 defect ที่ยืนยันจากซอร์ส (DEF)
**ไม่พบในรอบนี้** ข้อที่ดูเหมือน defect ตอนแรก (staff แก้ราคารถผ่าน `PATCH /v1/assets/:id`) มี trigger ในฐานข้อมูลกันไว้และมีเทสต์ครอบแล้ว
ดังนั้นยังไม่มีงานแก้ย่อย · งานแก้จะมาจากผลการทดสอบในเบราว์เซอร์/API ของ parent เมื่อพิสูจน์ได้เท่านั้น

### 2.2 เรื่องธุรกิจที่ยังไม่ตัดสิน (BIZ) — ต้องให้ Zo เลือก ห้ามถือเป็นค่าเริ่มต้น
1. **ใครเปิดร้านใหม่**: ร้านสมัครเองผ่านหน้าเว็บ / แพลตฟอร์มเป็นคนเปิดให้ (มีหน้าแอดมิน หรือใช้เครื่องมือ) / ใช้ลิงก์เชิญเปิดร้าน — ตอนนี้มีแค่ API
2. **กู้บัญชีเจ้าของ**: ช่องทางกู้นอกแอป (แพลตฟอร์มยืนยันตัวตน) หรืออนุญาตให้มี owner คนที่สอง/ผู้กู้คืน
3. **บังคับ TOTP สำหรับเจ้าของ**: ตอนนี้ VPS ทดสอบตั้ง `OWNER_TOTP_REQUIRED=false` (Zo อนุมัติชั่วคราว) → ถ้ารหัสผ่านเจ้าของหลุด คนอื่นอนุมัติเครื่องตัวเองได้ (บันทึก risky) · ต้องกำหนดว่าเปิดเมื่อไรก่อนมีร้านจริงร้านแรก
4. manager ควรอนุมัติเครื่องได้หรือไม่ (ตอนนี้ไม่ได้)

### 2.3 ความสามารถที่เสนอ (PROP) — ทุกข้อต้องมี mock + story ก่อน และไม่ได้อนุมัติไว้
- หน้าสมัครร้าน / ขั้นตอนเริ่มต้นเปิดร้าน (เขตเวลา → ประเภทรถ+ราคา → รถ → สติกเกอร์ → เชิญพนักงาน → เปิด TOTP) — ขึ้นกับ BIZ 1
- รายการ "ร้านพร้อมแล้วหรือยัง" ที่หน้าแรกของเจ้าของ (ยังไม่เปิด TOTP / ยังไม่มีรถ / ยังไม่มีพนักงาน)
- ทางกู้บัญชีเจ้าของ — ขึ้นกับ BIZ 2

---

## 3. สถานการณ์ยอมรับ: ร้านใหม่สังเคราะห์ (ให้ parent รันกับ fixture ในเครื่อง)
ใช้ข้อมูลทดสอบที่สร้างใหม่ทั้งหมด ไม่ใช้ข้อมูล Friday และไม่ใช้ VPS

| # | ขั้น | คาดหวัง |
|---|---|---|
| A1 | `POST /v1/auth/signup` ร้าน A (slug ใหม่) | 201, session owner, เครื่องอนุมัติแล้ว, มี settings+สาขาแรก, TZ `Asia/Bangkok`, หน้าจองปิด |
| A2 | signup ซ้ำ slug / รหัสมีชื่อผู้ใช้ / เกิน 5 ครั้ง/ชม. | 409 `slug_taken` / 400 `weak_password` / 429 |
| A3 | หน้าเว็บ `/settings/shop`: เปลี่ยนชื่อ, TZ, กฎ, เบอร์ | บันทึกได้, มี audit, ตั้งครึ่งวัน < ผ่อนผัน → error ตรงช่อง |
| A4 | `/settings/assets`: สร้างประเภท + ราคา (สตางค์) · `/fleet`: เพิ่ม 2 คัน · `/fleet/stickers`: พิมพ์ | รหัสตาม prefix, QR สแกนแล้วเจอคันนั้น |
| A5 | หมุน QR คันที่ 1 | token เก่า → 404, token ใหม่ใช้ได้ |
| A6 | เชิญก่อนเปิด TOTP | 403 `totp_setup_required` (ข้อความไทยชัด) → เปิด TOTP → เชิญ staff S + manager M ได้ |
| A7 | S ตั้งรหัสจากลิงก์ → login เครื่องใหม่ | 202 `device_pending` + รหัส 4 ตัว, ยังไม่มี session |
| A8 | S/M พยายามอนุมัติ · owner พิมพ์รหัสผิด · owner พิมพ์ถูก | 403 / 400 `approval_code_mismatch` / 204 แล้วเครื่อง S เข้าเอง |
| A9 | บทบาทผิด: S สร้างประเภทรถ, แก้ราคา/สถานะรถ, PATCH settings, หมุน QR, เปิด `/v1/devices` | 403 ทุกข้อ · S แก้เลขไมล์ได้ |
| A10 | revoke เครื่อง S | session หลุดทันที, login ใหม่จากเครื่องเดิม → 403 `device_revoked` |
| A11 | reset-link ของ S | รหัสเก่าใช้ไม่ได้ |
| A12 | close บัญชี M · owner close ตัวเอง | M login → 403 `no_active_membership` / 400 `cannot_close_self` |
| A13 | ข้ามร้าน: signup ร้าน B · owner B เรียก `by-qr` ของ A, `PATCH /v1/assets/:idA`, approve device ของ A, reset-link ผู้ใช้ A | 404/ไม่พบทุกข้อ, ข้อมูล A ไม่เปลี่ยน |
| A14 | owner login เครื่องใหม่: TOTP เปิด → ต้องใส่รหัส 6 หลัก/รหัสสำรอง · env `OWNER_TOTP_REQUIRED=true` + ไม่เปิด TOTP → ปฏิเสธ | ตาม `auth.service.ts:86` |
| A15 | ปล่อยรถ 1 คัน (ต่อจาก P01) | `usage_events` +600 สตางค์, ร้าน B ไม่เห็น |

เทียบผลกับ baseline P01 · อะไรที่ไม่ผ่านให้ส่งกลับมาพร้อม request/response จริง จึงจะเปลี่ยนเป็น DEF และทำงานแก้ย่อย

---

## 4. ความเสี่ยง
- ไม่มีหน้าสมัครร้าน → ทางเดียวที่จะมีร้านใหม่คือเรียก API ตรง (BIZ 1)
- เจ้าของคนเดียวลืมรหัส = ร้านติดอยู่ ต้องมีคนช่วยนอกระบบ (BIZ 2)
- `OWNER_TOTP_REQUIRED=false` บน VPS ทดสอบ ถ้าหลุดไปถึงร้านจริงจะลดความปลอดภัยเครื่อง (BIZ 3) · ห้ามใช้กับ Friday
- สวิตช์หน้าจองยังอยู่ใน `PATCH /v1/settings` ขณะที่ ADR 0002 เลื่อน `/book` ไปก่อน
- เอกสารนี้มาจากการอ่านซอร์ส ไม่มีอะไรผ่านการรันจริง · P01 ยังไม่อยู่บน remote main/ยังไม่ deploy

## 5. เทสต์ที่ต้องรันต่อในเครื่อง (ไม่แตะ VPS/Friday)
1. `pnpm test` + `pnpm typecheck` บน 78adaa1 เป็น baseline
2. สถานการณ์ A1–A15 ผ่าน API กับฐานข้อมูลในเครื่องที่สร้างใหม่
3. เบราว์เซอร์: A3–A8 บนมือถือ + เดสก์ท็อป (ข้อความ error ไทย, รอบถามเครื่องรออนุมัติ, พิมพ์สติกเกอร์/สแกน)
4. เปลี่ยน timezone แล้วตรวจขอบวันของ "วันนี้"/ปิดกะ
5. งาน VPS ใดๆ ต้องทำตาม `.claude/rules/vps-system-isolation.md` และถาม Zo ก่อน
