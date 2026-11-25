-- ORM ใส่ทุกคอลัมน์ตอน insert (ค่า DEFAULT ก็ต้องมีสิทธิ์คอลัมน์) → คืนสิทธิ์ INSERT ทั้งแถว แล้วกัน is_legacy ด้วย policy แทน
-- UPDATE ยังเป็นสิทธิ์รายคอลัมน์ (is_legacy แก้ไม่ได้) จาก 0064
GRANT INSERT ON accommodations TO rental_app;
--> statement-breakpoint
DROP POLICY owner_insert ON accommodations;
--> statement-breakpoint
CREATE POLICY owner_insert ON accommodations FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner' AND NOT is_legacy);
