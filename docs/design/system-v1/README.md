# ออกแบบครบระบบ v1 · แพ็กเกจรออนุมัติ (Phase A)

สถานะ: **รออนุมัติ** · 2026-11-23 · ยังไม่มี feature code ใด ๆ ในแพ็กเกจนี้
ฐานโค้ดที่สำรวจ: `ebd7296` (branch `feat/moto-shop-readiness`)
ระหว่างสำรวจมี session อื่นทำ P02 ใน worktree เดียวกันและ commit `6c7cc5f` `3f73f29` `0bbaf0c` `7c63707` (ป้ายค่าบริการตัดบรรทัด · ตรวจรับ A1–A15 ผ่าน Chrome 390/1440 ครบ · error ตรงช่องของกฎเวลา A3) — เทียบแล้วไม่ทำให้ inventory นี้ผิด นอกจากข้อที่ปรับไว้ใน B2 (ไม่ต้องรัน A1–A15 ซ้ำทั้งชุด) · ผล A1–A15 อยู่ใน `docs/p02-shop-readiness.md`

## ไฟล์ในแพ็กเกจ

| # | ไฟล์ | เนื้อหา |
|---|---|---|
| 1 | [01-inventory.md](01-inventory.md) | Screen + interaction inventory ทั้งระบบ จากโค้ดจริง |
| 2 | [02-navigation-roles.md](02-navigation-roles.md) | เมนูและบทบาท ฝั่งร้าน / ฝั่งแพลตฟอร์ม |
| 3 | [03-journeys.md](03-journeys.md) | 6 journeys พร้อมทางล้ม/กู้ และข้อมูลตัวอย่างชุดเดียว |
| 4 | [04-questions.md](04-questions.md) | คำถามธุรกิจรวม Q1–Q10 + สิ่งที่ตัดสินแล้ว |
| 5 | [05-implementation-batches.md](05-implementation-batches.md) | ชุดงาน B1–B10 และ acceptance |
| 6 | Canvas หน้า **"ออกแบบครบระบบ v1 · รออนุมัติ"** | https://claude.ai/artifact/DvmL3tYsz4ZqouE75uF7VL#page-p13 · 30 artboard (แผนที่ + 29 จอ) · story ใต้ทุกจอ |

## คงไว้ / แก้ / เพิ่ม

นับจากหัวข้อ `###` ใน 01-inventory.md ด้วยสคริปต์ (56 รายการ):

| ป้าย | จำนวน | รายการ |
|---|---:|---|
| K คงไว้ | 14 | PUB-03, AUTH-02, AUTH-03, AUTH-04, AUTH-08, AUTH-09, SET-01, SET-07, DAY-03, DAY-06, DAY-07, DAY-09, DAY-15, DAY-17 |
| C แก้/เติม | 18 | AUTH-01, SET-02, SET-03, SET-04, SET-05, SET-06, DAY-01, DAY-02, DAY-04, DAY-05, DAY-08, DAY-10, DAY-11, DAY-12, DAY-13, DAY-14, DAY-16, BIL-01 |
| N ใหม่ | 23 | PUB-01, PUB-02, AUTH-05, AUTH-06, AUTH-07, BIL-02, BIL-03, BIL-04, NTF-01, NTF-02, SUP-01, PLT-01 … PLT-12 |
| D เลื่อน | 1 | PUB-04 (หน้าจองสาธารณะ) |
| ติดคำถาม Q | 19 | PUB-02, AUTH-06, AUTH-07, DAY-02, DAY-08, BIL-02, BIL-03, BIL-04, NTF-01, SUP-01, PLT-01, PLT-04, PLT-06, PLT-07, PLT-08, PLT-09, PLT-10, PLT-11, PLT-12 |

ข้อแก้ในจอเดิม (`FIX-…`): 44 ข้อ · ในจำนวนนี้ยืนยันจากโค้ดแล้วว่าเป็น defect ที่กระทบเงิน 2 ข้อ:
- **FIX-DAY-08a** รับเงินซ้ำได้ — `apps/web/src/app/(app)/bills/[id]/pay-card.tsx:47` ไม่ส่ง `clientId` จึงสุ่มใหม่ทุกครั้งที่กด (`apps/web/src/lib/offline.ts` `withPaymentClientIds`)
- **FIX-DAY-05a** ต่อเวลาซ้ำได้ — `POST /v1/rentals/:id/extend` ไม่มีตัวกันซ้ำ
- และ **FIX-SHELL** — `apps/web/src/components/shell.tsx:114` จับแค่ 401 ถ้า API ล่ม skeleton ค้างตลอด

ข้อที่ agent สำรวจรายงานแต่ตรวจแล้วไม่จริง (ไม่นับเป็น gap): พนักงานแก้สถานะรถ/ธงห้ามเช่าได้ — DB trigger `assets_staff_guard` (`0013:85`) และ `customers_flag_guard` (`0003:72`) กันไว้

## ขออนุมัติอะไรบ้าง

1. แบบจอ + story ทั้ง 29 จอบน canvas (หรือระบุจอที่ไม่อนุมัติ)
2. ข้อเสนอเปลี่ยนจอที่อนุมัติแล้ว: ซ่อนสวิตช์หน้าจอง/Marketplace (FIX-SET-02d/03d) · ช่องยินยอมในหน้าสมัคร (AUTH-08c ถ้า Q8 เลือก)
3. คำตอบ Q1–Q12 (ตอบบางข้อได้ งานที่ไม่ติดเริ่มก่อน · Q11–Q12 ยกมาจากชุดคำถาม P02 ที่ยังค้าง)
4. ลำดับชุดงาน B1–B10

การอนุมัติแบบไม่ใช่การอนุญาต push / merge / deploy / VPS
