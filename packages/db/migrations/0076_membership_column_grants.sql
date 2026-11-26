-- สิทธิ์แก้ memberships ของ API: เฉพาะคอลัมน์ที่ API แก้จริง (ปิดสมาชิก · วงเงินส่วนลด)
-- เดิม GRANT UPDATE ทั้งแถว (0001) · policy owner_update กันแค่เจ้าของลดสิทธิ์/ปิดตัวเอง
-- ถ้ามี SQL injection หรือรหัสบัญชี API หลุด จะตั้ง role = 'owner' ให้คนอื่น หรือย้าย user_id ได้
-- ฟังก์ชัน auth.* / app.* แบบ SECURITY DEFINER ทำงานในนามเจ้าของตาราง จึงไม่กระทบ
REVOKE UPDATE ON memberships FROM rental_app;--> statement-breakpoint
GRANT UPDATE (status, closed_at, discount_limit) ON memberships TO rental_app;
