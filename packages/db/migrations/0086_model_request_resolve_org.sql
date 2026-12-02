-- ADR 0004 ขั้น 2: ตัดสินคำขอแล้วแก้รถของร้าน ต้องตั้ง app.org_id เป็นร้านเจ้าของคำขอระหว่างแก้ (ตัวกันอ้างอิงข้ามร้าน same_org_refs อ่านค่านี้)
-- แบบเดียวกับ platform.support_update · คืนค่าเดิมเมื่อจบ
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
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN n;
END $$;
