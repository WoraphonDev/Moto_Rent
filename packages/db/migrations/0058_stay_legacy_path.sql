-- ช่วง 2a (ต่อ) · กฎเดิม "มีเลขห้อง = แขกโรงแรม" ให้ได้ผลเท่าเดิมและเก็บติดสัญญา
-- 1) เครื่องรุ่นเก่า (ไม่ส่งที่พักมา) + ลูกค้ามีเลขห้อง → ใช้ที่พักคู่ค้า "ย้ายจากข้อมูลเดิม" ของร้าน (สร้างให้ถ้ายังไม่มี)
--    ทุกคนในร้านเรียกได้ (พนักงานปล่อยเช่า) แต่สร้างได้แค่แถวนี้ของร้านตัวเอง · ชื่อ/สิทธิ์เดิม = จ่ายภายหลังได้ + ไม่ต้องมัดจำ
CREATE FUNCTION app.legacy_hotel_accommodation() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE o uuid := app.org_id(); v uuid;
BEGIN
  IF o IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO accommodations (org_id, name, pay_later, no_deposit) VALUES (o, 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)', true, true) ON CONFLICT DO NOTHING;
  SELECT id INTO v FROM accommodations WHERE org_id = o AND lower(btrim(name)) = lower('โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)');
  RETURN v;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.legacy_hotel_accommodation() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.legacy_hotel_accommodation() TO rental_app;
--> statement-breakpoint
-- 2) สัญญาที่จบแล้ว (0057 ย้ายเฉพาะที่เปิดอยู่) แต่บิลอาจยังค้าง: สิทธิ์คู่ค้าเดิมติดสัญญาด้วย ("ต้องดู" ของภาพรวมร้านได้ผลเท่าเดิม)
--    ห้องไม่ย้าย (ไม่รู้ว่าตอนนั้นพักห้องไหน)
INSERT INTO accommodations (org_id, name, pay_later, no_deposit, sort_order)
SELECT DISTINCT c.org_id, 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)', true, true, 0
FROM rentals r JOIN customers c ON c.id = r.customer_id
WHERE r.stay_accommodation_id IS NULL AND r.stay_name IS NULL AND btrim(coalesce(c.hotel_room, '')) <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE rentals DISABLE TRIGGER same_org_refs;
--> statement-breakpoint
ALTER TABLE rentals DISABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
UPDATE rentals r
SET stay_accommodation_id = a.id, stay_name = a.name, stay_pay_later = a.pay_later, stay_no_deposit = a.no_deposit
FROM customers c, accommodations a
WHERE r.customer_id = c.id AND r.stay_accommodation_id IS NULL AND r.stay_name IS NULL AND btrim(coalesce(c.hotel_room, '')) <> ''
  AND a.org_id = r.org_id AND lower(btrim(a.name)) = lower('โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)');
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER same_org_refs;
