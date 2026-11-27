-- QA U15 · ที่พักที่ระบบสร้างให้ลูกค้าที่มีเลขห้องแบบเก่า เดิมชื่อ "โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)" ฟังเป็นข้อความภายในระบบ
-- เปลี่ยนเป็น "ที่พักคู่ค้า" (ระบุด้วย is_legacy อยู่แล้ว ชื่อไม่มีผลกับสิทธิ์) · ชื่อซ้ำกับที่เจ้าของตั้งเอง = เติมเลขท้าย
-- เปลี่ยนเฉพาะที่ยังเป็นชื่อเดิม (เจ้าของแก้ชื่อแล้วไม่แตะ) และสัญญาที่บันทึกชื่อเดิมไว้
-- สัญญาที่ปล่อยรถแล้วล็อกที่พักไว้ (rentals_stay_guard) และ same_org_refs ต้องมีบริบทร้าน · ปิดชั่วคราวเฉพาะการเปลี่ยนชื่อนี้ เหมือน 0058
-- (เปลี่ยนแค่ stay_name ภายในร้านเดียวกัน ไม่แตะ id อ้างอิง)
ALTER TABLE rentals DISABLE TRIGGER same_org_refs;
--> statement-breakpoint
ALTER TABLE rentals DISABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
DO $$
DECLARE a record; nm text; n int;
BEGIN
  FOR a IN SELECT id, org_id FROM accommodations WHERE is_legacy AND name LIKE 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)%' LOOP
    n := 0;
    LOOP
      nm := 'ที่พักคู่ค้า' || CASE WHEN n > 0 THEN ' ' || n ELSE '' END;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM accommodations WHERE org_id = a.org_id AND id <> a.id AND lower(btrim(name)) = lower(nm));
      n := n + 1;
    END LOOP;
    UPDATE accommodations SET name = nm WHERE id = a.id;
    UPDATE rentals SET stay_name = nm WHERE stay_accommodation_id = a.id AND stay_name LIKE 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)%';
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER same_org_refs;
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
      VALUES (o, 'ที่พักคู่ค้า' || CASE WHEN n > 0 THEN ' ' || n ELSE '' END, true, true, true)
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
