-- Codex 2a/2b รอบ 1
-- (1) stay_recorded แก้ไม่ได้หลังสร้าง (เป็นตัวบอกว่าใช้ห้องของสัญญาหรือของลูกค้า)
CREATE OR REPLACE FUNCTION app.rentals_stay_guard() RETURNS trigger LANGUAGE plpgsql AS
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
  ELSIF (NEW.stay_accommodation_id, NEW.stay_name, NEW.stay_pay_later, NEW.stay_no_deposit, NEW.pay_later_reason_id, NEW.pay_later_reason_text, NEW.stay_recorded)
        IS DISTINCT FROM (OLD.stay_accommodation_id, OLD.stay_name, OLD.stay_pay_later, OLD.stay_no_deposit, OLD.pay_later_reason_id, OLD.pay_later_reason_text, OLD.stay_recorded) THEN
    RAISE EXCEPTION 'stay_frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- (2) ค่าเทียบหาลูกค้าซ้ำคำนวณที่ฐานข้อมูลทุกช่องทาง (หน้าจอง · API · นำเข้า) · กติกาเดียวกับ core normalizePhone / normalizeDocNo
CREATE FUNCTION app.customers_norm() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE x text;
BEGIN
  x := regexp_replace(coalesce(NEW.phone, ''), '\D', '', 'g');
  IF x LIKE '00%' THEN x := substr(x, 3); END IF;
  IF x ~ '^0[0-9]{8,9}$' THEN x := '66' || substr(x, 2); END IF;
  NEW.phone_norm := CASE WHEN length(x) >= 8 THEN x END;
  x := upper(regexp_replace(coalesce(NEW.doc_no, ''), '[^A-Za-z0-9]', '', 'g'));
  NEW.doc_no_norm := CASE WHEN length(x) >= 4 THEN x END;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER customers_norm BEFORE INSERT OR UPDATE OF phone, doc_no, phone_norm, doc_no_norm ON customers FOR EACH ROW EXECUTE FUNCTION app.customers_norm();
