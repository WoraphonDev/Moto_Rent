-- ADR 0004 ขั้น 2 (ต่อ) · ผู้ตรวจอิสระรอบ 1 + "ย้ายรุ่นเดิมที่จับคู่ได้ ที่เหลือเข้าคิวให้ ops"

-- ---------- ชื่อรุ่นบนรถมาจากข้อมูลหลักเสมอ ----------
-- รถที่ชี้รุ่น (model_id) ได้ชื่อรุ่นจากข้อมูลหลักตอนบันทึก · FOR SHARE รอการเปลี่ยนชื่อรุ่นที่ยังไม่ commit
-- (กันร้านบันทึกพร้อมทีมงานเปลี่ยนชื่อ แล้วรถค้างชื่อเก่า)
CREATE FUNCTION app.assets_model_name() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE m_name text;
BEGIN
  IF NEW.model_id IS NOT NULL THEN
    SELECT m.name INTO m_name FROM platform.vehicle_models m WHERE m.id = NEW.model_id FOR SHARE;
    IF m_name IS NOT NULL THEN NEW.model := m_name; END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assets_model_name() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER assets_model_name BEFORE INSERT OR UPDATE OF model_id, model ON assets
  FOR EACH ROW EXECUTE FUNCTION app.assets_model_name();
--> statement-breakpoint

-- ---------- ทีมงาน: อ่านคำขอทีละรายการ (ไม่ติดเพดานของคิว) ----------
CREATE FUNCTION platform.model_request_get(req_in uuid)
RETURNS TABLE (id uuid, org_id uuid, shop text, brand_id uuid, brand text, model_name text, note text, status text,
               resolved_model_id uuid, requested_by text, assets int, created_at timestamptz, resolved_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT r.id, r.org_id, o.name, r.brand_id, coalesce(b.name, r.brand_name), r.model_name, r.note, r.status, r.resolved_model_id, u.display_name,
          (SELECT count(*)::int FROM assets a WHERE a.model_request_id = r.id), r.created_at, r.resolved_at
     FROM vehicle_model_requests r JOIN orgs o ON o.id = r.org_id JOIN users u ON u.id = r.requested_by
     LEFT JOIN platform.vehicle_brands b ON b.id = r.brand_id
    WHERE r.id = req_in $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.model_request_get(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.model_request_get(uuid) TO rental_platform;
--> statement-breakpoint

-- ---------- คีย์เทียบชื่อรุ่น ----------
-- ไม่สนตัวพิมพ์ ช่องว่าง ขีด สี ปี "cc" และ i ท้ายตัวเลข: "Click125i" = "Click 125" = "click-125 ขาว 2019"
CREATE FUNCTION app.vehicle_model_key(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS
$$ SELECT regexp_replace(
         regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(lower(coalesce(t, '')), '(สี)?(น้ำเงิน|น้ำตาล|ดำ|ขาว|เทา|เงิน|แดง|ฟ้า|เขียว|เหลือง|ส้ม|ชมพู|ม่วง|ครีม)', ' ', 'g'),
               '\m(black|white|grey|gray|silver|red|blue|navy|green|yellow|orange|pink|purple|brown|cream)\M', ' ', 'g'),
             '\m(19[89][0-9]|20[0-9][0-9])\M', ' ', 'g'),
           '([0-9])\s*(cc|i)\M', '\1', 'g'),
         '[^a-z0-9]+', '', 'g') $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.vehicle_model_key(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.vehicle_model_key(text) TO rental_app, rental_platform;
--> statement-breakpoint

-- ---------- ร้านยังต้องระบุแบรนด์ทุกครั้ง · คำขอจากข้อมูลเดิม (from_legacy) สร้างใน migration นี้เท่านั้น ----------
DROP POLICY admin_insert ON vehicle_model_requests;
--> statement-breakpoint
CREATE POLICY admin_insert ON vehicle_model_requests FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager') AND requested_by = app.user_id()
    AND status = 'pending' AND resolved_model_id IS NULL AND resolved_by IS NULL AND resolved_at IS NULL AND NOT from_legacy);

-- ---------- ย้ายรุ่นที่พิมพ์ไว้ก่อนมีรายการ ----------
-- ย้ายไป 0091 (ฟังก์ชัน app.import_legacy_vehicle_models · มีเทสต์) ตามผู้ตรวจอิสระรอบ 2
-- ไฟล์นี้เคยรันบนฐานทดสอบในเครื่องเท่านั้น (ยังไม่ commit/ไม่เคยขึ้นเซิร์ฟเวอร์) จึงตัดส่วนข้อมูลออกได้ ไม่ให้เซิร์ฟเวอร์รันแบบเก่า
