-- B10 · ผลตรวจอิสระรอบหก (Codex @de4582a) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- ตั้งรหัส + 2 ชั้นใหม่สำเร็จ (auth.recovery_complete): ล็อกคำขอก่อน แล้วค่อยล็อก/ตรวจลิงก์ในคำสั่งถัดไป
-- ลำดับเดียวกับ auth.recovery_mature / recovery_link_sent / recovery_mature_revert (คำขอ → ลิงก์) · ไม่ล็อกสวนทางกัน
-- เนื้อหาส่วนอื่นเหมือน 0042 ทุกบรรทัด
CREATE OR REPLACE FUNCTION auth.recovery_complete(hash_in text, password_hash_in text, secret_enc_in text, step_in bigint, backup_hashes text[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE req uuid; t email_tokens%ROWTYPE; r recovery_requests%ROWTYPE;
BEGIN
  -- หาคำขอจากลิงก์ (ไม่ล็อก) → ล็อกคำขอ → ตรวจลิงก์ใหม่ด้วยข้อมูลล่าสุด (รอบอื่นอาจเปลี่ยนลิงก์ไปแล้วระหว่างรอล็อก)
  SELECT t0.request_id INTO req FROM email_tokens t0 WHERE t0.token_hash = hash_in AND t0.purpose = 'recovery_ready';
  IF req IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO r FROM recovery_requests WHERE id = req AND status = 'ready' FOR UPDATE;
  IF NOT FOUND OR r.pending_secret_enc IS DISTINCT FROM secret_enc_in THEN RETURN NULL; END IF;
  SELECT t2.* INTO t FROM email_tokens t2
   WHERE t2.token_hash = hash_in AND t2.request_id = req AND t2.purpose = 'recovery_ready' AND t2.used_at IS NULL AND t2.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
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
