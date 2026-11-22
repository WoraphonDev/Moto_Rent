-- ตาเจ้าของร้าน (ADR 0002): RLS + กฎที่ฐานข้อมูลบังคับเองของ กะเงินสด · นับรถ · ตัวนับค่าบริการ · ปล่อยรถ/มัดจำ

-- ---------- สัญญาเดิมก่อนมีปุ่มปล่อยรถ: ถือว่าปล่อยแล้วตั้งแต่เวลาเริ่มเช่า (ไม่นับค่าบริการย้อนหลัง) ----------
-- (ปิด trigger กันอ้างข้ามร้านชั่วคราว: migration ไม่มี app.org_id · แก้เฉพาะคอลัมน์ใหม่ของแถวเดิม)
ALTER TABLE rentals DISABLE TRIGGER same_org_refs;
--> statement-breakpoint
UPDATE rentals SET released_at = start_at, released_by = created_by WHERE status <> 'cancelled' AND released_at IS NULL;
--> statement-breakpoint
-- มัดจำของสัญญาที่จบแล้ว ถือว่าคืนแล้ว · สัญญาเดิมที่มียอดมัดจำ ถือเป็นเงินสด
UPDATE rentals SET deposit_method = 'cash' WHERE coalesce(deposit, 0) > 0 AND deposit_method = 'none';
--> statement-breakpoint
UPDATE rentals SET deposit_returned_at = coalesce(returned_at, start_at), deposit_returned_by = coalesce(returned_by, created_by)
  WHERE status <> 'active' AND deposit_method <> 'none' AND deposit_returned_at IS NULL;
--> statement-breakpoint
ALTER TABLE rentals ENABLE TRIGGER same_org_refs;
--> statement-breakpoint

-- ---------- สัญญา: ยกเลิก / ปล่อย / คืนมัดจำ ----------
-- ยกเลิก: พนักงานยกเลิกได้ก่อนกดปล่อย หรือภายใน 15 นาทีหลังกดปล่อย · หลังจากนั้นเจ้าของเท่านั้น
-- ปล่อยแล้วย้อนไม่ได้ · คืนมัดจำแล้วย้อนไม่ได้ · ปล่อยแล้วเปลี่ยนวิธีมัดจำไม่ได้
CREATE OR REPLACE FUNCTION app.rentals_status_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND app.org_role() <> 'owner'
     AND OLD.released_at IS NOT NULL AND OLD.released_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'active' AND NEW.status = 'active' THEN
    RAISE EXCEPTION 'rental_closed' USING ERRCODE = '23514';
  END IF;
  IF OLD.released_at IS NOT NULL AND (NEW.released_at, NEW.released_by) IS DISTINCT FROM (OLD.released_at, OLD.released_by) THEN
    RAISE EXCEPTION 'already_released' USING ERRCODE = '23514';
  END IF;
  IF OLD.deposit_returned_at IS NOT NULL AND (NEW.deposit_returned_at, NEW.deposit_returned_by) IS DISTINCT FROM (OLD.deposit_returned_at, OLD.deposit_returned_by) THEN
    RAISE EXCEPTION 'deposit_already_returned' USING ERRCODE = '23514';
  END IF;
  IF OLD.released_at IS NOT NULL AND app.org_role() <> 'owner'
     AND (NEW.deposit_method, NEW.deposit, NEW.passport_no, NEW.passport_name) IS DISTINCT FROM (OLD.deposit_method, OLD.deposit, OLD.passport_no, OLD.passport_name) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ---------- กะเงินสด: เจ้าของ/ผู้จัดการเห็นทุกกะ · พนักงานเห็นและปิดกะของตัวเอง ----------
ALTER TABLE cash_shifts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON cash_shifts TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON cash_shifts FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND (app.org_role() IN ('owner', 'manager') OR (app.is_member() AND user_id = app.user_id())));
--> statement-breakpoint
CREATE POLICY own_insert ON cash_shifts FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND user_id = app.user_id());
--> statement-breakpoint
CREATE POLICY member_update ON cash_shifts FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND (app.org_role() IN ('owner', 'manager') OR (app.is_member() AND user_id = app.user_id())))
  WITH CHECK (org_id = app.org_id());
--> statement-breakpoint
-- ข้อมูลเปิดกะแก้ไม่ได้ · ปิดแล้วแก้ไม่ได้ ยกเว้นเจ้าของเปิดใหม่ (ล้างยอดปิด + ใส่เหตุผล) · ผู้จัดการปิดกะแทนพนักงานได้
CREATE FUNCTION app.cash_shifts_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF (NEW.user_id, NEW.opened_at, NEW.opening_float, NEW.org_id) IS DISTINCT FROM (OLD.user_id, OLD.opened_at, OLD.opening_float, OLD.org_id) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    IF app.org_role() <> 'owner' THEN RAISE EXCEPTION 'shift_closed' USING ERRCODE = '42501'; END IF;
    IF NEW.closed_at IS NOT NULL OR NEW.reopened_by IS DISTINCT FROM app.user_id() OR NEW.reopen_reason IS NULL THEN
      RAISE EXCEPTION 'shift_closed' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_shifts_guard BEFORE UPDATE ON cash_shifts FOR EACH ROW EXECUTE FUNCTION app.cash_shifts_guard();
--> statement-breakpoint

-- ---------- นับรถ: สมาชิกทุกคนนับได้ · จบรอบแล้วแก้ไม่ได้ ----------
ALTER TABLE fleet_counts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fleet_count_scans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON fleet_counts TO rental_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON fleet_count_scans TO rental_app;
--> statement-breakpoint
CREATE POLICY member_all ON fleet_counts FOR ALL TO rental_app
  USING (org_id = app.org_id() AND app.is_member()) WITH CHECK (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_read ON fleet_count_scans FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_insert ON fleet_count_scans FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND scanned_by = app.user_id());
--> statement-breakpoint
CREATE FUNCTION app.fleet_counts_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF OLD.completed_at IS NOT NULL THEN RAISE EXCEPTION 'count_closed' USING ERRCODE = '23514'; END IF;
  IF (NEW.business_date, NEW.kind, NEW.branch_id, NEW.started_by, NEW.started_at) IS DISTINCT FROM (OLD.business_date, OLD.kind, OLD.branch_id, OLD.started_by, OLD.started_at) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fleet_counts_guard BEFORE UPDATE ON fleet_counts FOR EACH ROW EXECUTE FUNCTION app.fleet_counts_guard();
--> statement-breakpoint
-- สแกนเพิ่มในรอบที่จบแล้วไม่ได้
CREATE FUNCTION app.fleet_scans_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF EXISTS (SELECT 1 FROM fleet_counts c WHERE c.id = NEW.count_id AND c.completed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'count_closed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fleet_scans_guard BEFORE INSERT ON fleet_count_scans FOR EACH ROW EXECUTE FUNCTION app.fleet_scans_guard();
--> statement-breakpoint

-- ---------- ตัวนับค่าบริการ: ร้านอ่านได้ (เจ้าของ/ผู้จัดการ) · เพิ่มได้ผ่านการปล่อย/ยกเลิกเท่านั้น · แก้/ลบไม่ได้ ----------
ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON usage_events TO rental_app;
--> statement-breakpoint
CREATE POLICY admin_read ON usage_events FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager'));
--> statement-breakpoint
-- พนักงานกดปล่อย/ยกเลิกเองได้ จึงเพิ่มแถวได้ · แต่ต้องเป็นรถในสัญญานั้น และต้องตรงกับสถานะของสัญญา (ตรวจใน trigger)
CREATE POLICY member_insert ON usage_events FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND created_by = app.user_id());
--> statement-breakpoint
-- SECURITY DEFINER: พนักงานอ่านตารางนี้ไม่ได้ (RLS) แต่ต้องตรวจรายการปล่อยเดิมได้ · ตรวจเฉพาะสัญญา/ร้านของแถวที่กำลังเพิ่ม
CREATE FUNCTION app.usage_events_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM rental_items ri WHERE ri.rental_id = NEW.rental_id AND ri.asset_id = NEW.asset_id AND ri.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'cross_org_reference: rental_items' USING ERRCODE = '23503';
  END IF;
  -- ยกเลิกคืนได้เฉพาะคันที่นับไปแล้ว และยอดต้องหักลบกันพอดี
  IF NEW.kind = 'reversal' AND NOT EXISTS (
    SELECT 1 FROM usage_events u WHERE u.org_id = NEW.org_id AND u.rental_id = NEW.rental_id AND u.asset_id = NEW.asset_id AND u.kind = 'release' AND u.amount = -NEW.amount
  ) THEN
    RAISE EXCEPTION 'usage_reversal_invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'reversal' AND NOT EXISTS (
    SELECT 1 FROM rentals r WHERE r.org_id = NEW.org_id AND r.id = NEW.rental_id AND r.released_at >= now() - interval '15 minutes'
  ) THEN
    RAISE EXCEPTION 'usage_reversal_too_late' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER usage_events_guard BEFORE INSERT ON usage_events FOR EACH ROW EXECUTE FUNCTION app.usage_events_guard();
--> statement-breakpoint

-- ---------- กันอ้างข้อมูลข้ามร้าน (คัดลอกจาก 0013 + ตารางใหม่) ----------
CREATE OR REPLACE FUNCTION app.same_org_refs() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF TG_TABLE_NAME = 'asset_types' THEN
    IF TG_OP = 'INSERT' OR NEW.cover_media_id IS DISTINCT FROM OLD.cover_media_id THEN
      PERFORM app.assert_cover(NEW.cover_media_id, NULL, NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'assets' THEN
    PERFORM app.assert_visible('asset_types', NEW.asset_type_id); PERFORM app.assert_visible('branches', NEW.branch_id);
    IF TG_OP = 'INSERT' OR NEW.cover_media_id IS DISTINCT FROM OLD.cover_media_id THEN
      PERFORM app.assert_cover(NEW.cover_media_id, NEW.id, NULL);
    END IF;
  ELSIF TG_TABLE_NAME = 'asset_variants' THEN
    PERFORM app.assert_visible('asset_types', NEW.asset_type_id);
  ELSIF TG_TABLE_NAME = 'rentals' THEN
    PERFORM app.assert_visible('customers', NEW.customer_id); PERFORM app.assert_visible('branches', NEW.branch_id);
    PERFORM app.assert_visible('bookings', NEW.booking_id);
  ELSIF TG_TABLE_NAME = 'rental_items' THEN
    PERFORM app.assert_visible('rentals', NEW.rental_id); PERFORM app.assert_visible('asset_types', NEW.asset_type_id);
    PERFORM app.assert_visible('assets', NEW.asset_id); PERFORM app.assert_visible('asset_variants', NEW.variant_id);
  ELSIF TG_TABLE_NAME = 'bills' THEN
    PERFORM app.assert_visible('customers', NEW.customer_id);
  ELSIF TG_TABLE_NAME = 'bill_lines' THEN
    PERFORM app.assert_visible('bills', NEW.bill_id); PERFORM app.assert_visible('rentals', NEW.rental_id);
  ELSIF TG_TABLE_NAME = 'payments' THEN
    PERFORM app.assert_visible('bills', NEW.bill_id);
  ELSIF TG_TABLE_NAME = 'media' THEN
    PERFORM app.assert_visible('rentals', NEW.rental_id); PERFORM app.assert_visible('customers', NEW.customer_id);
    PERFORM app.assert_visible('assets', NEW.asset_id); PERFORM app.assert_visible('maintenance_records', NEW.maintenance_id);
    PERFORM app.assert_visible('asset_types', NEW.asset_type_id);
  ELSIF TG_TABLE_NAME = 'maintenance_records' THEN
    PERFORM app.assert_visible('assets', NEW.asset_id);
  ELSIF TG_TABLE_NAME = 'stock_adjustments' THEN
    PERFORM app.assert_visible('asset_variants', NEW.variant_id);
  ELSIF TG_TABLE_NAME = 'booking_items' THEN
    PERFORM app.assert_visible('bookings', NEW.booking_id); PERFORM app.assert_visible('asset_types', NEW.asset_type_id);
    PERFORM app.assert_visible('assets', NEW.asset_id); PERFORM app.assert_visible('asset_variants', NEW.variant_id);
  ELSIF TG_TABLE_NAME = 'bookings' THEN
    PERFORM app.assert_visible('customers', NEW.customer_id); PERFORM app.assert_visible('rentals', NEW.rental_id);
  ELSIF TG_TABLE_NAME = 'cash_shifts' THEN
    PERFORM app.assert_visible('branches', NEW.branch_id);
  ELSIF TG_TABLE_NAME = 'fleet_counts' THEN
    PERFORM app.assert_visible('branches', NEW.branch_id);
  ELSIF TG_TABLE_NAME = 'fleet_count_scans' THEN
    PERFORM app.assert_visible('fleet_counts', NEW.count_id); PERFORM app.assert_visible('assets', NEW.asset_id);
  ELSIF TG_TABLE_NAME = 'usage_events' THEN
    PERFORM app.assert_visible('rentals', NEW.rental_id); PERFORM app.assert_visible('assets', NEW.asset_id);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT OR UPDATE ON cash_shifts FOR EACH ROW EXECUTE FUNCTION app.same_org_refs();
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT OR UPDATE ON fleet_counts FOR EACH ROW EXECUTE FUNCTION app.same_org_refs();
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT ON fleet_count_scans FOR EACH ROW EXECUTE FUNCTION app.same_org_refs();
--> statement-breakpoint
CREATE TRIGGER same_org_refs BEFORE INSERT ON usage_events FOR EACH ROW EXECUTE FUNCTION app.same_org_refs();
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO rental_app;
