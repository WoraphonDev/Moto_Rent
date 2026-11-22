-- รายการหักยอดตอนยกเลิกสัญญา (kind = cancel) · ADR 0002 ให้พนักงานยกเลิกได้ก่อนปล่อย/ภายใน 15 นาที
-- เดิมใช้ kind = discount จึงติดเพดานส่วนลดของพนักงาน · แยกชนิดแล้วฐานข้อมูลบังคับเอง:
-- ต้องอ้างสัญญาที่ "ยกเลิกแล้ว" และหักได้ไม่เกินยอดของสัญญานั้นในบิลนี้ (หักซ้ำไม่ได้)
CREATE OR REPLACE FUNCTION app.bill_lines_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; cap bigint; given bigint; rental_total bigint;
BEGIN
  SELECT status INTO st FROM bills WHERE id = NEW.bill_id FOR UPDATE;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'bill_closed' USING ERRCODE = '23514'; END IF;
  IF NEW.kind = 'discount' AND app.org_role() <> 'owner' THEN
    cap := app.discount_cap();
    SELECT coalesce(-sum(l.amount), 0) INTO given FROM bill_lines l
      JOIN memberships m ON m.user_id = l.created_by AND m.org_id = l.org_id
      WHERE l.bill_id = NEW.bill_id AND l.kind = 'discount' AND m.role <> 'owner';
    IF given - NEW.amount > cap THEN RAISE EXCEPTION 'discount_over_limit' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NEW.kind = 'cancel' THEN
    IF NEW.rental_id IS NULL OR NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = NEW.rental_id AND r.status = 'cancelled') THEN
      RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(sum(l.amount), 0) INTO rental_total FROM bill_lines l WHERE l.bill_id = NEW.bill_id AND l.rental_id = NEW.rental_id;
    IF -NEW.amount > rental_total THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
