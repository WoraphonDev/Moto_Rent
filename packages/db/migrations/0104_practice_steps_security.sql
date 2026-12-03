-- โหมดฝึกปล่อยรถ (ร้านเปิดใช้เอง ส่วนที่ 3): บันทึกแค่ใครฝึกขั้นไหนเสร็จ
-- บันทึก/แก้ได้เฉพาะของตัวเอง · อ่านของตัวเอง · เจ้าของ/ผู้จัดการอ่านได้ทั้งร้าน (คอลัมน์ "ฝึกปล่อยรถ" หน้าพนักงาน) · ไม่มีลบ
ALTER TABLE practice_steps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON practice_steps TO rental_app;
--> statement-breakpoint
CREATE POLICY read_own_or_manage ON practice_steps FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND (user_id = app.user_id() OR app.org_role() IN ('owner', 'manager')));
--> statement-breakpoint
CREATE POLICY insert_own ON practice_steps FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND user_id = app.user_id());
--> statement-breakpoint
CREATE POLICY update_own ON practice_steps FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND user_id = app.user_id())
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND user_id = app.user_id());
--> statement-breakpoint
-- แก้ได้แค่เวลาล่าสุด (เวลาแรกที่ฝึกเสร็จ/ขั้น/คน/ร้าน คงเดิม)
CREATE FUNCTION app.practice_steps_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF (NEW.org_id, NEW.user_id, NEW.step, NEW.first_done_at) IS DISTINCT FROM (OLD.org_id, OLD.user_id, OLD.step, OLD.first_done_at) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER practice_steps_guard BEFORE UPDATE ON practice_steps FOR EACH ROW EXECUTE FUNCTION app.practice_steps_guard();
