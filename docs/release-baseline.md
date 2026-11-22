# Release baseline · integrate/moto-owner-readiness (P01)

สถานะ: **ไฟล์ freeze รอ parent รันเทสต์ (GREEN) + delta review** · ยังไม่ได้ commit · ผู้เขียนไม่ได้รันเทสต์เอง (ไม่มี Bash)
ผู้เขียนการรวม: Claude Code (ใช้แค่ Read/Glob/Grep/Edit/Write · ไม่มี Bash) · 2026-11-22

> **ยังไม่ได้รับอนุญาตให้ rollout จริง และยังไม่ได้รับอนุญาตให้เขียน/reload Caddy ที่ใช้ร่วมกับ Friday** · งานนี้คือ source ของ Motocycle ในเครื่องเท่านั้น · ห้ามกระทบ Friday Manage (ข้อมูลและการใช้งาน)

## 0. ประวัติรอบ
| รอบ | สิ่งที่ทำ | ผล (รายงานโดย parent) |
|---|---|---|
| รวม (merge) | แก้ conflict 4 ไฟล์ + baseline นี้ | guard 66/66 · web 39/39 · core 32/32 · typecheck + build API/Web ผ่าน · ไม่มี DB/browser/host test |
| Codex review | 5 ข้อ (หัวข้อ 2.5) | changes required |
| RED | เพิ่ม `infra/vps/test/deploy-safety.test.mjs` (15 เคส) | 7 ผ่าน (control) · 8 ไม่ผ่านตามคาด · ไม่มี mock unexpected |
| แก้ (รอบนี้) | แก้ `deploy.sh` + เอกสาร recovery | **ยังไม่ได้รัน** · คาดว่า 15/15 |

## 1. ข้อมูลตั้งต้น

| รายการ | ค่า |
|---|---|
| worktree | `/Users/mickitang/Documents/Project-Me/Motocycle-integration` |
| branch | `integrate/moto-owner-readiness` |
| HEAD (ours) | `7994d82` Owner control (ADR 0002): release photos, passport deposit, cash shifts, fleet count, owner view, usage billing |
| merge (theirs) | `fix/moto-readiness-audit` @ `ef8e9c2` |
| merge base | `4326e76149326471012c76ed918abdd81226be33` |
| conflict ตั้งต้น (4) | `apps/web/src/app/(app)/checkout/page.tsx` · `infra/vps/README.md` · `infra/vps/compose.yml` · `infra/vps/deploy.sh` |
| สภาพก่อนเริ่ม | worker ก่อนหน้า (Hermes) หยุดแล้ว · parent ยืนยันว่ามี unresolved index 4 รายการ · ไฟล์ทั้ง 4 ยังมี conflict marker ครบทั้งสองฝั่ง (ไม่พบงานแก้ค้างบางส่วน) |

ไฟล์อื่นที่ merge เข้ามาแบบไม่ชน (index สถานะ `A`/`M`) ไม่ได้แก้ในรอบนี้ ยกเว้นรายการในหัวข้อ 3

## 2. การตัดสินใจในการรวม (ต่อไฟล์)

### `apps/web/src/app/(app)/checkout/page.tsx`
- ชน 1 จุด: ปุ่มยืนยันฝั่ง desktop
- **ข้อความปุ่ม = ของ HEAD** `ต่อไป: ถ่ายรูปรถ` (flow ADR 0002: 1/2 ลูกค้า→รถ→วัน/จ่าย→มัดจำ แล้วไปหน้า 2/2 ถ่ายรูป) · ไม่ใช้ `ยืนยันปล่อยเช่า` ของ fix เพราะหน้านี้ไม่ได้ปล่อยรถแล้ว
- **เก็บของ fix:** `aria-describedby="checkout-why"` + ข้อความเหตุผล และ empty state “ไม่มีรถที่ว่างตอนนี้ … ดูสัญญาที่เช่าอยู่และเวลาคืน →” (ส่วนนี้ merge เข้ามาโดยไม่ชน)
- **รวมความหมาย:** เหตุผลเดิมของ fix ไม่รู้จักเงื่อนไขมัดจำ (`depositOk`) ของ HEAD · ถ้าเลือกครบแต่มัดจำไม่ครบจะบอกผิดว่า “เลือกรถ…” → ย้ายเป็นตัวแปร `notReadyReason` ไล่ตามลำดับขั้น: ลูกค้า → ระงับเช่า → รถ/ของ → มัดจำ (พาสปอร์ต: เลข/ชื่อ/ช่องลิ้นชัก · เงินสด: ยอด) · ไม่มีกฎธุรกิจใหม่ (ใช้ `depositOk` เดิม)
- ปุ่มแถบล่างมือถือใส่ `aria-describedby` เดียวกัน (เดิมไม่มี) · ไม่เปลี่ยนหน้าตา/การกด

### `infra/vps/compose.yml`
- ชนเฉพาะคอมเมนต์ · โครงสร้างสองฝั่งเหมือนกัน (`edge` = external `moto_edge` · `internal` · alias `moto-api`/`moto-web`/`moto-postgres`/`moto-valkey` · volume `pgdata`/`valkeydata`/`uploads`)
- รวมคอมเมนต์: เหตุผลที่ alias อย่างเดียวไม่พอ (ของ fix) + ประวัติ 404/Valkey ของ Friday และ override สองไฟล์บนเครื่อง (ของ HEAD) + `check-isolation.sh`
- คอมเมนต์ network `edge`: ใช้แนวของ fix — **ผู้ดูแลเครื่องสร้าง `moto_edge` เอง · deploy.sh ไม่สร้าง** (HEAD เขียนว่า “deploy.sh สร้างให้” ซึ่งขัดกับ deploy.sh ที่รวมแล้ว)
- comment ไม่อยู่ใน JSON ที่ render จึงไม่กระทบ hash/validator

### `infra/vps/deploy.sh`
แกนหลัก = ลำดับของ fix (ตรวจ effective config ก่อนเขียนบนเครื่อง · ตรึง JSON ตามไบต์ · `moto_dc` ตรวจ hash ทุกคำสั่ง) แล้วเอาการป้องกันของ HEAD ที่ fix ไม่มีมาใส่:

| จาก | ส่วน | ตัดสิน |
|---|---|---|
| fix | ขั้น 1 `check-isolation.sh` · ขั้น 2 render อ่านอย่างเดียว + `isolation-validate.mjs` ก่อนเขียนอะไรบนเครื่อง | **เก็บ** |
| fix | ตรึง `.deploy/compose.<TAG>.<เวลา>.json` (0400) + `moto_frozen_ok` + `moto_dc` สำหรับ up/run/ps | **เก็บ** |
| fix | ต้องมี `moto_edge` อยู่แล้ว + `friday-caddy-1` ต่อไว้แล้ว ไม่งั้นหยุด | **เก็บ** (เปลี่ยนเป็นเก็บผล `docker inspect` ใส่ตัวแปรก่อน `grep` เพื่อเลี่ยง `grep -q` + `pipefail` ที่ HEAD ระบุไว้ว่าเคยให้ผลผิด) |
| fix | ตรวจ network จริงของ container ของเราต้องตรงพอดี | **เก็บ** |
| HEAD | `docker network create moto_edge` อัตโนมัติ | **ตัด** — ขัดกับกติกา fix (สร้าง/ต่อ network เป็นงานผู้ดูแลเครื่อง) และถ้า network ไม่มี Caddy ก็ยังไม่ได้ต่อ จึงหยุดอยู่ดี |
| HEAD | `docker compose config \| grep friday_default` | **ตัด** — validator ใน effective config ของขั้น 2 ครอบคลุมกว่า และคำสั่งนี้อ่าน compose.yml/override ซ้ำหลังตรวจ (ขัดกับ TOCTOU) |
| HEAD | `friday_state` ก่อน/หลัง (container ของ Friday ต้องไม่ถูก restart/สร้างใหม่) | **เก็บ** — อ่านอย่างเดียว · จับก่อนคำสั่ง compose แรก |
| HEAD | ตรวจสมาชิก network: `moto_edge` มีแค่ `moto-api-1`/`moto-web-1`/`friday-caddy-1` · `moto_internal` มีแค่ `moto-*` · `friday_default` ไม่มี `moto-*` | **เก็บ** — เสริมการตรวจของ fix (fix ตรวจแค่ container ของเรา ไม่ตรวจคนนอกที่เข้ามาใน network ของเรา) |
| HEAD | site ของ Caddy: พักไว้ที่ `/opt/moto/moto.caddy.new` → `cmp` เปลี่ยนเท่านั้นจึงวาง → `caddy validate` ไม่ผ่าน = คืนไฟล์เดิม ไม่ reload | **เก็บ** แทนขั้น 4 ของ fix (ซึ่งเขียนทับ `/opt/friday/sites/moto.caddy` แล้ว reload โดยไม่ validate) · ยังทำหลังตรวจ network ผ่านเท่านั้น ตามลำดับของ fix |

ผลต่อ “ก่อนเขียนบนเครื่อง”: การเขียนแรกยังเกิดหลังขั้น 2 ผ่าน (`mkdir backups` / `scp` / `moto.caddy.new` / ไฟล์ตรึง ล้วนอยู่ใน `/opt/moto`) · ไฟล์ของ Friday ถูกแตะครั้งเดียวคือ `/opt/friday/sites/moto.caddy` หลังตรวจ network + healthy ผ่าน
ส่ง `FRIDAY_DIR` เข้าสคริปต์ฝั่งเครื่องเพิ่ม (ใช้ใน path site และข้อความ)

### 2.5 แก้ตาม Codex review (หลัง RED)
| ข้อ | ปัญหา | แก้ |
|---|---|---|
| 1 (P1) | `for c in $(members …)` กลืน error ของ `docker network inspect` → ผลว่างถือว่าผ่านแล้วไปเขียน Caddy | วนทีละ network · `list="$(members "$net")" \|\| { …; exit 1; }` ก่อนวน |
| 2 (P1) | เอกสาร rollback ย้อนแค่ image และบอกว่าไม่มี migration | ยกเลิกสูตรเดิมใน `readiness-deploy-handoff.md` · แทนด้วยกติกาตัดสินใจ (ไม่มีสูตรสั่งรัน): migration `0014`–`0017` ไม่ย้อนตาม TAG · ความเข้ากันของ image เก่ายังไม่พิสูจน์ · ต้องมี backup DB ของ Moto ก่อน migrate · การกู้ DB = Moto เท่านั้น + อนุมัติแยก + ซ้อมในที่แยก · แนะนำ fix-forward |
| 3 (P2) | rollback ใช้ `docker compose up` ที่อ่านไฟล์แก้ได้ · ทางเลือกไฟล์ตรึงไม่ตรวจ hash | การเปลี่ยน container เพื่อกู้คืนต้องใช้ไฟล์ตรึงที่อนุมัติ + ตรวจ sha256 ก่อนคำสั่งแรก (แบบ `moto_dc`) · ห้าม up จาก compose.yml/override ตรง ๆ · คำแนะนำเรื่อง `OWNER_TOTP_REQUIRED` เปลี่ยนเป็น apply ผ่าน `deploy.sh` |
| 4 (P2) | `moto_internal` ยอมทุก `moto-*` | รายชื่อตายตัว `moto-api-1`, `moto-postgres-1`, `moto-valkey-1` (container ของ `run --rm migrate` ถูกลบก่อนถึงจุดตรวจ จึงไม่เผื่อ) |
| 5 (P2) | คืน site เฉพาะตอน validate ล้ม · reload ล้มแล้วไฟล์ใหม่ค้าง | `site_fail` ใช้ร่วมกันทั้งตอนวางไฟล์/validate/reload ล้ม: คืนไฟล์เดิม (เดิมไม่มี = ลบ) · คืนไม่สำเร็จ = ข้อความ “คืนไฟล์ site เดิมไม่สำเร็จ” แล้ว exit 1 · สำรองไฟล์เดิมไม่ได้ = หยุดก่อนเปลี่ยน · reload ล้มไม่ reload ซ้ำ (Caddy ยังรัน config เดิม) |

`deploy-safety.test.mjs` รันสคริปต์ฝั่งเครื่องตัวจริง (ดึง heredoc `REMOTE` + ไฟล์ที่ `cat` ต่อจาก `deploy.sh`) กับ shim ของ docker/openssl/crontab/sed · ssh/scp/curl/wget/nc/sudo เป็นกับดัก · scratch = `AUDIT_SCRATCH` หรือ `/Users/mickitang/.hermes/profiles/friday/cache/scratch` (ไม่ใช้ TMPDIR · ไม่มีโฟลเดอร์ = หยุด) · ไม่ได้ลด assertion ใดหลัง RED

### `infra/vps/README.md`
- รวมหัวข้อ network: บทบาท `moto_edge`/`moto_internal` · override สองไฟล์ห้ามลบ · ไม่สร้าง network อัตโนมัติ · ลำดับตรวจของ deploy.sh
- **แก้ความขัดกันเรื่องที่เก็บรูป/สำรอง:** เดิมหัวข้อ “ยังไม่มี R2” บอกว่ารูปอยู่บนดิสก์และสำรองทุกคืน แต่หัวข้อ “สำรองข้อมูล” บอกว่า “รูปอยู่ที่ R2” และ “ครั้งแรก” บอกว่า deploy หยุดรอ R2 · เขียนใหม่ให้ตรงกับ `backup.sh`/`deploy.sh` จริง: DB `rental-*.sql.gz` เก็บ 14 ชุด · รูป `uploads-*.tar.gz` เก็บ 7 ชุด **เฉพาะเมื่อ `ALLOW_LOCAL_STORAGE=true`** · ใช้ R2 แล้วไม่สำรองรูปที่นี่ · deploy ครั้งแรกไม่ต้องมี R2
- เพิ่มชื่อ volume ของทั้งสองระบบ และข้อห้ามแตะข้อมูล Friday · ไฟล์สำรองมีข้อมูลพาสปอร์ต ห้ามเผยแพร่

## 3. ไฟล์ที่แก้ในรอบนี้

| ไฟล์ | ชนิด |
|---|---|
| `apps/web/src/app/(app)/checkout/page.tsx` | แก้ conflict + `notReadyReason` |
| `apps/web/test/checkout-empty.test.tsx` | ปรับชื่อปุ่มเป็น `ต่อไป: ถ่ายรูปรถ` + เพิ่มเคส “เลือกลูกค้า+รถแล้ว มัดจำพาสปอร์ตยังไม่ครบ → ปุ่มปิดและบอกเรื่องพาสปอร์ต” |
| `infra/vps/compose.yml` | แก้ conflict (คอมเมนต์อย่างเดียว) |
| `infra/vps/deploy.sh` | แก้ conflict (ตามตารางข้างบน) + แก้ Codex ข้อ 1, 4, 5 |
| `infra/vps/test/deploy-safety.test.mjs` | ใหม่ (RED) + scratch fallback เป็นของ profile ที่อนุมัติ |
| `infra/vps/README.md` | แก้ conflict + ทำให้ตรงกับ backup/storage จริง + ข้อความยังไม่อนุญาต rollout/recovery |
| `docs/readiness-deploy-handoff.md` | เขียนใหม่ส่วน migration/ขั้น 4/rollback → “การกู้คืน” (Codex ข้อ 2, 3) + ป้ายยังไม่อนุญาต |
| `docs/release-baseline.md` | ไฟล์นี้ |

ไม่ได้แตะ: `infra/vps/isolation-validate.mjs` · `remote-render.sh` · `check-isolation.sh` · `infra/vps/test/isolation.test.mjs` · `render.test.mjs` · `scripts/audit/*` (รวม `target.mjs` ที่ปฏิเสธ query/fragment ใน URL) · โค้ด API/DB/migration · `/rentals/:id/release` · shifts · fleet count · owner · usage

## 4. source กับ deployment ไม่ใช่สิ่งเดียวกัน
- ทุกอย่างในเอกสารนี้คือ **source ใน worktree** · ยังไม่มีอะไรถูก deploy, ไม่ได้ SSH, ไม่ได้ migrate, ไม่ได้เปิด Docker
- เครื่องจริงมีของที่ไม่อยู่ใน source: `/opt/moto/compose.override.yml` (`OWNER_TOTP_REQUIRED=false` ชั่วคราว) · `/opt/friday/compose.override.yml` (Caddy ต่อ `moto_edge`) · `/opt/friday/Caddyfile` · `.env` · network `moto_edge` · ต้องตรวจของจริงก่อน deploy ทุกครั้ง (กติกา `.claude/rules/vps-system-isolation.md`)
- release นี้มี migration `0014_owner_control` · `0015_owner_control_security` · `0016_cancel_line` · `0017_cancel_line_guard` (จาก owner-control) → ย้อนแค่ TAG ไม่ย้อน schema · `readiness-deploy-handoff.md` แก้แล้ว: ยกเลิกสูตร rollback เดิม แทนด้วยกติกากู้คืน (ไฟล์ตรึง+hash · อนุมัติแยก · Moto เท่านั้น · fix-forward)
- **ยังไม่ได้รับอนุญาตให้ rollout จริงหรือเขียน/reload Caddy ที่ใช้ร่วมกับ Friday** · การมี source ที่ทำได้ไม่ใช่การอนุญาต

## 5. เทสต์ที่คาดว่าต้องผ่าน (ยังไม่ได้รัน · parent เป็นคนรัน)
- `pnpm typecheck`
- `pnpm test` (core · db RLS · api e2e) — รวม `apps/api/test/owner-totp-override.e2e.test.ts` และเทสต์ owner-control
- เทสต์ web (vitest): `apps/web/test/checkout-empty.test.tsx` (2 เคส) · `book-validation` · `fleet-query` · `maintenance-page` · `pay-card`
- `AUDIT_SCRATCH=/Users/mickitang/.hermes/profiles/friday/cache/scratch node --test infra/vps/test/deploy-safety.test.mjs` → คาด **15/15**
- `AUDIT_SCRATCH=… node --test infra/vps/test/*.test.mjs` (isolation/render ไฟล์เทสต์ไม่เปลี่ยน · `render.test.mjs` อ่านแค่ `remote-render.sh` + `compose.yml`)
- `node --test scripts/audit/test/*.test.mjs`
- `infra/vps/check-isolation.sh` (ต้องมี docker compose CLI สำหรับ `config` เท่านั้น)
- `bash -n infra/vps/deploy.sh` + shellcheck (ถ้ามี) — ส่วนฝั่ง local ของ deploy.sh (ssh/scp/build) ไม่มีเทสต์อัตโนมัติ
- web build (`next build`) เพราะ checkout เปลี่ยน

## 6. ช่องว่าง/ความเสี่ยงที่รู้
1. สคริปต์ฝั่งเครื่องของ deploy.sh มีเทสต์แบบ mock แล้ว (`deploy-safety`) แต่ **ไม่เคยรันกับ Docker/Caddy จริง** · shim อาจต่างจาก output จริงของ docker (เช่น รูปแบบชื่อ container ใน `network inspect`) · ส่วนฝั่ง Mac (ssh/scp/build/ขั้น 2) ไม่มีเทสต์
2. ~~inspect ล้มแล้วผ่าน~~ แก้แล้ว (Codex 1) · เหลือ: ถ้า inspect สำเร็จแต่ได้ผลว่าง (network ไม่มีสมาชิก) ถือว่าไม่มีคนนอก · ของเราตรวจซ้ำด้วยการ inspect container รายตัวอยู่แล้ว
3. ถ้า Caddy validate/reload ไม่ผ่าน หรือ `friday_state` เปลี่ยน → exit 1 **หลัง** container ของเราขึ้นแล้ว (migrate ไปแล้ว) และไม่ได้ลง cron รอบนั้น · การคืน site ไม่ reload ซ้ำ (อาศัยว่า Caddy ที่ reload ล้มยังรัน config เดิม — ยังไม่ได้พิสูจน์กับ Caddy จริง)
3a. รายชื่อ `moto_internal` ตายตัว: ถ้ามี container ของ `compose run` (เช่น `moto-migrate-run-*`) ค้างจากการรันก่อนที่ล้ม จะถูกปฏิเสธ = หยุดก่อนแตะ Caddy (ตั้งใจ fail closed) ต้องให้ผู้ดูแลตรวจ
3b. scratch fallback ของ `deploy-safety` ฝังเป็น path ของ profile ในเครื่องนี้ · เครื่องอื่นต้องตั้ง `AUDIT_SCRATCH` (ไม่มีโฟลเดอร์ = เทสต์หยุด ไม่ไปใช้ TMPDIR) · `isolation.test.mjs`/`render.test.mjs`/`check-isolation.sh` ยัง fallback เป็น TMPDIR ถ้าไม่ตั้ง env (ไม่ได้แก้ในรอบนี้)
4. เคสเทสต์ checkout ใหม่ขึ้นกับ debounce 250 ms ของการค้นลูกค้า และ `aria-label` ของ `AssetCard` (`เลือก QA-02 …`) · ถ้า flaky ให้ดูตรงนี้ก่อน
5. ข้อความ `notReadyReason` ฝั่งมัดจำเป็นข้อความใหม่ 2 บรรทัด (ไม่ได้อยู่ใน mock เดิม) · ไม่เปลี่ยน layout/การกด แต่ควรให้เจ้าของ project ดูถ้อยคำ
6. การกู้คืนมีแค่กติกาตัดสินใจ ไม่มีสูตรสั่งรัน (ตั้งใจ) · **ยังไม่ได้ซ้อม**: ความเข้ากันของ image เก่ากับ schema หลัง `0017` และการกู้ backup DB ของ Moto ในที่แยก (Codex NOT_RUN)
7. `OWNER_TOTP_REQUIRED=false` ยังเป็นค่าชั่วคราวบนเครื่องเท่านั้น · ไม่ได้ใส่ใน source
8. ยังไม่ได้ตรวจ diff ทั้งหมดของไฟล์ที่ merge แบบไม่ชน (`bills`, `fleet`, `maintenance`, `book`) ว่าเข้ากับ owner-control เชิงความหมาย · เทสต์ web ข้อ 5 ช่วยจับได้บางส่วน
