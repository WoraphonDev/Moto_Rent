-- งานลบข้อมูลครบกำหนดของทุกร้าน (ข้ามร้าน · SECURITY DEFINER) ย้ายไป role งานเบื้องหลัง rental_worker แบบเดียวกับ 0048
-- เดิม role ของ API ร้านเรียกได้: ถ้ามี SQL injection หรือรหัสบัญชี API หลุด = ดู storage key ของทุกร้าน / สั่งลบแชต/ปิดพาสปอร์ตของทุกร้านได้
-- mark_media_purged ยังให้ rental_app (เจ้าของกด "ลบทันที" ของร้านตัวเอง · ลบได้เฉพาะรายการที่ครบกำหนดแล้วเท่านั้น)
REVOKE EXECUTE ON FUNCTION app.media_due_for_purge(int), app.mask_passports_due(int, int), app.purge_signup_attempts(int), app.chat_purge(int) FROM rental_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.media_due_for_purge(int), app.mark_media_purged(uuid), app.mask_passports_due(int, int), app.purge_signup_attempts(int), app.chat_purge(int) TO rental_worker;
