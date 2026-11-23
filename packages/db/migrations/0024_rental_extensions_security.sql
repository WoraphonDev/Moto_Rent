-- การต่อเวลา (FIX-DAY-05a): สมาชิกร้านอ่าน/เพิ่มได้เฉพาะร้านตัวเอง · แก้/ลบไม่ได้ (เป็นหลักฐานว่าต่อไปแล้ว)
ALTER TABLE rental_extensions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON rental_extensions TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON rental_extensions FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_insert ON rental_extensions FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND created_by = app.user_id());
--> statement-breakpoint
-- กันอ้างสัญญาของร้านอื่น (แยกจาก app.same_org_refs เพื่อไม่ต้องคัดลอกฟังก์ชันรวมทั้งก้อน)
CREATE FUNCTION app.rental_extensions_refs() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  PERFORM app.assert_visible('rentals', NEW.rental_id);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT ON rental_extensions FOR EACH ROW EXECUTE FUNCTION app.rental_extensions_refs();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.rental_extensions_refs() TO rental_app;
