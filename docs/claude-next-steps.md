# ส่งต่องาน Motorcycle ให้ Claude Code — บันทึกจาก Friday

> สำหรับ Claude Code ที่จะรับช่วงต่อ: อ่านเอกสารนี้และตรวจสถานะจริงก่อนเริ่มงาน ห้ามสรุปจากชื่อ branch หรือผลทดสอบเก่าเพียงอย่างเดียว
> บันทึกนี้คือ handoff ตามคำขอ Zo ไม่ใช่คำสั่งเริ่ม worker ใหม่ ไม่อนุญาต push/merge/deploy หรือแตะ Friday Manage เพิ่ม

## 1. ข้อห้ามสูงสุดของเจ้าของ

**Zo ย้ำว่า Motorcycle ห้ามกระทบ project Friday Manage ทั้งข้อมูลและ availability**

- ห้ามแก้ repo, configuration, DB, cache, uploads, secrets, backups, services หรือ network ของ Friday Manage
- ห้าม restart/cleanup/prune บริการร่วม ห้าม down -v หรือ restore ทับข้อมูลเดิม
- ห้ามเขียน/reload Caddy ที่ใช้ร่วมกัน หรือทำคำสั่ง SSH/deploy/migrate บน VPS จนกว่าจะได้รับอนุมัติขอบเขตเฉพาะจาก Zo
- งานปัจจุบันทำในเครื่อง Mac ฝั่ง Motorcycle เท่านั้น; การมี deploy.sh อยู่ใน source ไม่ได้อนุญาตให้รัน
- อ่าน `.claude/rules/vps-system-isolation.md` ประกอบ ตัวเลขและผลตรวจในนั้นเป็นประวัติ ไม่ใช่หลักฐานสถานะ host ปัจจุบัน
- ไม่ใช้ข้อมูลร้านจริงหรือฐานข้อมูล Friday สำหรับ QA; ห้ามอ่านหรือคัดลอก secrets มาในแชต/log

## 2. ทิศทางธุรกิจที่ตกลงแล้ว — อย่าถามใหม่หรือเปลี่ยนเอง

อ้างอิง `docs/adr/0002-business-model-owner-control.md`

- กลุ่มเป้าหมาย: ร้านเช่ารถที่มีพนักงาน เจ้าของต้องคุมรถ เงินสด และพาสปอร์ตแม้ไม่อยู่ร้าน
- เก็บจากร้าน **6 บาทต่อรถหนึ่งคันที่ปล่อยออกจริง** ไม่ใช่ต่อวันและไม่ใช่รายเดือน
- ต่อเวลา/ยกเลิกก่อนปล่อย/ยกเลิกที่เข้าเกณฑ์ 15 นาที ไม่คิดค่าบริการตามกฎที่ยอมรับไว้
- แกน App: ปล่อยรถ+รูป+มัดจำ → รับคืน+บิล → ปิดกะ → นับรถ → หน้าจอเจ้าของ
- แกน Ops: ดูแลร้าน → ออกบิลค่าระบบรายเดือน → ตรวจชำระ PromptPay → support/ความปลอดภัย/กู้ระบบ
- Marketplace, หน้าจองสาธารณะ และ WhatsApp API ยังเลื่อนไปก่อน เก็บโค้ดเดิมไม่เท่ากับอนุมัติกลับมาพัฒนา
- ทุกหน้าหรือ interaction ใหม่ต้องมี mock + story ตาม CLAUDE.md ก่อน implementation; รักษาธีมเดิม

## 3. สถานะ Git ที่ Friday ตรวจล่าสุด 2026-11-22

- Remote `main`: `4326e76149326471012c76ed918abdd81226be33`; ไม่มี PR เปิดขณะตรวจ
- `/Users/mickitang/Documents/Project-Me/Motocycle`: branch `owner-control`, commit `7994d82` — checkout หลักเดิม ไม่ใช่ชุดรวมล่าสุด
- `/Users/mickitang/Documents/Project-Me/Motocycle-readiness`: branch `fix/moto-readiness-audit`, commit `ef8e9c2`; มี `apps/web/next-env.d.ts` เปลี่ยนเดิม ห้ามลบทิ้ง/restore โดยไม่ตรวจที่มา
- `/Users/mickitang/Documents/Project-Me/Motocycle-integration`: branch `integrate/moto-owner-readiness`, commit **`78adaa1a994cdfa8110ae2d03bf0156609efed6c`** — รวมสองชุดแล้ว, working tree สะอาด ณ จบ P01
- **worktree สำหรับรับช่วง P02:** `/Users/mickitang/Documents/Project-Me/Motocycle-shop-readiness`, branch **`feat/moto-shop-readiness`**, HEAD `78adaa1`
- ใน P02 มี `docs/p02-shop-readiness.md` และ `docs/p02-verification.md` ที่ยังไม่ commit รวมทั้งบันทึกส่งต่องานนี้/ไฟล์ชี้ทางที่ Friday เพิ่มภายหลัง อย่า reset หรือทำหาย
- P01 ยังไม่ได้ push/รวมเข้า remote main/deploy อย่าเริ่ม P02 จาก remote main เก่าและทำ fixes ของ P01 หาย
- ยังไม่ควรทำ Git workflow เปลี่ยนสาขาใน checkout หลักเดิม ให้ตรวจและทำใน worktree P02 เท่านั้น

## 4. สิ่งที่ทำเสร็จแล้ว — ไม่ต้องเขียนใหม่

### P01: รวมฐานโค้ด local

Claude Code ผู้เขียน: session `0cae1754-0f74-4b87-9793-86adbd655cd5` / `claude-opus-5-5` medium สำหรับจุดเสี่ยง
Friday รันทดสอบ; Codex ตรวจอิสระและให้ CLEAN สำหรับ delta หลังแก้ข้อทักท้วง 5 ข้อ

- รวม checkout ใหม่เข้ากับข้อความเหตุผลปุ่ม/validation ของ readiness
- รวม effective-config freezing/hash, network separation และ fail-closed membership checks
- จำกัดสมาชิก moto_internal ให้ตรงรายชื่อ และคืนไฟล์ Caddy เมื่อ validate/reload ล้ม พร้อมรายงาน restore failure
- แก้คู่มือกู้คืน: มี migrations0014–0017, ห้ามย้อนแค่ TAG; ต้องพิสูจน์ image/schema compatibility และใช้ approved frozen config + hash ก่อน mutation

ผลสดของ P01:
- Safety/guard81/81, web39/39, core32/32
- DB/RLS68/68, API175/175 บน fixture ใหม่
- typecheck ทุก package + API/Web build ผ่าน
- Chrome390/1440:16/16 scoped mixed UI/API assertions
- การทดสอบรูปใช้ไฟล์สังเคราะห์อัปโหลด API ไม่ใช่กล้องจริง; ไม่ใช่ UAT ทั้งระบบ
- ดู `docs/p01-verification.md` และ `docs/release-baseline.md`

### P02: สำรวจ + ตรวจของเดิมบางส่วน ยังไม่ใช่ feature-complete

Claude Code ผู้สำรวจ: session `68de6de5-214b-4742-95d8-f1590dc2841a`, low effort
- บันทึก source inventory ใน `docs/p02-shop-readiness.md`
- Friday ตรวจ API + Chrome ใหม่บน worktree P02; ล่าสุด **20/20 grouped checks** ที่390/1440
- บันทึกขอบเขตจริงใน `docs/p02-verification.md` — ให้ถือเอกสารนี้เป็น checkpoint ปัจจุบัน ส่วน IU/source-only ใน discovery เป็น provenance เดิม
- ยังไม่มีการแก้ application source ของ P02 เพราะยังไม่พบ defect ที่พิสูจน์ในชุดนี้

ตรวจแล้ว: ค่าเริ่มต้นร้าน, save/reload ชื่อ/TZ/เบอร์ผ่าน UI, สร้างราคา/รถ/QR ผ่าน API, QR SVG+PDF, หน้าพนักงาน, MFA-gated invitation, staff pending/owner approval, role denials, cross-shop QR/write denial, revoke session/device

**ห้ามพูดว่าเชิญและอนุมัติเครื่องผ่าน UI ครบแล้ว:** ส่วนนั้นทำ API จริงใน browser contexts; UI ที่ตรวจจริงคือ settings/save/reload, sticker, staff screen และ owner-only route denial

## 5. สิ่งที่ต้องทำต่อทันที — P02 ที่ยังไม่ติดคำตอบธุรกิจ

ทำทีละ coherent slice และเก็บหลักฐาน ห้ามเปลี่ยนสิทธิ์หรือ business rule ให้เทสต์ผ่าน

### P02-A: Browser acceptance ของ setup ปัจจุบันให้ครบ

อ่าน/ทดสอบ exact callers ก่อนแก้:
- `apps/web/src/app/(app)/settings/shop/page.tsx` ↔ `apps/api/src/p2/settings.controller.ts`
- `apps/web/src/app/(app)/settings/assets/page.tsx`, `/fleet`, `/fleet/stickers` ↔ `apps/api/src/rental/assets.controller.ts`
- `apps/web/src/app/(app)/settings/staff/page.tsx`, `apps/web/src/components/totp.tsx`, `/invite/[token]`, `/login` ↔ `apps/api/src/members/members.controller.ts`, `auth/auth.controller.ts`, `auth/totp.controller.ts`

รายการที่ยังต้องตรวจแบบผู้ใช้จริง:
1. สร้างประเภท/ราคาและเพิ่มรถผ่าน **UI** ไม่ใช่แค่ fixture API; validation และผลอ่านกลับ
2. เปิด TOTP/เก็บรหัสสำรองใน flow ทดสอบที่ปลอดภัย → เชิญ staff/manager → เปิด invitation → ตั้งรหัส → รออนุมัติ → owner อนุมัติผ่าน **UI**
3. manager/staff permission matrix: เห็นเมนูอะไร ทำอะไรได้/ไม่ได้ ตามกฎปัจจุบัน รวม revoke/reset/close และข้อห้ามปิด owner ตัวเอง
4. reset-link/closed-account UI และการหมดอายุ/ใช้ invitation ซ้ำ โดยไม่มีข้อมูลจริง
5. เปลี่ยน TZ แล้วพิสูจน์ขอบวันของ today/shift จริง; ปัจจุบันทดสอบเพียง save UTC ไม่ได้ทดสอบ boundary
6. QR rotate: token เก่าใช้ไม่ได้ ใหม่ตรงคัน; แยก PDF/browser print จากการพิมพ์กระดาษ/กล้องจริง
7. หน้าจองต้องไม่เปิดโดยไม่ตั้งใจ; อย่าลบ/เปลี่ยน toggle หรือเพิ่ม booking scope เอง

หากพบ failure ให้แยก harness bug/contract mismatch ออกจาก product defect เปรียบเทียบ baseline78adaa1 เมื่อจำเป็น บันทึก RED → ให้ Claude แก้เฉพาะ defect ใน scope → GREEN → Codex ตรวจอิสระ ไม่ขยายเป็น redesign โดยไม่อนุมัติ

### P02-B: สรุปผลและ scope ช่องว่าง

- อัปเดต current summary โดยไม่เขียนทับประวัติผล failed attempts
- ไม่ต้องรันทั้งระบบใหม่ถ้า source/runtime/input ตรงกันและมีผลที่ใช้ได้; รัน affected gates กับ source ที่ freeze แล้ว
- ยังไม่ปิด P02 ว่า “ร้านเปิดใช้งานได้ครบ” จนเรื่องเปิดร้าน/กู้บัญชีมี policy และ flow ที่อนุมัติพร้อมหลักฐาน

## 6. คำตอบ Zo ที่ยังไม่ได้รับ — ห้ามเดา

Friday ส่งคำถามแล้วแต่หมดเวลารอ **ยังไม่มีคำตอบ ไม่มีตัวเลือกใดถูกอนุมัติ**

### Q1: ใครเปิดร้านใหม่
ตัวเลือกที่เสนอ:
- แพลตฟอร์มเปิดให้ผ่าน Ops แล้วเจ้าของรับลิงก์ตั้งบัญชี (Friday แนะนำสำหรับช่วงเริ่มขาย)
- ร้านสมัครเองผ่านหน้าเว็บ
- รับเฉพาะลิงก์เชิญเปิดร้าน

สถานะจริง: มี `POST /v1/auth/signup` แต่ไม่มีหน้าสมัครเว็บ
ถ้าเลือก Ops provisioning จะทำให้มี prerequisite จาก P07 เข้ามาใน P02 ต้องบันทึก dependency/ขอบเขตใหม่ให้ชัด และออกแบบ privileged provisioning ไม่เอา public signup ไปเรียกแทนโดยไร้ authorization

### Q2: เจ้าของเข้าไม่ได้ทุกเครื่องและรหัสสำรองใช้ไม่ได้
ตัวเลือกที่เสนอ:
- ทีมแพลตฟอร์มตรวจยืนยันตัวตนก่อนกู้ พร้อม audit (Friday แนะนำ)
- เจ้าของกู้ผ่านอีเมลที่ยืนยันไว้ โดยออกแบบ 2FA เพิ่ม
- ออกแบบ co-owner/ผู้กู้คืนและสิทธิ์แยก

ห้ามทำ support reset ที่ bypass MFA หรือให้ platform ดูข้อมูลพาสปอร์ตได้โดยปริยาย ต้องกำหนด proof, ผู้อนุมัติ, expiry/one-time use, session/device revocation และ audit ตามทางที่ Zo เลือก ผ่าน security review ก่อน

**ไม่จำเป็นต้องเปิดคำถามใหม่ว่า manager อนุมัติเครื่องได้ไหม:** คงกฎเดิม owner เท่านั้นจน Zo สั่งเปลี่ยน และค่าผ่อน TOTP ชั่วคราวบน VPS ไม่ใช่นโยบาย production

หลังได้รับคำตอบ: บันทึกถ้อยคำ/ตัวเลือกจริง → ทำ mock+story รวมกับ contract/task scope → ขออนุมัติ UI/scope ที่ยังใหม่ → จึง implementation คำตอบ policy ไม่ใช่คำอนุญาต deploy

## 7. แผนหลัง P02 (อย่าข้ามมาทำพร้อมกัน)

- P03 ปล่อยรถ/รูป/มัดจำ/เน็ตไม่เสถียร: retry, สองเครื่องแย่งรถ, ภาพค้าง, feeไม่ซ้ำ
- P04 รับคืน/บิล/คืนมัดจำ: ยอดและ availability ตรงทุกหน้า; เวลาจ่ายของลูกค้าโรงแรม/คนนอกยังต้องสรุปถ้ากระทบ behavior
- P05 ปิดกะ/นับรถ/owner dashboard: เดินหนึ่งวันครบและสืบที่มาของความต่างได้
- P06 แจ้งเตือนเจ้าของจริง: channel ที่อนุมัติ, retry/dedupe/failed-delivery trail
- P07 Ops registry/roles/support: แยก platform authority จาก tenant owner; auditทุก privileged action
- P08 บิลค่าระบบรายเดือน: immutable snapshot/idempotent close/reconcile usage; แยกจากบิลค่าเช่าของร้าน
- P09 PromptPay/ยอดค้าง: ตรวจเงินจริงก่อน mark paid; ห้ามเชื่อสลิปหรือ auto-lock ร้านเองโดยไม่มี policy
- P10 safe release/backup/isolated restore; P11 security/observability/pilot — งาน host ต้องขออนุมัติเฉพาะ และห้ามกระทบ Friday

แผนเต็ม: `/Users/mickitang/.hermes/plans/2026-11-22_162635-motorcycle-app-ops.md`

## 8. เครื่องมือ/หลักฐาน/รูปแบบส่งมอบ

- Zo เลือก **Claude Code เป็น Dev**, **Codex เป็น independent reviewer**; อย่าแทน Dev ด้วย Hermes subagent เงียบ ๆ
- ใช้ subscription เดิม ไม่สลับ API billing หรือบริการเสียเงินเอง
- Claude model `claude-opus-5-5`: low สำหรับงานทั่วไป, mediumเฉพาะ auth/RLS/เงิน/concurrency; Codex `gpt-6.1-sol` medium review ตามความเสี่ยง; ตรวจ CLI/auth/quota สดก่อนงานยาว
- ทำ worktree เดียวต่อ slice; ติดตั้ง dependencies privateตาม lock ห้ามใช้ writable node_modules จาก checkoutอื่น
- Freeze sourceก่อน host tests/review; เปลี่ยน sourceแล้วต้องทบทวนว่าหลักฐานใดใช้ไม่ได้
- `pnpm typecheck`, web/core tests, API/DB testsบน fixtureที่พิสูจน์ตัวตน, API/Web build และ browserตามขอบเขต ต้องมี exit code/log/count จริง
- รายงานเป็นไทย: กำลังทำ/หยุด/ติดอะไร, source/commit, test+review, local/push/merge/deploy แยกกัน ห้ามรายงาน “เสร็จ” จากแค่ process exit0

ไฟล์ภายนอก repo ที่ใช้รับช่วงได้:
- `/Users/mickitang/Documents/Project-Me/moto-p02-browser.mjs` + `moto-p02-browser-runner.py` — harnessของFriday, ต้องอ่านก่อนรัน ไม่ใช่ suiteทางการ
- `/Users/mickitang/Documents/Project-Me/moto-p02-verification/browser-attempt-4/` — ผลล่าสุด20/20, log, screenshot, PDF; attempt3เป็น harness contract mismatchที่เก็บไว้
- `/Users/mickitang/Documents/Project-Me/moto-p01-verification/` — source map/log/DB/API/browser P01
- `moto-p01-codex-review.txt`, `moto-p01-codex-delta-review.txt` ในโฟลเดอร์ Project-Me

ข้อควรระวัง runner: Docker Desktop `--internal` เคยไม่ publishพอร์ตให้host; ใช้ bridgeเฉพาะ+loopbackportsและตรวจจริงก่อนmigration ทุก `/api` ต้องชี้ API/DB/cache fixture ที่ตรวจแล้ว ไม่ปล่อย Next build fallbackไปdev4100; ตั้ง scratchที่profilefriday ไม่ใช้ system temp; cleanupเฉพาะlabel+ชื่อfixtureที่ตัวเองสร้าง ห้ามล้างทั้งDocker

**สถานะขณะเขียนบันทึก: ไม่มี worker/test serviceรันค้าง งาน P02ที่เหลือไม่ได้เริ่มเองจากเอกสารนี้ ให้ Claude ตรวจสถานะสดและทำเฉพาะขอบเขตที่ Zo สั่งต่อ**
