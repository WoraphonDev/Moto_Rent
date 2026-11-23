-- B10 · ผลตรวจอิสระรอบสาม (Codex @13b2aee) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- 1) เครดิตยกเลิกแบบเดิม (ไม่รู้บิลต้นทาง): ไม่ผูกกับบิลใดบิลหนึ่งแล้ว · นับส่วนที่เกินยอดของสัญญาในบิลตัวเอง
--    เป็น "ใช้ไปแล้ว" กับทุกบิลที่จ่ายปิดแล้วที่สัญญานั้นมีรายการอยู่ (ระวังเกิน: คืนน้อยลงได้ ไม่คืนเกิน)
-- 2) ลิงก์กู้บัญชีครบ 72 ชม.: ออกแล้วยังไม่ได้ยืนยันว่าส่งถึง (เครื่องดับ/ส่งล้ม) นานเกิน 5 นาที → ออกใหม่ส่งใหม่

-- ---------- 1) เครดิตที่ใช้ไปแล้วต่อบิลต้นทาง ----------
-- ยกเลิกการผูกที่ 0049 ทำ (รายการแบบเดิมใช้คำอธิบาย 'ยกเลิกสัญญา' · รายการจากบิลที่จ่ายแล้วแบบใหม่ใช้ 'ยกเลิกสัญญา (คืนจากบิลที่จ่ายแล้ว)')
UPDATE bill_lines SET source_bill_id = NULL WHERE kind = 'cancel' AND source_bill_id IS NOT NULL AND description = 'ยกเลิกสัญญา';
--> statement-breakpoint
DROP FUNCTION app.backfill_cancel_sources();
--> statement-breakpoint
-- ใช้ไปแล้วจากบิลต้นทาง src: รายการที่ระบุ src + ส่วนเกินของรายการแบบเดิม (ต่อบิล+สัญญา) ของทุกสัญญาที่มีรายการใน src
CREATE FUNCTION app.bill_credit_used(src uuid, rental uuid)
RETURNS TABLE (used_all bigint, used_rental bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS
$$ WITH explicit AS (
     SELECT l.rental_id, -l.amount AS amt FROM bill_lines l WHERE l.source_bill_id = src
   ), legacy AS (
     SELECT c.rental_id,
            greatest(0, -sum(c.amount) - coalesce((SELECT sum(y.amount) FROM bill_lines y
                                                    WHERE y.bill_id = c.bill_id AND y.rental_id = c.rental_id AND y.kind <> 'cancel'), 0)) AS amt
       FROM bill_lines c
      WHERE c.kind = 'cancel' AND c.source_bill_id IS NULL AND c.bill_id <> src
        AND c.rental_id IN (SELECT x.rental_id FROM bill_lines x WHERE x.bill_id = src AND x.kind <> 'cancel')
      GROUP BY c.bill_id, c.rental_id
   ), u AS (SELECT * FROM explicit UNION ALL SELECT * FROM legacy)
   SELECT coalesce(sum(amt), 0)::bigint, coalesce(sum(amt) FILTER (WHERE rental_id = rental), 0)::bigint FROM u $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.bill_credit_used(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.bill_credit_used(uuid, uuid) TO rental_app;
--> statement-breakpoint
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
      SELECT coalesce(sum(l.amount), 0) INTO src_rental FROM bill_lines l WHERE l.bill_id = NEW.source_bill_id AND l.rental_id = NEW.rental_id AND l.kind <> 'cancel';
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

-- ---------- 2) ลิงก์กู้บัญชีครบ 72 ชม.: ส่งไม่ถึง = ออกใหม่ ----------
-- คำขอที่ ready อยู่ก่อนไฟล์นี้: ถือว่าส่งแล้ว (ไม่รู้ผล · ไม่ออกลิงก์ซ้ำเอง)
UPDATE recovery_requests SET link_issued_at = coalesce(link_issued_at, now()), link_sent_at = coalesce(link_sent_at, now()) WHERE status = 'ready';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auth.recovery_mature(make_hash text)
RETURNS TABLE (request_id uuid, email text, display_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
#variable_conflict use_column
DECLARE r record;
BEGIN
  SELECT x.id, x.user_id, u.email, u.display_name INTO r FROM recovery_requests x JOIN users u ON u.id = x.user_id
   WHERE (x.status = 'waiting' AND x.wait_until <= now())
      OR (x.status = 'ready' AND x.link_sent_at IS NULL AND x.link_issued_at < now() - interval '5 minutes')
   ORDER BY coalesce(x.link_issued_at, x.wait_until) LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE recovery_requests SET status = 'ready', link_issued_at = now(), link_sent_at = NULL WHERE id = r.id;
  -- ลิงก์เก่าทุกอัน (ขอกู้ / ลิงก์ตั้งใหม่ที่อาจส่งไม่ถึง) ใช้ไม่ได้ · ใช้ได้เฉพาะลิงก์ที่ออกรอบนี้
  UPDATE email_tokens SET used_at = now() WHERE request_id = r.id AND purpose IN ('recovery', 'recovery_ready') AND used_at IS NULL;
  INSERT INTO email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) VALUES (r.user_id, 'recovery_ready', r.email, make_hash, r.id, now() + interval '24 hours');
  RETURN QUERY SELECT r.id, r.email, r.display_name;
END $$;
--> statement-breakpoint
CREATE FUNCTION auth.recovery_link_sent(req uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ UPDATE recovery_requests SET link_sent_at = now() WHERE id = req AND status = 'ready' $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.recovery_link_sent(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.recovery_link_sent(uuid) TO rental_worker;
