-- Codex 2a/2b รอบ 2
-- (2) สัญญาที่บันทึกที่พักไว้ชัดเจนก่อนมี stay_recorded (เลือกที่พัก/พิมพ์ชื่อที่ไม่ใช่ข้อมูลเดิม) = บันทึกแล้ว · ไม่ดึงห้องของลูกค้ามาปน
ALTER TABLE rentals DISABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
ALTER TABLE rentals DISABLE TRIGGER same_org_refs;
--> statement-breakpoint
UPDATE rentals SET stay_recorded = true
WHERE NOT stay_recorded AND (stay_accommodation_id IS NOT NULL OR stay_name IS NOT NULL OR stay_room IS NOT NULL OR stay_checkout_date IS NOT NULL)
  AND stay_name IS DISTINCT FROM 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)';
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER same_org_refs;
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER rentals_stay_guard;
--> statement-breakpoint
-- (4) เลขเอกสาร: ตัวใหญ่ก่อนแล้วค่อยตัด (ลำดับเดียวกับ core normalizeDocNo) · API รับเฉพาะ A–Z 0–9 ช่องว่าง . - /
CREATE OR REPLACE FUNCTION app.customers_norm() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE x text;
BEGIN
  x := regexp_replace(coalesce(NEW.phone, ''), '\D', '', 'g');
  IF x LIKE '00%' THEN x := substr(x, 3); END IF;
  IF x ~ '^0[0-9]{8,9}$' THEN x := '66' || substr(x, 2); END IF;
  NEW.phone_norm := CASE WHEN length(x) >= 8 THEN x END;
  x := regexp_replace(upper(coalesce(NEW.doc_no, '')), '[^A-Z0-9]', '', 'g');
  NEW.doc_no_norm := CASE WHEN length(x) >= 4 THEN x END;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- (3) คำนวณค่าเทียบใหม่ให้ลูกค้าที่มีอยู่ทุกคน (รวมที่สร้างจากหน้าจองก่อนมี trigger)
UPDATE customers SET phone = phone, doc_no = doc_no;
