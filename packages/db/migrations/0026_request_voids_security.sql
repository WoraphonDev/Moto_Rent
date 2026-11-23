-- รหัสคำขอที่ถูกปิด (B1 หลัง Codex review): สมาชิกร้านอ่าน/เพิ่มได้เฉพาะร้านตัวเอง ในชื่อตัวเอง · แก้/ลบไม่ได้ (เป็นหลักฐานว่าปิดแล้ว)
ALTER TABLE request_voids ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON request_voids TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON request_voids FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_insert ON request_voids FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND created_by = app.user_id());
--> statement-breakpoint
-- target_id ต้องเป็นบิล (payment) หรือสัญญา (extension) ของร้านนี้
CREATE FUNCTION app.request_voids_refs() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.kind = 'payment' THEN
    PERFORM app.assert_visible('bills', NEW.target_id);
  ELSIF NEW.kind = 'extension' THEN
    PERFORM app.assert_visible('rentals', NEW.target_id);
  END IF; -- ชนิดอื่น: ปล่อยให้ request_voids_kind_check ปฏิเสธ
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT ON request_voids FOR EACH ROW EXECUTE FUNCTION app.request_voids_refs();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.request_voids_refs() TO rental_app;
