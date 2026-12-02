-- ADR 0004 ขั้น 2: ทีมงานเปลี่ยนชื่อรุ่นในข้อมูลหลัก → ชื่อที่แสดงบนรถของทุกร้านที่ใช้รุ่นนี้เปลี่ยนตาม (assets.model)
-- ไล่ทีละร้าน ตั้ง app.org_id ระหว่างแก้ (ตัวกันอ้างอิงข้ามร้านอ่านค่านี้) · คืนค่าเดิมเมื่อจบ
CREATE FUNCTION platform.vehicle_model_renamed(model_in uuid)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE m_name text; org uuid; n int := 0; k int; prev text;
BEGIN
  SELECT m.name INTO m_name FROM platform.vehicle_models m WHERE m.id = model_in;
  IF m_name IS NULL THEN RETURN 0; END IF;
  prev := current_setting('app.org_id', true);
  FOR org IN SELECT DISTINCT a.org_id FROM assets a WHERE a.model_id = model_in AND a.model IS DISTINCT FROM m_name LOOP
    PERFORM set_config('app.org_id', org::text, true);
    UPDATE assets SET model = m_name WHERE model_id = model_in AND org_id = org AND model IS DISTINCT FROM m_name;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.vehicle_model_renamed(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.vehicle_model_renamed(uuid) TO rental_platform;
