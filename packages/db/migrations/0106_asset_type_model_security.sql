-- ประเภทเลือกรุ่นรถจากข้อมูลหลัก (mock "เพิ่มประเภท: เลือกรุ่นจากรายการ" เจ้าของอนุมัติ 3 ธ.ค. 2569)
-- สิทธิ์แก้ asset_types เดิมเป็นของเจ้าของ/ผู้จัดการอยู่แล้ว (admin_insert / admin_update) · คอลัมน์ใหม่ใช้กฎเดียวกัน

-- คำขอเพิ่มรุ่นที่ผูกกับประเภทต้องเป็นของร้านเดียวกัน (แบบเดียวกับ assets_model_request_guard)
CREATE FUNCTION app.asset_types_model_request_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.model_request_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM vehicle_model_requests r WHERE r.id = NEW.model_request_id AND r.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'cross_org_reference: vehicle_model_requests' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER asset_types_model_request_guard BEFORE INSERT OR UPDATE OF model_request_id ON asset_types
  FOR EACH ROW EXECUTE FUNCTION app.asset_types_model_request_guard();
--> statement-breakpoint

-- ตัดสินคำขอ: approved/matched → ประเภทที่ผูกคำขอนี้ชี้ไปรุ่นจริงด้วย (ชื่อประเภทร้านตั้งเอง ไม่แตะ)
-- rejected: ประเภทคงคำขอไว้ (หน้าเว็บบอก "ทีมงานไม่เพิ่ม" ให้ร้านเลือกรุ่นใหม่) เหมือนรถ
-- คืนค่าเดิม: จำนวนรถที่ถูกปรับ
CREATE OR REPLACE FUNCTION platform.model_request_resolve(req_in uuid, operator_in uuid, action_in text, model_in uuid)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE r vehicle_model_requests%ROWTYPE; m_name text; n int := 0; prev text;
BEGIN
  IF action_in NOT IN ('approved', 'matched', 'rejected') THEN RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM vehicle_model_requests WHERE id = req_in FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN RETURN NULL; END IF;
  IF action_in = 'rejected' THEN
    UPDATE vehicle_model_requests SET status = 'rejected', resolved_by = operator_in, resolved_at = now() WHERE id = r.id;
    RETURN 0;
  END IF;
  SELECT m.name INTO m_name FROM platform.vehicle_models m WHERE m.id = model_in AND m.active;
  IF m_name IS NULL THEN RAISE EXCEPTION 'model_not_found' USING ERRCODE = '23503'; END IF;
  UPDATE vehicle_model_requests SET status = action_in, resolved_model_id = model_in, resolved_by = operator_in, resolved_at = now() WHERE id = r.id;
  prev := current_setting('app.org_id', true);
  PERFORM set_config('app.org_id', r.org_id::text, true);
  UPDATE assets SET model_id = model_in, model = m_name, model_request_id = NULL WHERE model_request_id = r.id AND org_id = r.org_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE asset_types SET model_id = model_in, model_request_id = NULL WHERE model_request_id = r.id AND org_id = r.org_id;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN n;
END $$;
