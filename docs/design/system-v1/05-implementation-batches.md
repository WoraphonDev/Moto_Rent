# 05 · Implementation batches (Phase B) และ acceptance ต่อชุด

เริ่มได้หลังอนุมัติแบบเท่านั้น · ชุดที่ติดคำถามเริ่มได้เฉพาะส่วนที่ไม่ติด · ทุกชุด: เทสต์ RED ก่อนแก้ → GREEN → regression · ตารางใหม่มี `org_id` + RLS + เทสต์ข้ามร้าน (ยกเว้นตารางแพลตฟอร์มที่ใช้ role DB แยก) · เงินเป็นสตางค์ · การเปลี่ยนเงิน/สิทธิ์/ยกเลิก/เครื่อง เรียก audit ในธุรกรรมเดียว · migration ใหม่เท่านั้น ห้ามแก้ 0000–0022
แต่ละชุด = commit ในเครื่องหลายอันที่จบในตัว · ไม่ push/merge/deploy

| ชุด | เนื้อหา | ขึ้นกับ | คำถามที่ต้องมีคำตอบ |
|---|---|---|---|
| B1 | ความถูกต้องของงานเงินที่มีอยู่ | อนุมัติแบบ DAY-* | – · FIX-DAY-05e + Q2 + Q9 ปลดแล้ว → ชุด B1b |
| B2 | ตรวจรับการเตรียมร้าน + แก้หน้าตั้งค่า | อนุมัติแบบ SET-*, AUTH-01/05 | – |
| B3 | หลักฐานย้อนกลับของเจ้าของ | B1 | – |
| B4 | ฐานทีมแพลตฟอร์ม + ทะเบียนร้าน | อนุมัติแบบ PLT-01..04, 12 | ~~Q4~~ ตอบแล้ว · ไม่มีปุ่มระงับ (Q4-A) |
| B5 | บิลค่าระบบ (snapshot) + หน้าบิลของร้าน | B1, B4 | ~~Q5, Q6~~ ตอบแล้ว · ชื่อ/PromptPay เป็นค่าตั้ง |
| B6 | PromptPay + แจ้งโอน + ตรวจรับชำระ + ยอดค้าง | B5 | ~~Q5, Q7~~ ตอบแล้ว |
| B7 | ส่งแจ้งเตือนจริง | B4 (PLT-11) | ~~Q3~~ ตอบแล้ว (A) |
| B8 | ขอความช่วยเหลือ + กู้บัญชีเจ้าของ | B4 | Q1 = B + Q1-B อนุมัติแล้ว · ต้องทำ mock AUTH-06/07/08 ใหม่ก่อนโค้ด · ~~Q10~~ ตอบแล้ว |
| B9 | Landing + ข้อกำหนด/ความเป็นส่วนตัว + ยินยอม | – | ~~Q8~~ ตอบแล้ว · เนื้อหา = ร่างรอ Zo ตรวจ |
| B10 | Phase C ตรวจรับรวม | ทั้งหมด | ผู้ตรวจ UAT |

## B1 · ความถูกต้องของงานเงินที่มีอยู่
- FIX-DAY-08a/b clientId คงที่ต่อการรับเงินหนึ่งรอบ + สถานะไม่แน่ใจ/รอส่ง · FIX-DAY-05a ต่อเวลากันซ้ำ (`requestId`, migration ใหม่เก็บ key) · FIX-DAY-02a ปล่อยเช่าไม่แน่ใจ → ตรวจผล · FIX-DAY-11c ปิดกะไม่แน่ใจ · FIX-DAY-03 แถบรอส่งในบิล · FIX-SHELL · FIX-DAY-01 · FIX-DAY-05b เวลา server · FIX-DAY-05c/d · FIX-DAY-12a · FIX-DAY-13 · FIX-DAY-10 · FIX-DAY-04 · FIX-DAY-02b · FIX-DAY-05e (เมื่อ Q8 ยืนยัน)
- AC: เทสต์ API จำลองคำตอบหายหลัง commit แล้วส่งซ้ำ → รับเงิน 1 ครั้ง · ต่อเวลา 1 ครั้ง · เทสต์เว็บ: `response_incomplete` แสดง "ไม่แน่ใจ" ไม่ใช่สำเร็จ · Playwright ตัดเน็ตระหว่างรับเงิน/ปล่อย/รับคืน · สองเครื่องปล่อยรถคันเดียว · การนับรถไม่นับสัญญาที่ยังไม่ปล่อยเป็น "ออก"

## B2 · ตรวจรับการเตรียมร้าน + แก้หน้าตั้งค่า
- FIX-SET-02a..e, 03a..d, 04a/b, 05, 06a..e, FIX-AUTH-01 + AUTH-05 (หน้าเลือกทาง · ไม่ติด Q1)
- A1–A15 ของ P02 ผ่าน Chrome 390/1440 ครบแล้วบน `0bbaf0c` (session P02 · `docs/p02-shop-readiness.md`) → ชุดนี้รันซ้ำเฉพาะข้อที่โค้ดเปลี่ยน (A6–A12 เมื่อแก้ SET-06 · A3–A4 เมื่อแก้ SET-02/03) ไม่รันใหม่ทั้งชุดถ้า source/input ไม่เปลี่ยน
- AC: ทุกฟอร์มในหน้าตั้งค่ากรอกผิดแล้วแจ้งตรงช่อง · staff/manager/owner matrix ตรงตาราง 02 · พนักงานเปิด `/settings/staff` เห็นหน้าไม่มีสิทธิ์ · เดารหัสเครื่องเกินเพดานถูกปฏิเสธ

## B3 · หลักฐานย้อนกลับของเจ้าของ
- DAY-14 drawer ที่มาของตัวเลข · DAY-11 เลือกวัน + drawer กะ · DAY-16 คำไทย + ลิงก์
- API (เสนอ) `GET /v1/owner/evidence` หรือขยาย `/v1/owner/now` · `GET /v1/shifts?date=`
- AC: เทสต์ API: ผลรวมแถวหลักฐาน = ตัวเลขบนการ์ดทุกตัว · ข้ามร้านไม่ได้ · staff 403 · browser J3 ครบ

## B4 · ฐานทีมแพลตฟอร์ม + ทะเบียนร้าน
- ตาราง (เสนอ) `platform_operators`, `platform_operator_roles`, `platform_operator_sessions`, `platform_audit_log` · role DB `rental_ops` (ไม่ผ่าน RLS ร้าน · อ่านได้เฉพาะผ่านฟังก์ชัน SECURITY DEFINER ที่คืนคอลัมน์ระดับร้าน) · `OperatorGuard` + บังคับ TOTP · สคริปต์สร้าง operator คนแรกในเครื่อง (ไม่มีหน้า "สมัคร operator")
- หน้า PLT-01, 02, 03, 04 (ไม่มีปุ่มเปลี่ยนสถานะจนกว่า Q4), 12
- AC: cookie ร้านเรียก `/v1/ops/*` ไม่ได้ และ cookie operator เรียก `/v1/*` ของร้านไม่ได้ · operator ไม่มีทางอ่าน customers/rentals/bills/media · ทุก request ของ operator มีแถว audit · ตัวเลข PLT-02 ตรงกับ query นิยามในเทสต์

## B5 · บิลค่าระบบ
- ตาราง (เสนอ) `platform_billing_periods`, `platform_invoices`, `platform_invoice_lines` (อ้าง usage_event id), `platform_invoice_adjustments` · ร้านอ่านบิลตัวเองผ่านฟังก์ชัน/วิวที่ผูก org (RLS) แก้ไม่ได้ · กฎรวมยอดใน `packages/core` (ฟังก์ชันล้วน + เทสต์ข้ามเดือน/ข้าม TZ/ย้อนหลัง/ยกเลิกข้ามเดือน ตาม Q6)
- หน้า PLT-07, PLT-08, BIL-01 (แก้), BIL-02
- AC: ออกบิลซ้ำและพร้อมกันได้ snapshot เดียว · ผลรวมบรรทัด = ยอดบิล = ผลรวม usage ที่อ้าง · event หนึ่งตัวอยู่ในบิลเดียวเท่านั้น · ร้านแก้บิล/สถานะไม่ได้ · ทดสอบอัปเกรด migration บนฐานที่มี usage จริงสังเคราะห์

## B6 · PromptPay + แจ้งโอน + ตรวจรับชำระ + ยอดค้าง
- QR PromptPay (EMVCo payload + CRC สร้างเองใน core · ไม่มีบริการภายนอก) · BIL-03, BIL-04, PLT-09, PLT-10 · ตาราง (เสนอ) `platform_payment_reports`, `platform_bank_entries`, `platform_payment_matches`
- AC: สลิปอย่างเดียวไม่เปลี่ยนสถานะ · รายการธนาคารจับคู่ได้ครั้งเดียว · คนปรับยอดยืนยันเงินบิลเดียวกันไม่ได้ · ยกเลิกการยืนยันมี audit และสถานะย้อนถูก · ไม่มีการล็อกร้านอัตโนมัติ

## B7 · ส่งแจ้งเตือนจริง
- worker (ใน API process ที่มี lock ใน Valkey แบบ purge service เดิม หรือ process แยก) อ่าน outbox ด้วย role ใหม่ · `notification_recipients`, `notification_deliveries` · dedupe (event_id, recipient, channel) · retry ถอยเวลา สูงสุด n ครั้ง · NTF-01, NTF-02, PLT-11 · adapter ตาม Q3
- AC: ประมวลผลซ้ำไม่ส่งซ้ำ · ล้มแล้วเห็นในทั้งสองฝั่ง · ข้อความไม่มีข้อมูลพาสปอร์ต/token · **ส่งถึงปลายทางจริงที่อนุมัติ 1 ครั้ง** (ไม่ใช่ mock อย่างเดียว)

## B8 · ขอความช่วยเหลือ + กู้บัญชีเจ้าของ
- `support_cases`, `support_messages`, `recovery_requests`, `recovery_tokens` (hash) · SUP-01, AUTH-06, AUTH-07, PLT-05, PLT-06 · ฟังก์ชัน DB `auth.owner_recovery_complete` ทำในธุรกรรมเดียว: ตั้งรหัสใหม่ · ลบ TOTP/รหัสสำรอง · ตัด session/เครื่อง · audit ทั้งสองฝั่ง
- AC: ตามทาง Q1 ที่เลือก · ลิงก์ใช้ครั้งเดียว/หมดอายุ/ยกเลิกได้ · คนเดียวอนุมัติสองขั้นไม่ได้ · คำขอไม่บอกว่าบัญชีมีจริงไหม · ไม่มีรหัส/ token ใน log · security review อิสระก่อนปิดชุด

## B9 · Landing + ข้อกำหนด/ความเป็นส่วนตัว + ยินยอม
- PUB-01 (`/` ไม่มี session) · PUB-02 · AUTH-08c checkbox + ตาราง `consents` (เลขฉบับ, เวลา, ผู้ใช้) เมื่อ Q8 อนุมัติ
- AC: landing ไม่กระทบหน้าหลักของผู้ที่เข้าระบบ · หน้าสมัครยังไม่มีราคา · ยินยอมบันทึกในธุรกรรมเดียวกับการสร้างร้าน

## B10 · Phase C
- เดิน J1–J6 ใน browser จริงบน fixture แยก (Postgres/Valkey ใหม่) ทั้ง 390/1440 · ตรวจทุก popup/modal/field ใน scope · web/core/db/api tests · typecheck · build API/Web · อัปเกรด migration บนฐานที่มีข้อมูล · ผู้ตรวจอิสระ (Codex ตาม workflow เดิม) ตรวจ auth/RLS/เงิน/สิทธิ์ operator · แก้ findings แล้วรันซ้ำ
- บันทึก SHA, dependency identity, คำสั่ง, exit code, จำนวนเทสต์, screenshot, cleanup · แยก PASS/FAIL/NOT_RUN/BLOCKED · อุปกรณ์จริง/เครือข่ายจริง/host เป้าหมาย = NOT_RUN จนกว่าจะทำจริง
