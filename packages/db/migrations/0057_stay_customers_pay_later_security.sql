-- หน้าตาใหม่ ช่วง 2a/2b · ที่พักคู่ค้า · เหตุผลจ่ายภายหลัง · ที่พักติดสัญญา · ลูกค้าไทย/ต่างชาติ
-- ข้อมูลเดิมไม่หาย: คอลัมน์ห้องโรงแรมของลูกค้ายังอยู่ · สัญญาที่เปิดอยู่ได้ที่พักคู่ค้าที่ให้ผลเท่ากฎเดิม

-- ---------- ตารางใหม่: ทุกคนในร้านอ่านได้ (พนักงานเลือกตอนปล่อยเช่า) · เพิ่ม/แก้ = เจ้าของเท่านั้น ----------
-- ไม่มีลบ: สัญญาเก่าอ้างถึง · ปิด (active = false) / ซ่อน (hidden = true) แทน
ALTER TABLE accommodations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pay_later_reasons ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON accommodations, pay_later_reasons TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON accommodations FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON accommodations FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON accommodations FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY member_read ON pay_later_reasons FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON pay_later_reasons FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON pay_later_reasons FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint

-- ---------- เหตุผลตั้งต้นของทุกร้าน (ร้านเดิม + ร้านใหม่ทุกช่องทางที่สร้างร้าน) ----------
CREATE FUNCTION app.seed_pay_later_reasons(o uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ INSERT INTO pay_later_reasons (org_id, label, sort_order, partner_default) VALUES
     (o, 'แขกที่พักคู่ค้า · จ่ายตอนเช็คเอาท์', 1, true),
     (o, 'ลูกค้าประจำ', 2, false),
     (o, 'รอโอนจากต่างประเทศ', 3, false),
     (o, 'ลืมกระเป๋าเงิน', 4, false)
   ON CONFLICT DO NOTHING $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.seed_pay_later_reasons(uuid) FROM PUBLIC;
--> statement-breakpoint
SELECT app.seed_pay_later_reasons(id) FROM orgs;
--> statement-breakpoint
CREATE FUNCTION app.orgs_seed_defaults() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ BEGIN
  PERFORM app.seed_pay_later_reasons(NEW.id);
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.orgs_seed_defaults() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER orgs_seed_defaults AFTER INSERT ON orgs FOR EACH ROW EXECUTE FUNCTION app.orgs_seed_defaults();
--> statement-breakpoint

-- ---------- ข้อมูลเดิม ----------
-- ร้านที่มีลูกค้ามีเลขห้อง → ที่พักคู่ค้า 1 แห่ง (จ่ายภายหลังได้ + ไม่ต้องมัดจำ = เท่ากฎ "มีเลขห้อง" เดิม)
INSERT INTO accommodations (org_id, name, pay_later, no_deposit, sort_order)
SELECT DISTINCT c.org_id, 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)', true, true, 0
FROM customers c WHERE btrim(coalesce(c.hotel_room, '')) <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- สัญญาที่ยังเปิด: ที่พักของลูกค้าย้ายมาติดสัญญา (trigger กันอ้างข้ามร้านอ่าน app.org_id() ซึ่งไม่มีตอน migrate → ปิดชั่วคราว)
ALTER TABLE rentals DISABLE TRIGGER same_org_refs;
--> statement-breakpoint
UPDATE rentals r
SET stay_accommodation_id = a.id, stay_name = a.name, stay_room = btrim(c.hotel_room), stay_checkout_date = c.checkout_date,
    stay_pay_later = a.pay_later, stay_no_deposit = a.no_deposit
FROM customers c, accommodations a
WHERE r.customer_id = c.id AND r.status = 'active' AND btrim(coalesce(c.hotel_room, '')) <> ''
  AND a.org_id = r.org_id AND a.name = 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)';
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER same_org_refs;
--> statement-breakpoint
-- เบอร์สำหรับหาลูกค้าซ้ำ (กติกาเดียวกับ core normalizePhone)
WITH d AS (SELECT id, regexp_replace(coalesce(phone, ''), '\D', '', 'g') AS x FROM customers),
     e AS (SELECT id, CASE WHEN x LIKE '00%' THEN substr(x, 3) ELSE x END AS x FROM d)
UPDATE customers c
SET phone_norm = CASE WHEN e.x ~ '^0[0-9]{8,9}$' THEN '66' || substr(e.x, 2) WHEN length(e.x) >= 8 THEN e.x END
FROM e WHERE e.id = c.id;
--> statement-breakpoint

-- ---------- ที่พักและเหตุผลติดสัญญา ----------
-- ตอนสร้าง: อ้างได้เฉพาะของร้านตัวเอง · สิทธิ์คู่ค้าและชื่อที่พักอ่านจากรายการจริง ณ ตอนนั้น (เครื่องส่งมาเองไม่ได้)
-- หลังสร้าง: ที่พัก สิทธิ์คู่ค้า และเหตุผลจ่ายภายหลัง แก้ไม่ได้ (เป็นที่มาของเงื่อนไขเงิน) · ห้อง/วันเช็คเอาท์แก้ได้
CREATE FUNCTION app.rentals_stay_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE acc accommodations%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.assert_visible('pay_later_reasons', NEW.pay_later_reason_id);
    IF NEW.stay_accommodation_id IS NULL THEN
      NEW.stay_pay_later := NULL;
      NEW.stay_no_deposit := NULL;
    ELSE
      SELECT * INTO acc FROM accommodations WHERE id = NEW.stay_accommodation_id AND org_id = app.org_id();
      IF NOT found THEN RAISE EXCEPTION 'cross_org_reference: accommodations' USING ERRCODE = '23503'; END IF;
      NEW.stay_pay_later := acc.pay_later;
      NEW.stay_no_deposit := acc.no_deposit;
      NEW.stay_name := acc.name;
    END IF;
  ELSIF (NEW.stay_accommodation_id, NEW.stay_name, NEW.stay_pay_later, NEW.stay_no_deposit, NEW.pay_later_reason_id, NEW.pay_later_reason_text)
        IS DISTINCT FROM (OLD.stay_accommodation_id, OLD.stay_name, OLD.stay_pay_later, OLD.stay_no_deposit, OLD.pay_later_reason_id, OLD.pay_later_reason_text) THEN
    RAISE EXCEPTION 'stay_frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER rentals_stay_guard BEFORE INSERT OR UPDATE ON rentals FOR EACH ROW EXECUTE FUNCTION app.rentals_stay_guard();
