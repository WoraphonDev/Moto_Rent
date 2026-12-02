-- ADR 0004 ขั้น 2 · "ย้ายรุ่นเดิมที่จับคู่ได้ ที่เหลือเข้าคิวให้ ops" (แทนส่วนข้อมูลของ 0089 · ผู้ตรวจอิสระรอบ 2)
-- กติกา:
--   - เก็บข้อความเดิมไว้ใน assets.legacy_model ทุกคันที่ระบบแตะ (ไม่หายแม้ชื่อรุ่นเปลี่ยนเป็นชื่อในรายการ)
--   - สี/ปีที่พิมพ์ปนในชื่อรุ่น → ช่องสี/ปีรุ่น (เฉพาะช่องที่ยังว่าง) ทุกคันที่ระบบแตะ ทั้งที่จับคู่ได้และที่เข้าคิว
--   - จับคู่อัตโนมัติเฉพาะ: ได้รุ่นเดียว และไม่มีคำไทยอื่นเหลือ (นอกจากสี/ไฟฟ้า/รุ่น/ปี) เช่น "PCX 160 มือสอง" เข้าคิวให้คนดู
--   - เข้าคิวเฉพาะของที่น่าจะเป็นรถ: ประเภทที่ติดตามระยะเปลี่ยนน้ำมัน / ประเภทเดียวกับรถที่จับคู่ได้ / ขึ้นต้นด้วยชื่อแบรนด์ / มีคำว่า ATV
--     ของอื่น (อุปกรณ์ดำน้ำ ฯลฯ) · รถที่ปลดระวาง · ประเภทที่เก็บเข้าคลัง = คงข้อความเดิม ไม่แตะ
--   - ชื่อคำขอตัดสี/ปีออก ข้อความเดิมทุกแบบอยู่ในหมายเหตุ · ผู้ขอ = เจ้าของร้าน (ไม่มี → ผู้จัดการ · ไม่มีทั้งคู่ = คงข้อความเดิม)

-- ---------- คำช่วย ----------
-- สีจากข้อความ (ตัด "ไฟฟ้า" ก่อน กันอ่านเป็นฟ้า) · ชื่อสีตรงกับ packages/core VEHICLE_COLORS / COLOR_WORDS
CREATE FUNCTION app.vehicle_color_in(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS
$$ SELECT CASE w
    WHEN 'black' THEN 'ดำ' WHEN 'white' THEN 'ขาว' WHEN 'grey' THEN 'เทา' WHEN 'gray' THEN 'เทา' WHEN 'silver' THEN 'เงิน'
    WHEN 'red' THEN 'แดง' WHEN 'blue' THEN 'ฟ้า' WHEN 'navy' THEN 'น้ำเงิน' WHEN 'green' THEN 'เขียว' WHEN 'yellow' THEN 'เหลือง'
    WHEN 'orange' THEN 'ส้ม' WHEN 'pink' THEN 'ชมพู' WHEN 'purple' THEN 'ม่วง' WHEN 'brown' THEN 'น้ำตาล' WHEN 'cream' THEN 'ครีม'
    WHEN 'กรมท่า' THEN 'น้ำเงิน' WHEN 'กรม' THEN 'น้ำเงิน'
    ELSE w END
  FROM (SELECT coalesce(
          (regexp_match(replace(lower(coalesce(t, '')), 'ไฟฟ้า', ' '), '(กรมท่า|กรม|น้ำเงิน|น้ำตาล|ดำ|ขาว|เทา|เงิน|แดง|ฟ้า|เขียว|เหลือง|ส้ม|ชมพู|ม่วง|ครีม)'))[1],
          (regexp_match(lower(coalesce(t, '')), '\m(black|white|grey|gray|silver|red|navy|blue|green|yellow|orange|pink|purple|brown|cream)\M'))[1]) AS w) x $$;
--> statement-breakpoint
-- ปี ค.ศ. ที่พิมพ์ปน (1980 – ปีหน้า)
CREATE FUNCTION app.vehicle_year_in(t text) RETURNS int
LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS
$$ SELECT y FROM (SELECT ((regexp_match(coalesce(t, ''), '\m(19[89][0-9]|20[0-9][0-9])\M'))[1])::int AS y) x
    WHERE y BETWEEN 1980 AND extract(year FROM now())::int + 1 $$;
--> statement-breakpoint
-- ชื่อที่ตัดสี/ปี/คำว่าสีออก (ใช้เป็นชื่อคำขอ)
CREATE FUNCTION app.vehicle_model_clean(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS
$$ SELECT coalesce(nullif(btrim(replace(regexp_replace(
         regexp_replace(
           regexp_replace(
             regexp_replace(replace(coalesce(t, ''), 'ไฟฟ้า', '§'), '(สี)?(กรมท่า|กรม|น้ำเงิน|น้ำตาล|ดำ|ขาว|เทา|เงิน|แดง|ฟ้า|เขียว|เหลือง|ส้ม|ชมพู|ม่วง|ครีม)', ' ', 'g'),
             '\m(black|white|grey|gray|silver|red|navy|blue|green|yellow|orange|pink|purple|brown|cream)\M', ' ', 'gi'),
           '\m(19[89][0-9]|20[0-9][0-9])\M', ' ', 'g'),
         '\s+', ' ', 'g'), '§', 'ไฟฟ้า')), ''), btrim(coalesce(t, ''))) $$;
--> statement-breakpoint
-- เหลือคำไทยอื่นนอกจากสี/ไฟฟ้า/รุ่น/ปี/สี ไหม (เหลือ = ไม่จับคู่อัตโนมัติ)
CREATE FUNCTION app.vehicle_text_has_extra_thai(t text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS
$$ SELECT regexp_replace(lower(coalesce(t, '')), '(ไฟฟ้า|รุ่น|ปี|สี|กรมท่า|กรม|น้ำเงิน|น้ำตาล|ดำ|ขาว|เทา|เงิน|แดง|ฟ้า|เขียว|เหลือง|ส้ม|ชมพู|ม่วง|ครีม)', '', 'g') ~ '[ก-๙]' $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.vehicle_color_in(text), app.vehicle_year_in(text), app.vehicle_model_clean(text), app.vehicle_text_has_extra_thai(text) FROM PUBLIC;
--> statement-breakpoint

-- ---------- ย้ายข้อมูลเดิม (เรียกได้เฉพาะเจ้าของฐานข้อมูล · migration นี้เรียกครั้งเดียว · เทสต์เรียกเฉพาะร้านทดสอบ) ----------
CREATE FUNCTION app.import_legacy_vehicle_models(org_in uuid DEFAULT NULL)
RETURNS TABLE (linked int, queued int, left_as_text int)
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE org uuid; requester uuid; g record; req uuid; b uuid; prev text; k int;
BEGIN
  linked := 0; queued := 0; left_as_text := 0;
  prev := current_setting('app.org_id', true);
  DROP TABLE IF EXISTS pg_temp.lg_cat, pg_temp.lg_assets;
  CREATE TEMP TABLE lg_cat ON COMMIT DROP AS
  SELECT m.id AS model_id, b2.id AS brand_id, app.vehicle_model_key(b2.name) AS bk,
         app.vehicle_model_key(m.name) AS k1, app.vehicle_model_key(b2.name || m.name) AS k2
    FROM platform.vehicle_models m JOIN platform.vehicle_brands b2 ON b2.id = m.brand_id
   WHERE m.active AND b2.active;
  CREATE TEMP TABLE lg_assets ON COMMIT DROP AS
  SELECT a.id, a.org_id, a.asset_type_id, btrim(a.model) AS raw, app.vehicle_model_key(a.model) AS k,
         app.vehicle_color_in(a.model) AS color_word, app.vehicle_year_in(a.model) AS year_in,
         app.vehicle_text_has_extra_thai(a.model) AS extra_thai, t.service_interval_km IS NOT NULL AS serviced,
         NULL::uuid AS hit, 0 AS hits, NULL::uuid AS brand_guess, false AS vehicle
    FROM assets a JOIN asset_types t ON t.id = a.asset_type_id
   WHERE a.model_id IS NULL AND a.model_request_id IS NULL AND btrim(coalesce(a.model, '')) <> ''
     AND a.status <> 'retired' AND t.archived_at IS NULL
     AND (org_in IS NULL OR a.org_id = org_in);
  UPDATE lg_assets l SET hits = s.n, hit = s.one
    FROM (SELECT l2.id, count(DISTINCT c.model_id)::int AS n, (array_agg(c.model_id))[1] AS one
            FROM lg_assets l2 JOIN lg_cat c ON l2.k <> '' AND (c.k1 = l2.k OR c.k2 = l2.k)
           GROUP BY l2.id) s
   WHERE s.id = l.id;
  UPDATE lg_assets l SET brand_guess = (
      SELECT c.brand_id FROM lg_cat c WHERE l.k <> '' AND c.bk <> '' AND l.k LIKE c.bk || '%' ORDER BY length(c.bk) DESC LIMIT 1);
  -- รถ = ประเภทติดตามน้ำมัน / ประเภทเดียวกับคันที่จับคู่ได้ / ขึ้นต้นชื่อแบรนด์ / ATV
  UPDATE lg_assets l SET vehicle = true
   WHERE l.serviced OR l.brand_guess IS NOT NULL OR l.k LIKE '%atv%'
      OR (l.hits = 1 AND NOT l.extra_thai)
      OR EXISTS (SELECT 1 FROM assets a2 WHERE a2.asset_type_id = l.asset_type_id AND a2.model_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM lg_assets l3 WHERE l3.asset_type_id = l.asset_type_id AND l3.hits = 1 AND NOT l3.extra_thai);

  FOR org IN SELECT DISTINCT l.org_id FROM lg_assets l LOOP
    -- ตัวกันอ้างอิงข้ามร้าน (same_org_refs) อ่าน app.org_id
    PERFORM set_config('app.org_id', org::text, true);

    -- 1) จับคู่ได้รุ่นเดียว ไม่มีคำไทยอื่น → ผูกรุ่น (trigger assets_model_name ใส่ชื่อในรายการ)
    UPDATE assets a SET model_id = l.hit, legacy_model = l.raw,
           color = coalesce(nullif(btrim(a.color), ''), l.color_word), model_year = coalesce(a.model_year, l.year_in)
      FROM lg_assets l
     WHERE a.id = l.id AND l.org_id = org AND l.hits = 1 AND NOT l.extra_thai;
    GET DIAGNOSTICS k = ROW_COUNT;
    linked := linked + k;

    -- 2) ที่เหลือที่น่าจะเป็นรถ → คำขอ "จากข้อมูลเดิม"
    requester := NULL;
    SELECT m.user_id INTO requester FROM memberships m
     WHERE m.org_id = org AND m.status = 'active' AND m.role IN ('owner', 'manager')
     ORDER BY (m.role = 'owner') DESC, m.created_at LIMIT 1;
    IF requester IS NOT NULL THEN
      FOR g IN SELECT l.k, CASE WHEN l.k = '' THEN lower(l.raw) END AS thai_key,
                      left(app.vehicle_model_clean(min(l.raw)), 60) AS name, count(*)::int AS n,
                      string_agg(DISTINCT l.raw, ' / ') AS raws, (array_agg(l.brand_guess))[1] AS brand
                 FROM lg_assets l
                WHERE l.org_id = org AND l.vehicle AND NOT (l.hits = 1 AND NOT l.extra_thai)
                GROUP BY l.k, CASE WHEN l.k = '' THEN lower(l.raw) END LOOP
        b := g.brand;
        req := NULL;
        INSERT INTO vehicle_model_requests (org_id, brand_id, model_name, note, from_legacy, requested_by)
        VALUES (org, b, g.name, left('ระบบย้ายจากรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ · ' || g.n || ' คัน · เดิม: ' || g.raws, 300), true, requester)
        ON CONFLICT DO NOTHING
        RETURNING id INTO req;
        IF req IS NULL THEN
          SELECT r.id INTO req FROM vehicle_model_requests r
           WHERE r.org_id = org AND r.status = 'pending'
             AND coalesce(r.brand_id::text, lower(btrim(r.brand_name)), '') = coalesce(b::text, '')
             AND lower(btrim(r.model_name)) = lower(btrim(g.name));
        END IF;
        UPDATE assets a SET model_request_id = req, legacy_model = l.raw,
               color = coalesce(nullif(btrim(a.color), ''), l.color_word), model_year = coalesce(a.model_year, l.year_in)
          FROM lg_assets l
         WHERE a.id = l.id AND l.org_id = org AND l.vehicle AND NOT (l.hits = 1 AND NOT l.extra_thai)
           AND l.k = g.k AND (g.k <> '' OR lower(l.raw) = g.thai_key);
        GET DIAGNOSTICS k = ROW_COUNT;
        queued := queued + k;
      END LOOP;
    END IF;
  END LOOP;
  SELECT count(*)::int - linked - queued INTO left_as_text FROM lg_assets;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.import_legacy_vehicle_models(uuid) FROM PUBLIC;
--> statement-breakpoint
SELECT * FROM app.import_legacy_vehicle_models();
--> statement-breakpoint

-- ---------- ทีมงานเปลี่ยนชื่อรุ่น: ล็อกรถก่อน แล้วค่อยแก้ชื่อรุ่น (ลำดับเดียวกับร้านบันทึกรถ · กัน deadlock) ----------
CREATE FUNCTION platform.vehicle_model_rename(model_in uuid, name_in text)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE n int;
BEGIN
  PERFORM 1 FROM assets a WHERE a.model_id = model_in ORDER BY a.id FOR UPDATE;
  UPDATE platform.vehicle_models SET name = name_in WHERE id = model_in;
  IF NOT FOUND THEN RETURN NULL; END IF;
  n := platform.vehicle_model_renamed(model_in);
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.vehicle_model_rename(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.vehicle_model_rename(uuid, text) TO rental_platform;
