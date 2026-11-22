-- กู้การสมัครแบบ atomic กับการเปิดยืนยันตัวตน 2 ชั้น (Friday re-review 2026-11-23 · P1 TOCTOU)
-- จุดตัดสินลำดับ (linearization point) = lock แถว users ของเจ้าของร้าน
--   กู้การสมัคร : auth.signup_recovery_claim ล็อก FOR UPDATE แล้วตรวจทุกเงื่อนไขใหม่ภายใต้ lock
--                ต้องเรียกในธุรกรรมเดียวกับการอนุมัติเครื่อง + ออก session + audit (lock อยู่จน commit)
--   เปิด 2 ชั้น  : auth.totp_check (enable_it) ล็อกแถวเดียวกัน FOR SHARE ก่อนแตะ user_totp
-- ผล: เปิด 2 ชั้นชนะ → การกู้ที่รออยู่เห็นว่าเปิดแล้ว ไม่เพิ่มเครื่อง/ไม่ออก session
--     การกู้ชนะ   → เปิด 2 ชั้นรอจนการกู้ commit (เครื่อง/session เกิดก่อน 2 ชั้นเปิด) แล้วจึงเปิดได้
-- เปลี่ยนรหัสผ่าน/ปิดบัญชี (UPDATE users) ก็ชน lock เดียวกัน · ปิดสมาชิก/ระงับร้าน ชน FOR SHARE ของแถวนั้น

CREATE FUNCTION auth.signup_recovery_claim(attempt_hash_in text, expected_password_hash text)
RETURNS TABLE (org_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE a signup_attempts%ROWTYPE; u users%ROWTYPE;
BEGIN
  SELECT * INTO a FROM signup_attempts WHERE attempt_hash = attempt_hash_in AND state = 'created' FOR SHARE;
  IF NOT FOUND OR a.created_at <= now() - interval '30 minutes' THEN RETURN; END IF;
  SELECT * INTO u FROM users WHERE id = a.owner_user_id FOR UPDATE;
  IF NOT FOUND OR u.disabled_at IS NOT NULL OR u.password_hash IS DISTINCT FROM expected_password_hash THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM user_totp t WHERE t.user_id = u.id AND t.enabled_at IS NOT NULL) THEN RETURN; END IF;
  PERFORM 1 FROM memberships m WHERE m.org_id = a.org_id AND m.user_id = u.id AND m.role = 'owner' AND m.status = 'active' FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM orgs o WHERE o.id = a.org_id AND o.status = 'active' FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT a.org_id, u.id;
END $$;
--> statement-breakpoint

-- เหมือน 0012 ทุกบรรทัด เพิ่มแค่: เปิด 2 ชั้นต้องล็อกแถวผู้ใช้ก่อน (ลำดับ lock: users → user_totp เหมือนการกู้ ไม่ deadlock)
CREATE OR REPLACE FUNCTION auth.totp_check(uid uuid, ok boolean, step bigint, enable_it boolean, sess uuid, max_fail int, lock_minutes int)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE t user_totp%ROWTYPE;
BEGIN
  IF enable_it THEN
    PERFORM 1 FROM users WHERE id = uid FOR SHARE;
  END IF;
  SELECT * INTO t FROM user_totp WHERE user_id = uid FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_set'; END IF;
  IF t.enabled_at IS NULL AND NOT enable_it THEN RETURN 'not_set'; END IF;
  IF t.locked_until > now() THEN RETURN 'locked'; END IF;
  IF NOT ok OR (t.last_step IS NOT NULL AND step <= t.last_step) THEN
    IF t.failed_count + 1 >= max_fail THEN
      UPDATE user_totp SET failed_count = 0, locked_until = now() + make_interval(mins => lock_minutes) WHERE user_id = uid;
    ELSE
      UPDATE user_totp SET failed_count = failed_count + 1 WHERE user_id = uid;
    END IF;
    RETURN 'invalid';
  END IF;
  UPDATE user_totp SET last_step = step, failed_count = 0, locked_until = NULL,
         enabled_at = CASE WHEN enable_it THEN coalesce(enabled_at, now()) ELSE enabled_at END
   WHERE user_id = uid;
  IF sess IS NOT NULL THEN
    UPDATE sessions SET totp_verified_at = now() WHERE id = sess AND user_id = uid AND revoked_at IS NULL;
  END IF;
  RETURN 'ok';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.signup_recovery_claim(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.signup_recovery_claim(text, text) TO rental_app;
