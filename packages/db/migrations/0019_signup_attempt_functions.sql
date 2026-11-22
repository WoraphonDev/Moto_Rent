-- กู้ผลการสมัครร้านเมื่อคำตอบหายระหว่างทาง (P02 · ร้านสมัครเอง)
-- เบราว์เซอร์สุ่มรหัสคำขอ 256 บิตต่อข้อมูลหนึ่งชุด · เก็บแค่ sha256 ไว้ที่ร้าน ในธุรกรรมเดียวกับการสร้างร้าน
-- ส่งคำขอเดิมซ้ำ (รหัสเดิม + ข้อมูลเดิม + รหัสผ่านถูก ภายใน 30 นาที) → API คืนผลของร้านเดิมแทนการสร้างใหม่
-- slug / ชื่อผู้ใช้ซ้ำไม่ใช่หลักฐาน: ต้องมีรหัสคำขอ และ API ตรวจรหัสผ่านกับ hash ที่ฟังก์ชันนี้คืน

-- เพิ่มพารามิเตอร์ (ค่าเริ่มต้น null) · ผู้เรียกแบบ 6 ตัวเดิมยังใช้ได้
DROP FUNCTION auth.create_org(text, text, text, text, text, text);
--> statement-breakpoint
CREATE FUNCTION auth.create_org(
  slug_in text, name_in text, owner_username text, owner_display_name text, owner_phone text, password_hash_in text,
  attempt_hash_in text DEFAULT NULL
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE oid uuid; uid uuid;
BEGIN
  IF attempt_hash_in IS NOT NULL AND attempt_hash_in !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'signup_attempt_invalid' USING ERRCODE = '23514';
  END IF;
  INSERT INTO orgs (slug, name, signup_attempt_hash) VALUES (lower(slug_in), name_in, attempt_hash_in) RETURNING id INTO oid;
  INSERT INTO org_settings (org_id) VALUES (oid);
  INSERT INTO branches (org_id, name) VALUES (oid, name_in);
  INSERT INTO users (username, display_name, phone, password_hash, password_changed_at)
  VALUES (owner_username, owner_display_name, owner_phone, password_hash_in, now()) RETURNING id INTO uid;
  INSERT INTO memberships (org_id, user_id, role) VALUES (oid, uid, 'owner');
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id) VALUES (oid, uid, 'org.created', 'org', oid::text);
  RETURN QUERY SELECT uid, oid;
END $$;
--> statement-breakpoint
-- ร้านที่สร้างจากรหัสคำขอนี้ไม่เกิน 30 นาที + เจ้าของคนแรกที่ยังใช้งานอยู่ · คืน password_hash ให้ API ตรวจรหัสผ่าน (ไม่ส่งต่อออกนอก API)
CREATE FUNCTION auth.signup_attempt_lookup(attempt_hash_in text)
RETURNS TABLE (org_id uuid, user_id uuid, slug text, org_name text, username text, display_name text, phone text, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT o.id, u.id, o.slug, o.name, u.username, u.display_name, u.phone, u.password_hash
   FROM orgs o
   JOIN memberships m ON m.org_id = o.id AND m.role = 'owner' AND m.status = 'active'
   JOIN users u ON u.id = m.user_id
   WHERE attempt_hash_in ~ '^[0-9a-f]{64}$'
     AND o.signup_attempt_hash = attempt_hash_in
     AND o.status = 'active'
     AND o.created_at > now() - interval '30 minutes'
     AND u.disabled_at IS NULL
   ORDER BY m.created_at
   LIMIT 1 $$;
--> statement-breakpoint
-- รหัสคำขอตั้งได้ตอนสร้างร้านเท่านั้น · แอปแก้เป็นค่าอื่นไม่ได้ (ล้างเป็น null ได้)
CREATE FUNCTION app.orgs_signup_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.signup_attempt_hash IS NOT NULL AND NEW.signup_attempt_hash IS DISTINCT FROM OLD.signup_attempt_hash THEN
    RAISE EXCEPTION 'signup_attempt_immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER orgs_signup_attempt_guard BEFORE UPDATE OF signup_attempt_hash ON orgs
  FOR EACH ROW EXECUTE FUNCTION app.orgs_signup_attempt_guard();
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_org(text, text, text, text, text, text, text), auth.signup_attempt_lookup(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_org(text, text, text, text, text, text, text), auth.signup_attempt_lookup(text) TO rental_app;
