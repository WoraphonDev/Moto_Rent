-- B10 · ผลตรวจอิสระรอบสี่ (Codex @1878ae4) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- 1) เพดานเครดิตจากบิลต้นทาง: ยอดของสัญญาในบิลนั้นต้องหักรายการยกเลิกที่อยู่ในบิลนั้นแล้วด้วย (0051 ตัดออก = regression)
-- 2) ยืนยันส่ง/คืนสถานะของลิงก์กู้บัญชี ต้องตรงกับลิงก์ที่ออกล่าสุด (hash) · คำสั่งจากรอบเก่าไม่มีผล

-- ---------- 1) ----------
CREATE OR REPLACE FUNCTION app.bill_lines_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; cap bigint; given bigint; rental_total bigint; src_status text; src_rental bigint; src_net bigint; used record;
BEGIN
  SELECT status INTO st FROM bills WHERE id = NEW.bill_id FOR UPDATE;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'bill_closed' USING ERRCODE = '23514'; END IF;
  IF NEW.kind = 'discount' AND app.org_role() <> 'owner' THEN
    cap := app.discount_cap();
    SELECT coalesce(-sum(l.amount), 0) INTO given FROM bill_lines l
      JOIN memberships m ON m.user_id = l.created_by AND m.org_id = l.org_id
      WHERE l.bill_id = NEW.bill_id AND l.kind = 'discount' AND m.role <> 'owner';
    IF given - NEW.amount > cap THEN RAISE EXCEPTION 'discount_over_limit' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NEW.kind = 'cancel' THEN
    IF NEW.rental_id IS NULL OR NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = NEW.rental_id AND r.status = 'cancelled') THEN
      RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514';
    END IF;
    IF NEW.source_bill_id IS NULL THEN
      SELECT coalesce(sum(l.amount), 0) INTO rental_total FROM bill_lines l WHERE l.bill_id = NEW.bill_id AND l.rental_id = NEW.rental_id;
      IF -NEW.amount > rental_total THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended('bill-credit:' || NEW.source_bill_id::text, 0));
      SELECT b.status INTO src_status FROM bills b WHERE b.id = NEW.source_bill_id AND b.org_id = NEW.org_id;
      IF src_status IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
      -- ยอดของสัญญาในบิลต้นทาง รวมรายการยกเลิกที่ลงในบิลนั้นแล้ว (ยกเลิกก่อนบิลจ่ายปิด = ไม่มีส่วนให้คืนอีก)
      SELECT coalesce(sum(l.amount), 0) INTO src_rental FROM bill_lines l WHERE l.bill_id = NEW.source_bill_id AND l.rental_id = NEW.rental_id;
      SELECT (SELECT coalesce(sum(p.amount), 0) FROM payments p WHERE p.bill_id = NEW.source_bill_id)
           - (SELECT coalesce(sum(f.amount), 0) FROM refunds f WHERE f.bill_id = NEW.source_bill_id) INTO src_net;
      SELECT * INTO used FROM app.bill_credit_used(NEW.source_bill_id, NEW.rental_id);
      IF -NEW.amount > least(src_rental - used.used_rental, src_net - used.used_all) THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
    END IF;
  ELSIF NEW.source_bill_id IS NOT NULL THEN
    RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ---------- 2) ผูกการยืนยันกับลิงก์ที่ออกล่าสุด ----------
DROP FUNCTION auth.recovery_link_sent(uuid);
--> statement-breakpoint
DROP FUNCTION auth.recovery_mature_revert(uuid);
--> statement-breakpoint
-- ส่งลิงก์ hash_in สำเร็จ · มีผลเฉพาะเมื่อยังเป็นลิงก์ที่ใช้ได้ล่าสุดของคำขอนี้
CREATE FUNCTION auth.recovery_link_sent(req uuid, hash_in text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  UPDATE recovery_requests r SET link_sent_at = now()
   WHERE r.id = req AND r.status = 'ready'
     AND EXISTS (SELECT 1 FROM email_tokens t WHERE t.request_id = req AND t.purpose = 'recovery_ready' AND t.token_hash = hash_in
                  AND t.used_at IS NULL AND t.expires_at > now());
  RETURN FOUND;
END $$;
--> statement-breakpoint
-- ส่งลิงก์ hash_in ไม่ได้ → กลับไปรอ · มีผลเฉพาะเมื่อยังเป็นลิงก์ล่าสุด (รอบใหม่ออกลิงก์อื่นไปแล้ว = ไม่แตะ)
CREATE FUNCTION auth.recovery_mature_revert(req uuid, hash_in text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  UPDATE email_tokens SET used_at = now()
   WHERE request_id = req AND purpose = 'recovery_ready' AND token_hash = hash_in AND used_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE recovery_requests SET status = 'waiting', link_sent_at = NULL WHERE id = req AND status = 'ready';
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.recovery_link_sent(uuid, text), auth.recovery_mature_revert(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.recovery_link_sent(uuid, text), auth.recovery_mature_revert(uuid, text) TO rental_worker;
