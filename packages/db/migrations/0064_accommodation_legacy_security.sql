-- Codex 2a/2b รอบ 3 · ที่พัก "ย้ายจากข้อมูลเดิม" ระบุด้วย is_legacy (ถาวร) แทนชื่อที่เจ้าของแก้ได้
-- ที่สร้างจาก 0057/0058 (ยังไม่เคยเปลี่ยนชื่อ เพราะเพิ่งสร้าง) = is_legacy
UPDATE accommodations SET is_legacy = true WHERE name = 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)';
--> statement-breakpoint
-- แอปเพิ่ม/แก้ได้เฉพาะช่องของเจ้าของ · is_legacy ตั้งได้จากฟังก์ชันของระบบเท่านั้น
REVOKE INSERT, UPDATE ON accommodations FROM rental_app;
--> statement-breakpoint
GRANT INSERT (id, org_id, name, pay_later, no_deposit, active, sort_order, created_at) ON accommodations TO rental_app;
--> statement-breakpoint
GRANT UPDATE (name, pay_later, no_deposit, active, sort_order) ON accommodations TO rental_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.legacy_hotel_accommodation() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE o uuid := app.org_id(); v uuid; n int := 0;
BEGIN
  IF o IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT id INTO v FROM accommodations WHERE org_id = o AND is_legacy;
  IF v IS NOT NULL THEN RETURN v; END IF;
  -- ยังไม่มี: สร้างครั้งเดียว · ชื่อชนกับที่เจ้าของตั้งไว้ → เติมเลขท้าย
  LOOP
    BEGIN
      INSERT INTO accommodations (org_id, name, pay_later, no_deposit, is_legacy)
      VALUES (o, 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)' || CASE WHEN n > 0 THEN ' ' || n ELSE '' END, true, true, true)
      RETURNING id INTO v;
      RETURN v;
    EXCEPTION WHEN unique_violation THEN
      SELECT id INTO v FROM accommodations WHERE org_id = o AND is_legacy;
      IF v IS NOT NULL THEN RETURN v; END IF;
      n := n + 1;
      IF n > 20 THEN RAISE; END IF;
    END;
  END LOOP;
END $$;
