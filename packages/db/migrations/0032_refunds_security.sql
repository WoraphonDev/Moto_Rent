-- Q9 · คืนเงินลูกค้า: RLS ต่อร้าน · เพิ่มได้อย่างเดียว · ตรวจสิทธิ์และยอดที่ฐานข้อมูลอีกชั้น
-- สิทธิ์: เจ้าของ/ผู้จัดการ เสมอ · พนักงาน เฉพาะบิลที่มีการยกเลิกสัญญาแบบที่พนักงานทำได้ (ก่อนปล่อย หรือภายใน 15 นาที = มีค่าบริการคืน)
-- ยอด: รวมที่คืนแล้ว (รวมรายการนี้) ต้องไม่เกิน เงินที่รับ − ยอดรวมบิล
ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON refunds TO rental_app;
--> statement-breakpoint
CREATE POLICY member_insert ON refunds FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND refunded_by = app.user_id());
--> statement-breakpoint
CREATE POLICY member_read ON refunds FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE FUNCTION app.refunds_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; total bigint; paid bigint; done bigint;
BEGIN
  PERFORM app.assert_visible('bills', NEW.bill_id);
  SELECT status INTO st FROM bills WHERE id = NEW.bill_id;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'bill_closed' USING ERRCODE = '23514'; END IF;
  IF app.org_role() NOT IN ('owner', 'manager') AND NOT EXISTS (
      SELECT 1 FROM bill_lines l JOIN rentals r ON r.id = l.rental_id
       WHERE l.bill_id = NEW.bill_id AND l.kind = 'cancel'
         AND (r.released_at IS NULL OR EXISTS (SELECT 1 FROM usage_events e WHERE e.rental_id = r.id AND e.kind = 'reversal'))) THEN
    RAISE EXCEPTION 'refund_owner_or_manager' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO total FROM bill_lines WHERE bill_id = NEW.bill_id;
  SELECT coalesce(sum(amount), 0) INTO paid FROM payments WHERE bill_id = NEW.bill_id;
  SELECT coalesce(sum(amount), 0) INTO done FROM refunds WHERE bill_id = NEW.bill_id;
  IF done + NEW.amount > paid - total THEN RAISE EXCEPTION 'refund_over_due' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER refunds_guard BEFORE INSERT ON refunds FOR EACH ROW EXECUTE FUNCTION app.refunds_guard();
--> statement-breakpoint
CREATE FUNCTION app.refunds_immutable() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'refunds is append-only'; END $$;
--> statement-breakpoint
CREATE TRIGGER refunds_no_change BEFORE UPDATE OR DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION app.refunds_immutable();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.refunds_guard(), app.refunds_immutable() TO rental_app;
