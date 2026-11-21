# หลักฐานเก่าของ commit 1d740a0 (เก็บไว้เป็นประวัติ · ห้ามใช้รับรอง)

- `live-flow.log`, `live-media.log`: **ใช้ไม่ได้เป็นหลักฐาน** — ตอนนั้น Next build ฝัง proxy ไว้ที่ `127.0.0.1:4100`
  ซึ่งเป็น API dev ของ checkout หลัก (ฐานข้อมูล `rental-dev`) ไม่ใช่ API audit (:4191) · harness ยังมี assertion ที่ผ่านเสมอ และไม่คืน exit code
  ผลข้างเคียง: สร้างร้านทดสอบ 5 ร้านใน `rental-dev` (audit-mwq6mm8z, ma/mb-mwq6n1xq, ma/mb-mwq6n5us) และไฟล์ PNG 1 ไฟล์ใน
  `Motocycle/apps/api/.data/uploads/org/01a1fd5a-6b9e-7244-b25b-71a8d903b71a/` — ไม่ได้ลบ (รอเจ้าของตัดสินใจ)
- `isolation-red/green.log`: validator รุ่นแรก (ตรวจแค่ชื่อ friday_default) · ถูกแทนด้วย `../isolation-v2-*`
- `test-*.summary.txt`, `typecheck.log`, `web-build.log`: รันกับฐานข้อมูล moto-audit จริง (pnpm test ใช้ env ชี้ :54391) · ยังใช้อ้างได้สำหรับ source ที่ 1d740a0
