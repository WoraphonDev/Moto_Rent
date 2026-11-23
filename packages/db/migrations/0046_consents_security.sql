-- B9 · หลักฐานการยินยอม (Q8 · AUTH-08c) + ลบคำขอสมัครเก่า (Q12)
-- ยินยอมบันทึกในธุรกรรมเดียวกับการสร้างร้าน: auth.create_org 9 ช่อง (ตัว 8 ช่องของ B8 + เลขฉบับ)
-- แอปอ่านได้เฉพาะเจ้าของร้านตัวเอง · ไม่มีสิทธิ์ INSERT/UPDATE/DELETE ตรง

ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON consents FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON consents TO rental_app;
--> statement-breakpoint
CREATE POLICY owner_read ON consents FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND app.org_role() = 'owner');
--> statement-breakpoint

CREATE FUNCTION auth.create_org(
  slug_in text, name_in text, owner_username text, owner_display_name text, owner_phone text, password_hash_in text,
  attempt_hash_in text, owner_email text, terms_version text
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE r record;
BEGIN
  IF terms_version IS NULL OR length(terms_version) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'terms_version' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO r FROM auth.create_org(slug_in, name_in, owner_username, owner_display_name, owner_phone, password_hash_in, attempt_hash_in, owner_email);
  INSERT INTO consents (org_id, user_id, document, version) VALUES (r.org_id, r.user_id, 'terms', terms_version), (r.org_id, r.user_id, 'privacy', terms_version);
  RETURN QUERY SELECT r.user_id, r.org_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_org(text, text, text, text, text, text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_org(text, text, text, text, text, text, text, text, text) TO rental_app;
--> statement-breakpoint

-- Q12 · คำขอสมัครเกิน N วัน ลบทิ้ง (คืนจำนวนให้ log) · คำขอที่ยังรอผล (ไม่มี state) ไม่ลบจนเกินกำหนดเช่นกัน
CREATE FUNCTION app.purge_signup_attempts(older_than_days int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE n int;
BEGIN
  IF older_than_days IS NULL OR older_than_days < 30 THEN RAISE EXCEPTION 'retention_too_short' USING ERRCODE = '22023'; END IF;
  DELETE FROM signup_attempts WHERE created_at < now() - make_interval(days => older_than_days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.purge_signup_attempts(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.purge_signup_attempts(int) TO rental_app;
