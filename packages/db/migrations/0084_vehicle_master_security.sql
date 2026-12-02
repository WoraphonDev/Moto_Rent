-- ADR 0004 ขั้น 2 · ข้อมูลหลักรุ่นรถ: สิทธิ์ · RLS ของคำขอจากร้าน · ฟังก์ชันของร้านและทีมงาน · ข้อมูลตั้งต้น
-- ร้าน (rental_app) อ่านข้อมูลหลักผ่าน app.vehicle_catalog() เท่านั้น (ไม่มีสิทธิ์ใน schema platform)
-- ทีมงาน (rental_platform) อ่าน/เพิ่ม/แก้ข้อมูลหลักได้ตรง · ลบไม่ได้ · อ่าน/ตัดสินคำขอของร้านผ่าน platform.model_request_*

GRANT SELECT, INSERT, UPDATE ON platform.vehicle_brands, platform.vehicle_models TO rental_platform;
--> statement-breakpoint
CREATE FUNCTION app.vehicle_catalog()
RETURNS TABLE (model_id uuid, brand_id uuid, brand text, model text, category text, cc_class int, discontinued boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT m.id, b.id, b.name, m.name, m.category, m.cc_class, m.discontinued
     FROM platform.vehicle_models m JOIN platform.vehicle_brands b ON b.id = m.brand_id
    WHERE m.active AND b.active
    ORDER BY b.sort_order, b.name, m.discontinued, m.name $$;
--> statement-breakpoint
CREATE FUNCTION app.vehicle_brands()
RETURNS TABLE (brand_id uuid, brand text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT b.id, b.name FROM platform.vehicle_brands b WHERE b.active ORDER BY b.sort_order, b.name $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.vehicle_catalog(), app.vehicle_brands() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.vehicle_catalog(), app.vehicle_brands() TO rental_app;
--> statement-breakpoint

-- ---------- คำขอเพิ่มรุ่นจากร้าน (org_id + RLS) ----------
ALTER TABLE vehicle_model_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON vehicle_model_requests TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON vehicle_model_requests FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
-- เพิ่มรถได้เฉพาะเจ้าของ/ผู้จัดการ (เหมือน assets) จึงขอเพิ่มรุ่นได้เฉพาะ 2 บทบาทนี้ · ร้านแก้/ตัดสินคำขอเองไม่ได้
CREATE POLICY admin_insert ON vehicle_model_requests FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager') AND requested_by = app.user_id()
    AND status = 'pending' AND resolved_model_id IS NULL AND resolved_by IS NULL AND resolved_at IS NULL);
--> statement-breakpoint

-- ---------- รถ: พนักงานเปลี่ยนรุ่น/ปีรุ่นไม่ได้ (เหมือนช่องอื่นของตัวรถ) ----------
CREATE OR REPLACE FUNCTION app.assets_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF app.org_role() NOT IN ('owner', 'manager') AND
     (NEW.asset_type_id, NEW.code, NEW.status, NEW.price_per_day, NEW.plate, NEW.model, NEW.color, NEW.branch_id, NEW.cover_media_id, NEW.qr_token, NEW.marks,
      NEW.model_id, NEW.model_request_id, NEW.model_year)
     IS DISTINCT FROM (OLD.asset_type_id, OLD.code, OLD.status, OLD.price_per_day, OLD.plate, OLD.model, OLD.color, OLD.branch_id, OLD.cover_media_id, OLD.qr_token, OLD.marks,
      OLD.model_id, OLD.model_request_id, OLD.model_year) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- คำขอที่ผูกกับรถต้องเป็นของร้านเดียวกัน
CREATE FUNCTION app.assets_model_request_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.model_request_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM vehicle_model_requests r WHERE r.id = NEW.model_request_id AND r.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'cross_org_reference: vehicle_model_requests' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER assets_model_request_guard BEFORE INSERT OR UPDATE OF model_request_id ON assets
  FOR EACH ROW EXECUTE FUNCTION app.assets_model_request_guard();
--> statement-breakpoint

-- ---------- ทีมงาน: คิวคำขอ ----------
CREATE FUNCTION platform.model_requests(status_in text, max_rows int)
RETURNS TABLE (id uuid, org_id uuid, shop text, brand_id uuid, brand text, model_name text, note text, status text,
               resolved_model_id uuid, requested_by text, assets int, created_at timestamptz, resolved_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT r.id, r.org_id, o.name, r.brand_id, coalesce(b.name, r.brand_name), r.model_name, r.note, r.status, r.resolved_model_id, u.display_name,
          (SELECT count(*)::int FROM assets a WHERE a.model_request_id = r.id), r.created_at, r.resolved_at
     FROM vehicle_model_requests r JOIN orgs o ON o.id = r.org_id JOIN users u ON u.id = r.requested_by
     LEFT JOIN platform.vehicle_brands b ON b.id = r.brand_id
    WHERE status_in IS NULL OR r.status = status_in
    ORDER BY (r.status = 'pending') DESC, r.created_at DESC LIMIT greatest(1, least(max_rows, 500)) $$;
--> statement-breakpoint
-- ตัดสินคำขอ · approved/matched: รถทุกคันที่ผูกคำขอนี้ชี้ไปรุ่นจริง (ชื่อรุ่นที่แสดงเปลี่ยนตามข้อมูลหลัก) · rejected: รถคงชื่อที่ร้านพิมพ์ ร้านเลือกรุ่นใหม่เอง
-- คืนค่า: จำนวนรถที่ถูกปรับ · null = ไม่พบคำขอหรือไม่ได้อยู่ในสถานะรอตรวจ
CREATE FUNCTION platform.model_request_resolve(req_in uuid, operator_in uuid, action_in text, model_in uuid)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE r vehicle_model_requests%ROWTYPE; m_name text; n int := 0;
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
  UPDATE assets SET model_id = model_in, model = m_name, model_request_id = NULL WHERE model_request_id = r.id AND org_id = r.org_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.model_requests(text, int), platform.model_request_resolve(uuid, uuid, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.model_requests(text, int), platform.model_request_resolve(uuid, uuid, text, uuid) TO rental_platform;
--> statement-breakpoint
-- จำนวนรถที่ใช้แต่ละรุ่น (ทุกร้านรวมกัน · ไม่บอกว่าร้านไหน) ให้ทีมงานดูก่อนปิดใช้/รวมรุ่น
CREATE FUNCTION platform.vehicle_model_usage()
RETURNS TABLE (model_id uuid, shops int, assets int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT a.model_id, count(DISTINCT a.org_id)::int, count(*)::int FROM assets a WHERE a.model_id IS NOT NULL GROUP BY a.model_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.vehicle_model_usage() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.vehicle_model_usage() TO rental_platform;
--> statement-breakpoint

-- ข้อมูลตั้งต้น: สร้างจาก packages/db/scripts/vehicle-master-seed.py · แหล่ง docs/data/vehicle-master-2026-12-02.json
INSERT INTO platform.vehicle_brands (name, sort_order) VALUES
  ('Honda', 10),
  ('Yamaha', 20),
  ('Suzuki', 30),
  ('Kawasaki', 40),
  ('Vespa', 50),
  ('Lambretta', 60),
  ('GPX', 70),
  ('Zontes', 80),
  ('AJ EV', 90);
--> statement-breakpoint
INSERT INTO platform.vehicle_models (brand_id, name, category, cc_class, discontinued, source_url) VALUES
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'ADV 160', 'scooter', 160, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-adv160-2024'),  -- ADV160,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'ADV 350', 'big_scooter', 350, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/adv350-2025'),  -- ADV350,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'C125', 'moped', 125, false, 'https://www.thaihonda.co.th/cubhouse/C125-2026/'),  -- C125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CB150R', 'motorcycle', 150, false, 'https://www.thaihonda.co.th/honda/motorcycle/neo-sport-cafe/new-cb150r-2024'),  -- CB150R, CB150R Exmotion,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CB300R', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/neo-sport-cafe/cb300r-2022'),  -- CB300R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CB650R', 'motorcycle', 650, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/650series/new-cb650r-2025'),  -- CB650R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CB750 Hornet', 'motorcycle', 750, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/sport/hornet-cb750-2025'),  -- CB750 Hornet,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CBR150R', 'motorcycle', 150, false, 'https://www.thaihonda.co.th/honda/motorcycle/sport/new-cbr150r-2025'),  -- CBR150R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CBR250RR', 'motorcycle', 250, false, 'https://www.thaihonda.co.th/honda/motorcycle/sport/new-cbr250rr-2023'),  -- CBR250RR SP,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CBR300R', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/sport/cbr300r'),  -- CBR300R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CBR500R', 'motorcycle', 500, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/500series/new-cbr500r-eclutch-2026'),  -- CBR500R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CBR650R', 'motorcycle', 650, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/650series/new-cbr650r-2025'),  -- CBR650R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CL300', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/scrambler/cl300-2025'),  -- CL300,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CL500', 'motorcycle', 500, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/scrambler/cl500-2024'),  -- CL500,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Click 125', 'scooter', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-click-125-2022'),  -- Click 125, Click125i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Click 160', 'scooter', 160, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-click-160-2026'),  -- Click160,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CRF300 Rally', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/onoff/crf300rally'),  -- CRF300 Rally,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CRF300L', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/onoff/newcrf300l-2024'),  -- CRF300L,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CT125', 'moped', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/onoff/ct125'),  -- CT125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CUV e:', 'electric', NULL, false, 'https://ev.thaihonda.co.th/products/cuv-e'),  -- CUV e:,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Dax 125', 'motorcycle', 125, false, 'https://www.thaihonda.co.th/cubhouse/new-dax-original-2026/'),  -- Dax125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Forza 350', 'big_scooter', 350, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/forza350-2024'),  -- Forza350,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Forza 750', 'big_scooter', 750, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/sport-touring/newforza750-2025'),  -- FORZA750,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'GB350C', 'motorcycle', 350, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/classicbike/gb350c-2026'),  -- GB350C,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Giorno+', 'scooter', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-honda-giorno-2026'),  -- Giorno+,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Grom (MSX125)', 'motorcycle', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/sport/new-grom-2023'),  -- Grom, MSX125SF,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Hornet 500', 'motorcycle', 500, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/500series/new-hornet500-2024'),  -- Hornet 500,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Lead 125', 'scooter', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-honda-lead125-2026'),  -- LEAD125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Monkey', 'motorcycle', 125, false, 'https://www.thaihonda.co.th/cubhouse/monkey-2026/'),  -- Monkey,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'NC750X', 'motorcycle', 750, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/adventure/all-new-nc750x-2022'),  -- NC750X,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'NX500', 'motorcycle', 500, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/500series/new-nx500-eclutch-2026'),  -- NX500,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'PCX 160', 'scooter', 160, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/newpcx160-2026'),  -- PCX160, PCX 160 e:HEV,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Rebel 300', 'motorcycle', 300, false, 'https://www.thaihonda.co.th/honda/motorcycle/bobber/new-rebel300-2024'),  -- Rebel 300,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Rebel 500', 'motorcycle', 500, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/custombomber/new-rebel500-eclutch-2026'),  -- Rebel500,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Scoopy', 'scooter', 110, false, 'https://www.thaihonda.co.th/honda/motorcycle/automatic/new-honda-scoopy-2026'),  -- SCOOPY, Scoopy i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Super Cub', 'moped', 110, false, 'https://www.thaihonda.co.th/honda/motorcycle/family/all-new-supercub2025'),  -- Super Cub,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Transalp', 'motorcycle', 750, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/adventure/transalp-xl750-eclutch-2026'),  -- TRANSALP,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'UC3', 'electric', NULL, false, 'https://ev.thaihonda.co.th/products/uc3'),  -- UC3,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Wave 110', 'moped', 110, false, 'https://www.thaihonda.co.th/honda/motorcycle/family/all-new-wave110-2026'),  -- Wave110, Wave110i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Wave 125', 'moped', 125, false, 'https://www.thaihonda.co.th/honda/motorcycle/family/all-new-honda-wave-125-2025'),  -- Wave125, Wave125i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'WN7', 'electric', NULL, false, 'https://ev.thaihonda.co.th/products/wn7'),  -- WN7,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'X-ADV 750', 'big_scooter', 750, false, 'https://www.thaihonda.co.th/hondabigbike/motorcycle/adventure/new-x-adv-2026'),  -- X-ADV750,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'ADV 150', 'scooter', 150, true, 'http://web.archive.org/web/20210414050314/https://www.thaihonda.co.th/honda/motorcycle/automatic'),  -- ADV150,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CB300F', 'motorcycle', 300, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/sport/cb300f-2016'),  -- CB300F,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Click 150', 'scooter', 150, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/automatic/new-click150i-2018'),  -- Click 150i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CRF250 Rally', 'motorcycle', 250, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/onoff/new-crf250rally-2019-'),  -- CRF250RALLY,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'CRF250L', 'motorcycle', 250, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/onoff/new-crf250l-2019'),  -- CRF250L,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Forza 300', 'big_scooter', 300, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/automatic/forza-300-2015'),  -- Forza 300,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Moove', 'scooter', NULL, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/automatic/moove-2017'),  -- Moove,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'PCX 150', 'scooter', 150, true, 'http://web.archive.org/web/20190330134501/https://www.aphonda.co.th/honda2017/motorcycle/automatic/pcx150-2018'),  -- PCX150, PCX HYBRID,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Honda'), 'Zoomer-X', 'scooter', 110, true, 'https://www.sanook.com/auto/59885/'),  -- Zoomer-X,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Aerox', 'scooter', 155, false, 'https://www.yamaha-motor.co.th/commuter/all-new-aerox-2025/overview'),  -- AEROX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Exciter', 'moped', 155, false, 'https://www.yamaha-motor.co.th/commuter/exciter-155-2025/overview'),  -- EXCITER 155, Exciter 150,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Fazzio', 'scooter', 125, false, 'https://www.yamaha-motor.co.th/commuter/fazzio-2026/overview'),  -- FAZZIO,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Finn', 'moped', 115, false, 'https://www.yamaha-motor.co.th/commuter/finn-2026/overview'),  -- FINN,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Fino', 'scooter', 125, false, 'https://www.yamaha-motor.co.th/commuter/fino-125-2021/overview'),  -- Fino 125, Fino,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Grand Filano', 'scooter', 125, false, 'https://www.yamaha-motor.co.th/commuter/grand-filano-hybrid-2026/overview'),  -- GRAND FILANO HYBRID, Grand Filano,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'GT125', 'scooter', 125, false, 'https://www.yamaha-motor.co.th/commuter/gt125-2023/overview'),  -- GT125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'MT-03', 'motorcycle', 300, false, 'https://www.yamaha-motor.co.th/commuter/mt-03-2024/overview'),  -- MT-03,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'MT-15', 'motorcycle', 155, false, 'https://www.yamaha-motor.co.th/commuter/mt-15-2024/overview'),  -- MT-15,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'NMAX', 'scooter', 155, false, 'https://www.yamaha-motor.co.th/commuter/nmax-2026/overview'),  -- NMAX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'PG-1', 'moped', 115, false, 'https://www.yamaha-motor.co.th/commuter/pg-1-2025/overview'),  -- PG-1,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'QBIX', 'scooter', 125, false, 'https://www.yamaha-motor.co.th/commuter/qbix-2023/overview'),  -- QBIX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'R15', 'motorcycle', 155, false, 'https://www.yamaha-motor.co.th/commuter/r15-2026/overview'),  -- R15,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'R3', 'motorcycle', 300, false, 'https://www.yamaha-motor.co.th/commuter/r3-2025/overview'),  -- R3,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'WR155R', 'motorcycle', 155, false, 'https://www.yamaha-motor.co.th/commuter/wr155r-2022/overview'),  -- WR155R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'XMAX', 'big_scooter', 300, false, 'https://www.yamaha-motor.co.th/commuter/xmax-2026/overview'),  -- XMAX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'XSR155', 'motorcycle', 155, false, 'https://www.yamaha-motor.co.th/commuter/xsr155-2024/overview'),  -- XSR155,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Freego', 'scooter', 125, true, 'https://www.yamaha-motor.co.th/commuter/freego-2020/overview'),  -- Freego,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Jupiter RC', 'moped', 115, true, 'https://www.yamaha-motor.co.th/commuter/jupiter-rc/overview'),  -- Jupiter RC,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Lexi 125', 'scooter', 125, true, 'https://www.yamaha-motor.co.th/commuter/lexi-125-vva-2019/overview'),  -- LEXi 125 VVA,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'M-SLAZ', 'motorcycle', 150, true, 'https://www.yamaha-motor.co.th/commuter/m-slaz/overview'),  -- M-SLAZ,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Mio 125', 'scooter', 125, true, 'https://www.yamaha-motor.co.th/commuter/mio125i-2015/overview'),  -- Mio125i,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Spark 115', 'moped', 115, true, 'https://www.yamaha-motor.co.th/commuter/spark-115i/overview'),  -- Spark 115i, Spark LX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'SR400', 'motorcycle', 400, true, 'https://www.yamaha-motor.co.th/commuter/sr400/overview'),  -- SR400,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Tricity 125', 'scooter', 125, true, 'https://www.yamaha-motor.co.th/commuter/tricity-abs-edition-2015/overview'),  -- TRICITY,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Yamaha'), 'Tricity 155', 'scooter', 155, true, 'https://www.yamaha-motor.co.th/commuter/tricity-155/overview'),  -- TRICITY 155,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'Burgman 400', 'big_scooter', 400, false, 'https://www.suzukimotosales.co.th/bikes/burgman-400/'),  -- Burgman 400,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'Burgman Street 125', 'scooter', 125, false, 'https://www.suzukimotosales.co.th/bikes/burgmanstreet125ex/'),  -- Burgman Street,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'DR-Z4S', 'motorcycle', 400, false, 'https://www.suzukimotosales.co.th/bikes/dr-z4s/'),  -- DR-Z4S,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'GSX-8R', 'motorcycle', 800, false, 'https://www.suzukimotosales.co.th/bikes/gsx-8r/'),  -- GSX-8R,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'GSX-8S', 'motorcycle', 800, false, 'https://www.suzukimotosales.co.th/bikes/gsx-8s/'),  -- GSX-8S,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'Nex Crossover', 'scooter', 115, false, 'https://www.suzukimotosales.co.th/bikes/nex-crossover/'),  -- Nex Crossover,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'Raider J Crossover', 'moped', 115, false, 'https://www.suzukimotosales.co.th/bikes/raider-j/'),  -- Raider J Crossover,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'Smash 115', 'moped', 115, false, 'https://www.suzukimotosales.co.th/bikes/smash-115-fi-plus/'),  -- Smash Fi 115 “Plus”,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'V-Strom 800DE', 'motorcycle', 800, false, 'https://www.suzukimotosales.co.th/bikes/v-strom-800de/'),  -- V-Strom 800DE,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Suzuki'), 'V-Strom SX', 'motorcycle', 250, false, 'https://www.suzukimotosales.co.th/bikes/v-strom-sx/'),  -- V-Strom SX,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Brute Force 300', 'atv', 300, false, 'https://www.kawasaki.co.th/th/wheeler/bruteforce300'),  -- Brute Force 300,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Brute Force 450', 'atv', 450, false, 'https://www.kawasaki.co.th/th/wheeler/bruteforce450'),  -- Brute Force 450,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Eliminator', 'motorcycle', 400, false, 'https://www.kawasaki.co.th/th/motorcycle/eliminator'),  -- Eliminator,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLE500', 'motorcycle', 500, false, 'https://www.kawasaki.co.th/th/motorcycle/kle500'),  -- KLE500,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLR650', 'motorcycle', 650, false, 'https://www.kawasaki.co.th/th/motorcycle/klr650'),  -- KLR650,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLX110R L', 'motorcycle', 110, false, 'https://www.kawasaki.co.th/th/motorcycle/klx110rl'),  -- KLX110R L,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLX140R F', 'motorcycle', 140, false, 'https://www.kawasaki.co.th/th/motorcycle/klx140rf'),  -- KLX140R F,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLX230', 'motorcycle', 230, false, 'https://www.kawasaki.co.th/th/motorcycle/klx230'),  -- KLX230,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLX230 Sherpa', 'motorcycle', 230, false, 'https://www.kawasaki.co.th/th/motorcycle/klx230-sherpa'),  -- KLX230 Sherpa,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'KLX230 SM', 'motorcycle', 230, false, 'https://www.kawasaki.co.th/th/motorcycle/klx230sm'),  -- KLX230 SM,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Ninja 500 SE', 'motorcycle', 500, false, 'https://www.kawasaki.co.th/th/motorcycle/ninja500se'),  -- Ninja 500 SE,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Ninja e-1', 'electric', NULL, false, 'https://www.kawasaki.co.th/th/motorcycle/ninjae1'),  -- Ninja e-1,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Versys 650', 'motorcycle', 650, false, 'https://www.kawasaki.co.th/th/motorcycle/versys650'),  -- Versys 650,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Vulcan S', 'motorcycle', 650, false, 'https://www.kawasaki.co.th/th/motorcycle/vulcans'),  -- Vulcan S,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'W230', 'motorcycle', 230, false, 'https://www.kawasaki.co.th/th/motorcycle/w230'),  -- W230,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Z500 SE', 'motorcycle', 500, false, 'https://www.kawasaki.co.th/th/motorcycle/z500se'),  -- Z500 SE,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Kawasaki'), 'Z650RS', 'motorcycle', 650, false, 'https://www.kawasaki.co.th/th/motorcycle/z650rs'),  -- Z650RS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), '946', 'scooter', NULL, false, 'https://www.vespa.co.th/946/946-snake'),  -- 946,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'GTS 150', 'scooter', 150, false, 'https://www.vespa.co.th/gts/gts-super-sport-150-my26'),  -- GTS Super Sport 150 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'GTS 300', 'big_scooter', 300, false, 'https://www.vespa.co.th/gts/gts-300-hpe'),  -- GTS 300 HPE, GTS Super Tech 300 HPE,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'GTV 300', 'big_scooter', 300, false, 'https://www.vespa.co.th/gtv/gtv-300-hpe-my26'),  -- GTV 300 HPE,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'LX 125', 'scooter', 125, false, 'https://www.vespa.co.th/lx/lx-125-i-get-abs'),  -- LX 125 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'LX 150', 'scooter', 150, false, 'https://www.vespa.co.th/lx/lx-150-i-get-abs'),  -- LX 150 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'Primavera 150', 'scooter', 150, false, 'https://www.vespa.co.th/primavera/primavera-150-i-get-abs-my-25'),  -- Primavera 150 i-Get ABS, Primavera S 150 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'Primavera 180', 'scooter', 180, false, 'https://www.vespa.co.th/primavera/primavera-180-i-get-abs'),  -- Primavera 180 i-Get ABS, Primavera S 180 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'S 125', 'scooter', 125, false, 'https://www.vespa.co.th/s/s-125-i-get-my24'),  -- S 125 i-Get,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'S 150', 'scooter', 150, false, 'https://www.vespa.co.th/s/s-150-i-get-abs'),  -- S 150 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'Sprint 125', 'scooter', 125, false, 'https://www.vespa.co.th/sprint/sprint-125-i-get-abs-my-24'),  -- Sprint 125 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'Sprint 150', 'scooter', 150, false, 'https://www.vespa.co.th/sprint/sprint-150-i-get-abs-my-24'),  -- Sprint 150 i-Get ABS, Sprint S 150 i-Get ABS, Sprint Tech 150 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Vespa'), 'Sprint 180', 'scooter', 180, false, 'https://www.vespa.co.th/sprint/sprint-180-i-get-abs'),  -- Sprint 180 i-Get ABS, Sprint S 180 i-Get ABS, Sprint Tech 180 i-Get ABS,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'Elettra S', 'electric', NULL, false, 'https://lambretta.co.th/lambretta-elettra-s/'),  -- Elettra S,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'G350', 'big_scooter', 350, false, 'https://lambretta.co.th/lambretta-g350-series-3/'),  -- G350 Series 3,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'J200', 'scooter', 175, false, 'https://lambretta.co.th/j200/'),  -- J200,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'V125', 'scooter', 125, false, 'https://lambretta.co.th/lambretta-v125/'),  -- V125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'V200', 'scooter', 170, false, 'https://lambretta.co.th/lambretta-v200/'),  -- V200, V200 GP,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Lambretta'), 'X300', 'big_scooter', 300, false, 'https://lambretta.co.th/lambretta-x300-gp-new/'),  -- X300 GP, X300 GT, X300 Casa,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Demon 150GR', 'motorcycle', 150, false, 'https://gpxthailand.com/gpx-demon-150gr-fi/'),  -- Demon 150GR FI,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Demon GR200R', 'motorcycle', 200, false, 'https://gpxthailand.com/gpx-demon-new-gr200r/'),  -- Demon GR200R, GR200R Dacorsa2,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Drone 150', 'scooter', 150, false, 'https://gpxthailand.com/gpx-drone/'),  -- Drone, Drone 4 Valves,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'DX1', 'scooter', 125, false, 'https://gpxthailand.com/gpx-dx1'),  -- DX1,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'DZ2', 'scooter', 150, false, 'https://gpxthailand.com/gpx-dz2'),  -- DZ2,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'DZ3', 'big_scooter', 300, false, 'https://gpxthailand.com/gpx-dz3'),  -- DZ3, DZ3 Plus,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Legend 150', 'motorcycle', 150, false, 'https://gpxthailand.com/gpx-legend-150fi/'),  -- Legend 150Fi,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Legend 250', 'motorcycle', 250, false, 'https://gpxthailand.com/gpx-legend-250-brighton/'),  -- Legend250 Brighton, Legend250 TWIN III,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Popz 110', 'moped', 110, false, 'https://gpxthailand.com/gpx-popz-110/'),  -- POPZ 110,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Popz 125', 'moped', 125, false, 'https://gpxthailand.com/gpx-popz-125/'),  -- Popz 125,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Rock Classic', 'moped', 110, false, 'https://gpxthailand.com/gpx-rock-2022/'),  -- Rock Classic,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'GPX'), 'Tuscany 150', 'scooter', 150, false, 'https://gpxthailand.com/gpx-tuscany-150/'),  -- Tuscany 150,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Zontes'), '150X', 'scooter', 150, false, 'https://www.zontes.co.th/zontes-150x/'),  -- 150X,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Zontes'), '350', 'big_scooter', 350, false, 'https://www.zontes.co.th/zontes-350d/'),  -- 350D, 350E,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Zontes'), '368', 'big_scooter', 368, false, 'https://www.zontes.co.th/zontes-368d/'),  -- 368D, 368E, 368G, 368K,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'Zontes'), '703F', 'motorcycle', 703, false, 'https://www.zontes.co.th/zontes-703f/'),  -- 703F,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'Beats', 'electric', NULL, false, 'https://www.aj-ev.com/beats.php'),  -- Beats,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'C-Like', 'electric', NULL, false, 'https://www.aj-ev.com/c-like.php'),  -- C-Like,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'C-Lion', 'electric', NULL, false, 'https://www.aj-ev.com/c-lion.php'),  -- C-Lion,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'Goddess', 'electric', NULL, false, 'https://www.aj-ev.com/goddess.php'),  -- Goddess,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'Mine Plus', 'electric', NULL, false, 'https://www.aj-ev.com/mine-plus.php'),  -- Mine Plus,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'NCV', 'electric', NULL, false, 'https://www.aj-ev.com/ncv.php'),  -- NCV,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'Saber Tiger', 'electric', NULL, false, 'https://www.aj-ev.com/saber-tiger.php'),  -- Saber Tiger,
  ((SELECT id FROM platform.vehicle_brands WHERE name = 'AJ EV'), 'Taurus', 'electric', NULL, false, 'https://www.aj-ev.com/taurus.php');  -- Taurus
