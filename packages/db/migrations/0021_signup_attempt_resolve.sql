-- วงจรรหัสคำขอสมัคร (signup_attempts)
--   created   : auth.create_org จองรหัสเป็นคำสั่งแรกของธุรกรรมสร้างร้าน
--   abandoned : auth.signup_attempt_resolve ปักว่าไม่ได้สร้าง · คำขอเดิมที่มาถึง/ทำต่อทีหลังจะชนรหัสนี้และสร้างร้านไม่ได้
-- จุดตัดสิน: primary key ของ attempt_hash · INSERT ที่ชนแถวที่ยังไม่ commit ต้องรอธุรกรรมนั้นจบก่อน (Postgres unique check)
-- ดังนั้น resolve ไม่มีทางตอบ "ไม่ได้สร้าง" ขณะที่คำขอเดิมยังอาจ commit

-- ตารางระดับ auth: แอปไม่มีสิทธิ์ตรง (RLS เปิด ไม่มี policy) · ใช้ผ่านฟังก์ชัน SECURITY DEFINER เท่านั้น
ALTER TABLE signup_attempts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON signup_attempts FROM PUBLIC;
--> statement-breakpoint

-- ลายเซ็นเดิม (7 ตัว) · ผู้เรียกแบบ 6 ตัวยังใช้ได้
CREATE OR REPLACE FUNCTION auth.create_org(
  slug_in text, name_in text, owner_username text, owner_display_name text, owner_phone text, password_hash_in text,
  attempt_hash_in text DEFAULT NULL
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE oid uuid; uid uuid;
BEGIN
  IF attempt_hash_in IS NOT NULL THEN
    IF attempt_hash_in !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'signup_attempt_invalid' USING ERRCODE = '23514';
    END IF;
    -- คำสั่งแรก: จองรหัสคำขอ · ชนแถวเดิม (สร้างแล้ว/ปักว่าไม่สร้าง) = ไม่สร้างร้านในธุรกรรมนี้
    INSERT INTO signup_attempts (attempt_hash, state) VALUES (attempt_hash_in, 'created');
  END IF;
  INSERT INTO orgs (slug, name) VALUES (lower(slug_in), name_in) RETURNING id INTO oid;
  INSERT INTO org_settings (org_id) VALUES (oid);
  INSERT INTO branches (org_id, name) VALUES (oid, name_in);
  INSERT INTO users (username, display_name, phone, password_hash, password_changed_at)
  VALUES (owner_username, owner_display_name, owner_phone, password_hash_in, now()) RETURNING id INTO uid;
  INSERT INTO memberships (org_id, user_id, role) VALUES (oid, uid, 'owner');
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id) VALUES (oid, uid, 'org.created', 'org', oid::text);
  IF attempt_hash_in IS NOT NULL THEN
    UPDATE signup_attempts SET org_id = oid, owner_user_id = uid WHERE attempt_hash = attempt_hash_in;
  END IF;
  RETURN QUERY SELECT uid, oid;
END $$;
--> statement-breakpoint

-- ผลของคำขอ (ตอบได้แน่นอนเสมอ):
--   ยังไม่มีแถว → ปักว่า abandoned แล้วตอบ abandoned (คำขอเดิมจะสร้างไม่ได้อีก)
--   คำขอเดิมยังอยู่ในธุรกรรม → INSERT ... ON CONFLICT รอจนธุรกรรมนั้นจบ แล้วตอบตามจริง (created หรือ abandoned ถ้าเดิม rollback)
-- คืน password_hash ให้ API ตรวจรหัสผ่านเท่านั้น (ไม่ส่งต่อออกนอก API) · ไม่ตัดสินเรื่องเวลา/2 ชั้น (เป็นหน้าที่ของการกู้)
CREATE FUNCTION auth.signup_attempt_resolve(attempt_hash_in text)
RETURNS TABLE (state text, created_at timestamptz, org_id uuid, user_id uuid, slug text, org_name text,
               username text, display_name text, phone text, password_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
BEGIN
  IF attempt_hash_in IS NULL OR attempt_hash_in !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'signup_attempt_invalid' USING ERRCODE = '23514';
  END IF;
  INSERT INTO signup_attempts (attempt_hash, state, resolved_at) VALUES (attempt_hash_in, 'abandoned', now())
  ON CONFLICT (attempt_hash) DO NOTHING;
  RETURN QUERY
    SELECT a.state, a.created_at, a.org_id, a.owner_user_id, o.slug, o.name, u.username, u.display_name, u.phone, u.password_hash
    FROM signup_attempts a
    LEFT JOIN orgs o ON o.id = a.org_id
    LEFT JOIN users u ON u.id = a.owner_user_id
    WHERE a.attempt_hash = attempt_hash_in;
END $$;
--> statement-breakpoint

-- ใช้ตารางใหม่ (ลายเซ็น/ผลลัพธ์เดิม) · ร้านจากคำขอนี้ไม่เกิน 30 นาที + เจ้าของที่ยังใช้งานอยู่
CREATE OR REPLACE FUNCTION auth.signup_attempt_lookup(attempt_hash_in text)
RETURNS TABLE (org_id uuid, user_id uuid, slug text, org_name text, username text, display_name text, phone text, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT o.id, u.id, o.slug, o.name, u.username, u.display_name, u.phone, u.password_hash
   FROM signup_attempts a
   JOIN orgs o ON o.id = a.org_id
   JOIN memberships m ON m.org_id = o.id AND m.user_id = a.owner_user_id AND m.role = 'owner' AND m.status = 'active'
   JOIN users u ON u.id = a.owner_user_id
   WHERE attempt_hash_in ~ '^[0-9a-f]{64}$'
     AND a.attempt_hash = attempt_hash_in
     AND a.state = 'created'
     AND o.status = 'active'
     AND a.created_at > now() - interval '30 minutes'
     AND u.disabled_at IS NULL $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.signup_attempt_resolve(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.signup_attempt_resolve(text) TO rental_app;
