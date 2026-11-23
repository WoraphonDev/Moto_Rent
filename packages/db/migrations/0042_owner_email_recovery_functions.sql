-- B8 · อีเมลเจ้าของ + กู้บัญชีด้วยอีเมล (Q1-B อนุมัติ 2026-11-23)
-- ทุกขั้นทำในฟังก์ชัน SECURITY DEFINER ธุรกรรมเดียว · token เก็บเป็น hash · ใช้ครั้งเดียว
-- ลืมรหัสผ่าน (ยังมี 2 ชั้น): ตั้งรหัสใหม่ทันที 2 ชั้นยังเปิดอยู่
-- มือถือ 2 ชั้นหาย: รอ 72 ชม. (แจ้งทุกช่องทาง ยกเลิกได้) แล้วตั้งรหัส + 2 ชั้น + รหัสสำรองใหม่พร้อมกัน

ALTER TABLE recovery_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON recovery_requests, email_tokens FROM PUBLIC;
--> statement-breakpoint
-- อีเมลเปลี่ยนตรงจากแอปไม่ได้ (เดิมแก้ได้ · จะข้ามการยืนยันแล้วใช้กู้บัญชีได้) · เปลี่ยนผ่าน auth.email_change_* เท่านั้น
REVOKE UPDATE (email) ON users FROM rental_app;
--> statement-breakpoint

-- ---------- สมัคร (มีอีเมล) ----------
-- ลายเซ็นใหม่ 8 ตัว (อีเมลบังคับ) · ตัวเดิม 6/7 ตัวยังอยู่ให้ผู้เรียกเดิม
CREATE FUNCTION auth.create_org(
  slug_in text, name_in text, owner_username text, owner_display_name text, owner_phone text, password_hash_in text,
  attempt_hash_in text, owner_email text
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE r record;
BEGIN
  IF owner_email IS NULL OR owner_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(owner_email) > 254 THEN
    RAISE EXCEPTION 'email_format' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO r FROM auth.create_org(slug_in, name_in, owner_username, owner_display_name, owner_phone, password_hash_in, attempt_hash_in);
  UPDATE users SET email = lower(owner_email) WHERE id = r.user_id;
  RETURN QUERY SELECT r.user_id, r.org_id;
END $$;
--> statement-breakpoint

-- ---------- ยืนยันอีเมล ----------
CREATE FUNCTION auth.email_state(uid uuid)
RETURNS TABLE (email text, verified boolean, changed_at timestamptz, pending_change text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT u.email, u.email_verified_at IS NOT NULL, u.email_changed_at,
          (SELECT t.email FROM email_tokens t WHERE t.user_id = uid AND t.purpose = 'change_confirm' AND t.used_at IS NULL AND t.expires_at > now() ORDER BY t.created_at DESC LIMIT 1)
     FROM users u WHERE u.id = uid $$;
--> statement-breakpoint
-- ออกลิงก์ยืนยันอีเมลปัจจุบัน (24 ชม.) · ลิงก์เก่าที่ยังไม่ใช้ใช้ไม่ได้อีก
CREATE FUNCTION auth.email_verify_create(uid uuid, hash_in text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE e text;
BEGIN
  SELECT email INTO e FROM users WHERE id = uid AND email IS NOT NULL AND email_verified_at IS NULL;
  IF e IS NULL THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE user_id = uid AND purpose = 'verify' AND used_at IS NULL;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, expires_at) VALUES (uid, 'verify', e, hash_in, now() + interval '24 hours');
  RETURN e;
END $$;
--> statement-breakpoint
CREATE FUNCTION auth.email_verify(hash_in text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE t email_tokens%ROWTYPE;
BEGIN
  SELECT * INTO t FROM email_tokens WHERE token_hash = hash_in AND purpose = 'verify' AND used_at IS NULL AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE email_tokens SET used_at = now() WHERE id = t.id;
  -- อีเมลต้องยังเป็นอีเมลเดียวกับตอนออกลิงก์
  UPDATE users SET email_verified_at = now() WHERE id = t.user_id AND lower(email) = lower(t.email);
  RETURN FOUND;
END $$;
--> statement-breakpoint

-- ---------- เปลี่ยนอีเมล ----------
-- ขอเปลี่ยน (API ตรวจรหัสผ่าน + 2 ชั้นแล้ว) · ลิงก์ยืนยันไปอีเมลใหม่ 24 ชม.
CREATE FUNCTION auth.email_change_request(uid uuid, new_email text, hash_in text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ BEGIN
  IF new_email IS NULL OR new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(new_email) > 254 THEN
    RAISE EXCEPTION 'email_format' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(new_email) AND id <> uid) THEN RAISE EXCEPTION 'email_taken' USING ERRCODE = '23505'; END IF;
  UPDATE email_tokens SET used_at = now() WHERE user_id = uid AND purpose = 'change_confirm' AND used_at IS NULL;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, previous_email, expires_at)
  SELECT uid, 'change_confirm', lower(new_email), hash_in, u.email, now() + interval '24 hours' FROM users u WHERE u.id = uid;
END $$;
--> statement-breakpoint
-- ยืนยันอีเมลใหม่ · อีเมลเดิมได้ลิงก์ยกเลิก 72 ชม. · ระหว่างนั้นกู้บัญชีไม่ได้
CREATE FUNCTION auth.email_change_confirm(hash_in text, cancel_hash text)
RETURNS TABLE (user_id uuid, old_email text, new_email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE t email_tokens%ROWTYPE;
BEGIN
  SELECT * INTO t FROM email_tokens WHERE token_hash = hash_in AND purpose = 'change_confirm' AND used_at IS NULL AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE email_tokens SET used_at = now() WHERE id = t.id;
  UPDATE users SET email = t.email, email_verified_at = now(), email_changed_at = now() WHERE id = t.user_id;
  IF t.previous_email IS NOT NULL THEN
    INSERT INTO email_tokens (user_id, purpose, email, token_hash, previous_email, expires_at)
    VALUES (t.user_id, 'change_cancel', t.previous_email, cancel_hash, t.previous_email, now() + interval '72 hours');
  END IF;
  -- คำขอกู้บัญชีที่ค้างอยู่ถูกยกเลิก (ส่งไปอีเมลเดิม)
  UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = 'email_changed'
   WHERE user_id = t.user_id AND status IN ('open', 'waiting', 'ready');
  RETURN QUERY SELECT t.user_id, t.previous_email, t.email;
END $$;
--> statement-breakpoint
-- ยกเลิกจากอีเมลเดิม (72 ชม.) · คืนอีเมลเดิม · ตัดทุก session ของบัญชี
CREATE FUNCTION auth.email_change_cancel(hash_in text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE t email_tokens%ROWTYPE;
BEGIN
  SELECT * INTO t FROM email_tokens WHERE token_hash = hash_in AND purpose = 'change_cancel' AND used_at IS NULL AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE id = t.id;
  UPDATE users SET email = t.previous_email, email_verified_at = now(), email_changed_at = NULL WHERE id = t.user_id;
  UPDATE sessions SET revoked_at = now() WHERE user_id = t.user_id AND revoked_at IS NULL;
  UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = 'email_change_cancelled'
   WHERE user_id = t.user_id AND status IN ('open', 'waiting', 'ready');
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, t.user_id, 'auth.email_change_cancelled', 'user', t.user_id::text, 'risky' FROM memberships m WHERE m.user_id = t.user_id AND m.role = 'owner' AND m.status = 'active';
  RETURN t.user_id;
END $$;
--> statement-breakpoint

-- ---------- กู้บัญชีเจ้าของ ----------
-- หาเจ้าของที่กู้ได้: ชื่อผู้ใช้หรืออีเมล · เป็นเจ้าของที่ใช้งานอยู่ · อีเมลยืนยันแล้ว · ไม่ได้เปลี่ยนอีเมลใน 72 ชม.
CREATE FUNCTION auth.recovery_start(identifier text, hash_in text, ip_in text)
RETURNS TABLE (email text, display_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE u users%ROWTYPE; rid uuid;
BEGIN
  SELECT * INTO u FROM users x
   WHERE (lower(x.username) = lower(btrim(identifier)) OR lower(x.email) = lower(btrim(identifier)))
     AND x.disabled_at IS NULL AND x.email IS NOT NULL AND x.email_verified_at IS NOT NULL
     AND (x.email_changed_at IS NULL OR x.email_changed_at < now() - interval '72 hours')
     AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = x.id AND m.role = 'owner' AND m.status = 'active')
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  -- คำขอเปิดค้างแบบยังไม่เลือกกรณี: ปิดของเก่า (ลิงก์เก่าใช้ไม่ได้) · คำขอที่รอ 72 ชม. อยู่ไม่ถูกแตะ
  UPDATE recovery_requests SET status = 'expired' WHERE user_id = u.id AND status = 'open';
  INSERT INTO recovery_requests (user_id, ip) VALUES (u.id, ip_in) RETURNING id INTO rid;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) VALUES (u.id, 'recovery', u.email, hash_in, rid, now() + interval '30 minutes');
  RETURN QUERY SELECT u.email, u.display_name;
END $$;
--> statement-breakpoint
-- เปิดลิงก์ · stage: choose (เลือกกรณี) · waiting (รอ 72 ชม.) · ready (ตั้งใหม่ได้) · ไม่พบ = ไม่มีแถว
CREATE FUNCTION auth.recovery_lookup(hash_in text)
RETURNS TABLE (stage text, username text, wait_until timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT CASE WHEN t.purpose = 'recovery_ready' AND r.status = 'ready' THEN 'ready'
               WHEN r.status = 'waiting' THEN 'waiting'
               WHEN t.purpose = 'recovery' AND r.status = 'open' THEN 'choose' END,
          u.username, r.wait_until, t.expires_at
     FROM email_tokens t JOIN recovery_requests r ON r.id = t.request_id JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = hash_in AND t.used_at IS NULL AND t.expires_at > now()
      AND t.purpose IN ('recovery', 'recovery_ready')
      AND ((t.purpose = 'recovery' AND r.status IN ('open', 'waiting')) OR (t.purpose = 'recovery_ready' AND r.status = 'ready')) $$;
--> statement-breakpoint
-- กรณีลืมรหัสผ่านอย่างเดียว · 2 ชั้นไม่ถูกแตะ · ตัดทุก session
CREATE FUNCTION auth.recovery_reset_password(hash_in text, password_hash_in text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE t email_tokens%ROWTYPE;
BEGIN
  SELECT t2.* INTO t FROM email_tokens t2 JOIN recovery_requests r ON r.id = t2.request_id
   WHERE t2.token_hash = hash_in AND t2.purpose = 'recovery' AND t2.used_at IS NULL AND t2.expires_at > now() AND r.status = 'open'
   FOR UPDATE OF t2, r;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE id = t.id;
  UPDATE recovery_requests SET status = 'completed', mode = 'password', completed_at = now() WHERE id = t.request_id;
  UPDATE users SET password_hash = password_hash_in, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = t.user_id;
  UPDATE sessions SET revoked_at = now() WHERE user_id = t.user_id AND revoked_at IS NULL;
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, t.user_id, 'auth.owner_password_reset_email', 'user', t.user_id::text, 'risky' FROM memberships m WHERE m.user_id = t.user_id AND m.role = 'owner' AND m.status = 'active';
  RETURN t.user_id;
END $$;
--> statement-breakpoint
-- มือถือ 2 ชั้นหาย: เริ่มรอ 72 ชม. · ลิงก์ยกเลิก (ส่งไปอีเมล) · ลิงก์นี้เปิดดูเวลาที่เหลือได้จนครบ
CREATE FUNCTION auth.recovery_start_wait(hash_in text, cancel_hash text)
RETURNS TABLE (user_id uuid, email text, wait_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE t email_tokens%ROWTYPE; w timestamptz := now() + interval '72 hours';
BEGIN
  SELECT t2.* INTO t FROM email_tokens t2 JOIN recovery_requests r ON r.id = t2.request_id
   WHERE t2.token_hash = hash_in AND t2.purpose = 'recovery' AND t2.used_at IS NULL AND t2.expires_at > now() AND r.status = 'open'
   FOR UPDATE OF t2, r;
  IF NOT FOUND THEN RETURN; END IF;
  -- คำขออื่นที่รออยู่ของคนเดียวกัน = ยกเลิก (มีได้ทีละคำขอ)
  UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = 'superseded'
   WHERE user_id = t.user_id AND id <> t.request_id AND status IN ('waiting', 'ready');
  UPDATE recovery_requests SET status = 'waiting', mode = 'reset_2fa', wait_until = w WHERE id = t.request_id;
  UPDATE email_tokens SET expires_at = w WHERE id = t.id;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) VALUES (t.user_id, 'recovery_cancel', t.email, cancel_hash, t.request_id, w);
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, NULL, 'auth.owner_recovery_requested', 'user', t.user_id::text, 'risky' FROM memberships m WHERE m.user_id = t.user_id AND m.role = 'owner' AND m.status = 'active';
  -- แจ้งทุกเครื่องของเจ้าของ (กล่องแจ้งเตือน + บนเครื่อง) ทุกร้านที่เป็นเจ้าของ
  INSERT INTO outbox_events (org_id, type, payload)
  SELECT m.org_id, 'owner.alert', jsonb_build_object('type', 'recovery_pending', 'userId', t.user_id, 'waitUntil', w) FROM memberships m WHERE m.user_id = t.user_id AND m.role = 'owner' AND m.status = 'active';
  RETURN QUERY SELECT t.user_id, t.email, w;
END $$;
--> statement-breakpoint
-- ยกเลิกคำขอ: จากลิงก์ยกเลิกในอีเมล (hash) หรือจากเครื่องที่ยังเข้าอยู่ (uid)
CREATE FUNCTION auth.recovery_cancel(hash_in text, uid uuid, via text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE target uuid; rid uuid;
BEGIN
  IF hash_in IS NOT NULL THEN
    SELECT t.user_id, t.request_id INTO target, rid FROM email_tokens t
     WHERE t.token_hash = hash_in AND t.purpose = 'recovery_cancel' AND t.used_at IS NULL AND t.expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE email_tokens SET used_at = now() WHERE token_hash = hash_in;
  ELSE
    target := uid;
  END IF;
  UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = via
   WHERE user_id = target AND status IN ('open', 'waiting', 'ready') AND (rid IS NULL OR id = rid)
  RETURNING id INTO rid;
  IF rid IS NULL THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE request_id = rid AND used_at IS NULL;
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, target, 'auth.owner_recovery_cancelled', 'user', target::text, 'risky' FROM memberships m WHERE m.user_id = target AND m.role = 'owner' AND m.status = 'active';
  RETURN target;
END $$;
--> statement-breakpoint
-- คำขอที่รออยู่ของผู้ใช้นี้ (แถบแดงบนเครื่องที่เข้าอยู่)
CREATE FUNCTION auth.recovery_pending(uid uuid)
RETURNS TABLE (id uuid, created_at timestamptz, wait_until timestamptz, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT r.id, r.created_at, r.wait_until, r.status FROM recovery_requests r
    WHERE r.user_id = uid AND r.status IN ('waiting', 'ready') ORDER BY r.created_at DESC LIMIT 1 $$;
--> statement-breakpoint
-- ครบ 72 ชม. → ออกลิงก์ตั้งใหม่ (24 ชม.) · คืนอีเมลให้ API ส่ง
CREATE FUNCTION auth.recovery_mature(make_hash text)
RETURNS TABLE (request_id uuid, email text, display_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$
#variable_conflict use_column
DECLARE r record;
BEGIN
  SELECT x.id, x.user_id, u.email, u.display_name INTO r FROM recovery_requests x JOIN users u ON u.id = x.user_id
   WHERE x.status = 'waiting' AND x.wait_until <= now() ORDER BY x.wait_until LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE recovery_requests SET status = 'ready' WHERE id = r.id;
  UPDATE email_tokens SET used_at = now() WHERE request_id = r.id AND purpose = 'recovery' AND used_at IS NULL;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) VALUES (r.user_id, 'recovery_ready', r.email, make_hash, r.id, now() + interval '24 hours');
  RETURN QUERY SELECT r.id, r.email, r.display_name;
END $$;
--> statement-breakpoint
CREATE FUNCTION auth.recovery_set_secret(hash_in text, secret_enc text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE recovery_requests r SET pending_secret_enc = secret_enc
     FROM email_tokens t
    WHERE t.token_hash = hash_in AND t.purpose = 'recovery_ready' AND t.used_at IS NULL AND t.expires_at > now()
      AND r.id = t.request_id AND r.status = 'ready'
   RETURNING true $$;
--> statement-breakpoint
CREATE FUNCTION auth.recovery_secret(hash_in text) RETURNS TABLE (user_id uuid, secret_enc text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT r.user_id, r.pending_secret_enc FROM email_tokens t JOIN recovery_requests r ON r.id = t.request_id
    WHERE t.token_hash = hash_in AND t.purpose = 'recovery_ready' AND t.used_at IS NULL AND t.expires_at > now() AND r.status = 'ready' $$;
--> statement-breakpoint
-- ตั้งรหัส + 2 ชั้นใหม่ + รหัสสำรองใหม่ในธุรกรรมเดียว · รหัสสำรอง/แอปเครื่องเก่าใช้ไม่ได้ · ตัดทุก session และเครื่องของเจ้าของ
CREATE FUNCTION auth.recovery_complete(hash_in text, password_hash_in text, secret_enc_in text, step_in bigint, backup_hashes text[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE t email_tokens%ROWTYPE; r recovery_requests%ROWTYPE;
BEGIN
  SELECT t2.* INTO t FROM email_tokens t2 WHERE t2.token_hash = hash_in AND t2.purpose = 'recovery_ready' AND t2.used_at IS NULL AND t2.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM recovery_requests WHERE id = t.request_id AND status = 'ready' FOR UPDATE;
  IF NOT FOUND OR r.pending_secret_enc IS DISTINCT FROM secret_enc_in THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE request_id = r.id AND used_at IS NULL;
  UPDATE recovery_requests SET status = 'completed', completed_at = now(), pending_secret_enc = NULL WHERE id = r.id;
  UPDATE users SET password_hash = password_hash_in, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = r.user_id;
  DELETE FROM user_totp WHERE user_id = r.user_id;
  INSERT INTO user_totp (user_id, secret_enc, enabled_at, last_step) VALUES (r.user_id, secret_enc_in, now(), step_in);
  DELETE FROM user_backup_codes WHERE user_id = r.user_id;
  INSERT INTO user_backup_codes (user_id, code_hash) SELECT r.user_id, h FROM unnest(backup_hashes) h;
  UPDATE sessions SET revoked_at = now() WHERE user_id = r.user_id AND revoked_at IS NULL;
  UPDATE devices SET status = 'revoked' WHERE requested_by = r.user_id AND status = 'approved';
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, r.user_id, 'auth.owner_recovered', 'user', r.user_id::text, 'risky' FROM memberships m WHERE m.user_id = r.user_id AND m.role = 'owner' AND m.status = 'active';
  RETURN r.user_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_org(text, text, text, text, text, text, text, text), auth.email_state(uuid), auth.email_verify_create(uuid, text), auth.email_verify(text),
  auth.email_change_request(uuid, text, text), auth.email_change_confirm(text, text), auth.email_change_cancel(text),
  auth.recovery_start(text, text, text), auth.recovery_lookup(text), auth.recovery_reset_password(text, text), auth.recovery_start_wait(text, text),
  auth.recovery_cancel(text, uuid, text), auth.recovery_pending(uuid), auth.recovery_mature(text), auth.recovery_set_secret(text, text), auth.recovery_secret(text),
  auth.recovery_complete(text, text, text, bigint, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_org(text, text, text, text, text, text, text, text), auth.email_state(uuid), auth.email_verify_create(uuid, text), auth.email_verify(text),
  auth.email_change_request(uuid, text, text), auth.email_change_confirm(text, text), auth.email_change_cancel(text),
  auth.recovery_start(text, text, text), auth.recovery_lookup(text), auth.recovery_reset_password(text, text), auth.recovery_start_wait(text, text),
  auth.recovery_cancel(text, uuid, text), auth.recovery_pending(uuid), auth.recovery_mature(text), auth.recovery_set_secret(text, text), auth.recovery_secret(text),
  auth.recovery_complete(text, text, text, bigint, text[]) TO rental_app;
