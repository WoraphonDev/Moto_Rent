-- B10 · ผลตรวจอิสระรอบห้า (Codex @8bbf72c) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- ยืนยันส่ง / คืนสถานะลิงก์กู้บัญชี: ล็อกคำขอก่อนเสมอ (ลำดับเดียวกับ auth.recovery_mature: คำขอ → ลิงก์)
-- แล้วค่อยตรวจ hash ในคำสั่งถัดไป (READ COMMITTED: คำสั่งใหม่เห็นข้อมูลล่าสุดหลังได้ล็อก ไม่ใช้ภาพเก่าก่อนรอล็อก)

CREATE OR REPLACE FUNCTION auth.recovery_link_sent(req uuid, hash_in text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  PERFORM 1 FROM recovery_requests WHERE id = req AND status = 'ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM email_tokens t WHERE t.request_id = req AND t.purpose = 'recovery_ready' AND t.token_hash = hash_in
                  AND t.used_at IS NULL AND t.expires_at > now()) THEN
    RETURN false;
  END IF;
  UPDATE recovery_requests SET link_sent_at = now() WHERE id = req;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auth.recovery_mature_revert(req uuid, hash_in text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  PERFORM 1 FROM recovery_requests WHERE id = req AND status = 'ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE email_tokens SET used_at = now()
   WHERE request_id = req AND purpose = 'recovery_ready' AND token_hash = hash_in AND used_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE recovery_requests SET status = 'waiting', link_sent_at = NULL WHERE id = req;
  RETURN true;
END $$;
