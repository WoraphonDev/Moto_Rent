-- ทีมงานดูการใช้รุ่นก่อนปิดใช้/รวมรุ่น: นับร้านที่ใช้รุ่นผ่าน "ประเภท" ด้วย (ประเภทเลือกรุ่นรถ · 3 ธ.ค. 2569)
-- คอลัมน์เดิม: shops = ร้านที่ใช้รุ่นนี้ (รถหรือประเภท) · assets = จำนวนรถ
CREATE OR REPLACE FUNCTION platform.vehicle_model_usage()
RETURNS TABLE (model_id uuid, shops int, assets int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT u.model_id, count(DISTINCT u.org_id)::int, count(*) FILTER (WHERE u.is_asset)::int
     FROM (SELECT a.model_id, a.org_id, true AS is_asset FROM assets a WHERE a.model_id IS NOT NULL
           UNION ALL
           SELECT t.model_id, t.org_id, false FROM asset_types t WHERE t.model_id IS NOT NULL AND t.archived_at IS NULL) u
    GROUP BY u.model_id $$;
