-- B10 · แก้ตามผลตรวจอิสระ (Codex B4–B9 @089fb64) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- 1) งานเบื้องหลัง (ส่งแจ้งเตือน/เตือนบิล/กู้บัญชีครบเวลา) ใช้ role แยก rental_worker · role ของร้านเรียกไม่ได้
-- 2) ยกเลิกคำขอกู้บัญชีทุกคำขอที่ค้าง (เดิมพังเมื่อมีมากกว่า 1 คำขอ)
-- 3) คืนเงินเมื่อยกเลิกสัญญาจากบิลที่จ่ายปิดแล้ว: นับรวมทุกสัญญาต่อบิลต้นทาง (bill_lines.source_bill_id)
-- 4) พนักงานคืนเงินกรณียกเลิกภายใน 15 นาทีได้จริง (ตรวจผ่านฟังก์ชัน · ไม่เปิดตารางค่าบริการให้พนักงาน)
-- 5) บิลค่าบริการ: แจ้งโอน/โต้แย้ง = เจ้าของเท่านั้น (ผู้จัดการดูอย่างเดียว)
-- 6) เตือนบิลไม่นับยอดที่โต้แย้งและยังไม่ตัดสิน (Q7)
-- 7) เปลี่ยนอีเมลสำเร็จ → audit ในธุรกรรมเดียวกัน
-- 8) ทุกฟังก์ชัน SECURITY DEFINER: search_path มี pg_temp ท้ายสุด + ปิดสิทธิ์สร้าง temp ของ PUBLIC

-- ---------- 1) role งานเบื้องหลัง ----------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rental_worker') THEN
    CREATE ROLE rental_worker NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app, auth TO rental_worker;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.outbox_claim(int), app.outbox_mark_published(uuid), app.notify_targets(uuid, text), app.notify_insert(uuid, uuid, uuid, text, text, text, text),
  app.push_due(int), app.push_result(uuid, boolean, text, boolean), app.fleet_morning_overdue_emit(), app.invoice_due_emit(), auth.recovery_mature(text) FROM rental_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.outbox_claim(int), app.outbox_mark_published(uuid), app.notify_targets(uuid, text), app.notify_insert(uuid, uuid, uuid, text, text, text, text),
  app.push_due(int), app.push_result(uuid, boolean, text, boolean), app.fleet_morning_overdue_emit(), app.invoice_due_emit(), auth.recovery_mature(text) TO rental_worker;
--> statement-breakpoint

-- ---------- 2) ยกเลิกคำขอกู้บัญชี (ทุกคำขอที่ค้างของผู้ใช้นั้น) ----------
CREATE OR REPLACE FUNCTION auth.recovery_cancel(hash_in text, uid uuid, via text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE target uuid; ids uuid[];
BEGIN
  IF hash_in IS NOT NULL THEN
    SELECT t.user_id INTO target FROM email_tokens t
     WHERE t.token_hash = hash_in AND t.purpose = 'recovery_cancel' AND t.used_at IS NULL AND t.expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE email_tokens SET used_at = now() WHERE token_hash = hash_in;
  ELSE
    target := uid;
  END IF;
  -- คนที่ถือลิงก์ยกเลิก/เครื่องที่เข้าอยู่ ยกเลิกได้ทุกคำขอที่ค้าง (ผู้ไม่หวังดีอาจขอไว้หลายครั้ง)
  WITH c AS (
    UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = via
     WHERE user_id = target AND status IN ('open', 'waiting', 'ready')
    RETURNING id)
  SELECT array_agg(id) INTO ids FROM c;
  IF ids IS NULL THEN RETURN NULL; END IF;
  UPDATE email_tokens SET used_at = now() WHERE request_id = ANY (ids) AND used_at IS NULL;
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, target, 'auth.owner_recovery_cancelled', 'user', target::text, 'risky' FROM memberships m WHERE m.user_id = target AND m.role = 'owner' AND m.status = 'active';
  RETURN target;
END $$;
--> statement-breakpoint

-- ---------- 3) รายการยกเลิก: เพดานคืนเงินต่อบิลต้นทาง ----------
-- source_bill_id ว่าง = หักจากยอดของสัญญาในบิลนี้เอง (เหมือน 0017)
-- source_bill_id = บิลที่จ่ายปิดแล้ว: ไม่เกินยอดของสัญญานี้ในบิลนั้น (หักที่คืนไปแล้วของสัญญานี้)
--   และไม่เกินเงินสุทธิที่บิลนั้นรับ หักเครดิตที่คืนจากบิลนั้นไปแล้วทุกสัญญา (ล็อกต่อบิลต้นทาง กันยกเลิกพร้อมกัน)
CREATE OR REPLACE FUNCTION app.bill_lines_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; cap bigint; given bigint; rental_total bigint; src_status text; src_rental bigint; src_net bigint; src_given bigint; src_given_rental bigint;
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
      SELECT coalesce(sum(l.amount), 0) INTO src_rental FROM bill_lines l WHERE l.bill_id = NEW.source_bill_id AND l.rental_id = NEW.rental_id;
      SELECT (SELECT coalesce(sum(p.amount), 0) FROM payments p WHERE p.bill_id = NEW.source_bill_id)
           - (SELECT coalesce(sum(f.amount), 0) FROM refunds f WHERE f.bill_id = NEW.source_bill_id) INTO src_net;
      SELECT coalesce(-sum(l.amount), 0) INTO src_given FROM bill_lines l WHERE l.source_bill_id = NEW.source_bill_id;
      SELECT coalesce(-sum(l.amount), 0) INTO src_given_rental FROM bill_lines l WHERE l.source_bill_id = NEW.source_bill_id AND l.rental_id = NEW.rental_id;
      IF -NEW.amount > least(src_rental - src_given_rental, src_net - src_given) THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
    END IF;
  ELSIF NEW.source_bill_id IS NOT NULL THEN
    RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ---------- 4) พนักงานคืนเงิน: ยกเลิกก่อนปล่อย หรือภายใน 15 นาที (มีค่าบริการคืน) ----------
CREATE FUNCTION app.bill_staff_refundable(bill uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT EXISTS (
     SELECT 1 FROM bill_lines l JOIN rentals r ON r.id = l.rental_id
      WHERE l.bill_id = bill AND l.org_id = app.org_id() AND l.kind = 'cancel'
        AND (r.released_at IS NULL OR EXISTS (SELECT 1 FROM usage_events e WHERE e.rental_id = r.id AND e.org_id = l.org_id AND e.kind = 'reversal'))) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.bill_staff_refundable(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.bill_staff_refundable(uuid) TO rental_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.refunds_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; total bigint; paid bigint; done bigint;
BEGIN
  PERFORM app.assert_visible('bills', NEW.bill_id);
  SELECT status INTO st FROM bills WHERE id = NEW.bill_id;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'bill_closed' USING ERRCODE = '23514'; END IF;
  IF app.org_role() NOT IN ('owner', 'manager') AND NOT app.bill_staff_refundable(NEW.bill_id) THEN
    RAISE EXCEPTION 'refund_owner_or_manager' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO total FROM bill_lines WHERE bill_id = NEW.bill_id;
  SELECT coalesce(sum(amount), 0) INTO paid FROM payments WHERE bill_id = NEW.bill_id;
  SELECT coalesce(sum(amount), 0) INTO done FROM refunds WHERE bill_id = NEW.bill_id;
  IF done + NEW.amount > paid - total THEN RAISE EXCEPTION 'refund_over_due' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ---------- 5) บิลค่าบริการ: เจ้าของเท่านั้นที่แจ้งโอน/โต้แย้ง ----------
CREATE OR REPLACE FUNCTION app.platform_report_payment(inv uuid, client uuid, amount_in bigint, at_in timestamptz, ref_in text, slip_key_in text, slip_type_in text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE i platform.invoices%ROWTYPE; existing platform.payment_reports%ROWTYPE; rid uuid;
BEGIN
  IF app.org_role() IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM platform.invoices WHERE id = inv AND org_id = app.org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO existing FROM platform.payment_reports WHERE org_id = app.org_id() AND client_id = client;
  IF FOUND THEN
    IF existing.invoice_id <> inv OR existing.amount <> amount_in THEN RAISE EXCEPTION 'report_duplicate' USING ERRCODE = '23505'; END IF;
    RETURN existing.id;
  END IF;
  IF i.status <> 'issued' THEN RAISE EXCEPTION 'invoice_not_payable' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM platform.payment_reports WHERE invoice_id = inv AND status = 'pending') THEN
    RAISE EXCEPTION 'report_pending' USING ERRCODE = '23514';
  END IF;
  IF amount_in <= 0 OR at_in > now() + interval '5 minutes' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = '23514'; END IF;
  INSERT INTO platform.payment_reports (invoice_id, org_id, client_id, amount, transferred_at, bank_ref, slip_key, slip_type, reported_by)
  VALUES (inv, app.org_id(), client, amount_in, at_in, nullif(btrim(ref_in), ''), slip_key_in, slip_type_in, app.user_id())
  RETURNING id INTO rid;
  RETURN rid;
END $$;
--> statement-breakpoint
DROP POLICY member_insert ON support_cases;
--> statement-breakpoint
CREATE POLICY member_insert ON support_cases FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND opened_by = app.user_id() AND status = 'new'
    AND (topic <> 'billing_dispute' OR app.org_role() = 'owner'));
--> statement-breakpoint

-- ---------- 6) เตือนบิล: ไม่นับยอดที่โต้แย้งและยังไม่ตัดสิน ----------
CREATE OR REPLACE FUNCTION app.invoice_due_emit() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT i.id, i.org_id, i.number, i.timezone,
           i.total - (SELECT coalesce(sum(m.amount), 0) FROM platform.payment_matches m WHERE m.invoice_id = i.id AND m.reversed_at IS NULL)
                   - (SELECT coalesce(sum(c.disputed_amount), 0) FROM support_cases c
                       WHERE c.invoice_id = i.id AND c.topic = 'billing_dispute' AND c.status <> 'closed' AND c.resolution IS NULL) AS owed,
           CASE WHEN now() >= i.due_at + interval '7 days' THEN 'overdue7' ELSE 'due' END AS stage
      FROM platform.invoices i
     WHERE i.status = 'issued' AND now() >= i.due_at
  LOOP
    IF r.owed > 0 AND NOT EXISTS (SELECT 1 FROM outbox_events e WHERE e.org_id = r.org_id AND e.type = 'platform.invoice'
                                   AND e.payload->>'invoiceId' = r.id::text AND e.payload->>'stage' = r.stage) THEN
      INSERT INTO outbox_events (org_id, type, payload)
      VALUES (r.org_id, 'platform.invoice', jsonb_build_object('stage', r.stage, 'invoiceId', r.id, 'number', r.number, 'remaining', r.owed));
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
--> statement-breakpoint

-- ---------- 7) เปลี่ยนอีเมลสำเร็จ: audit ในธุรกรรมเดียวกัน (ไม่เก็บอีเมลเต็ม/token) ----------
CREATE OR REPLACE FUNCTION auth.email_change_confirm(hash_in text, cancel_hash text)
RETURNS TABLE (user_id uuid, old_email text, new_email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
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
  UPDATE recovery_requests SET status = 'cancelled', cancelled_at = now(), cancelled_via = 'email_changed'
   WHERE user_id = t.user_id AND status IN ('open', 'waiting', 'ready');
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, risk)
  SELECT m.org_id, t.user_id, 'auth.email_changed', 'user', t.user_id::text, 'risky' FROM memberships m WHERE m.user_id = t.user_id AND m.role = 'owner' AND m.status = 'active';
  RETURN QUERY SELECT t.user_id, t.previous_email, t.email;
END $$;
--> statement-breakpoint

-- ---------- 8) SECURITY DEFINER ทุกตัว: pg_temp ท้ายสุด · PUBLIC สร้าง temp ไม่ได้ ----------
-- (search_path ที่ไม่ระบุ pg_temp = ค้น pg_temp ก่อน → สร้าง view ชั่วคราวชื่อเดียวกับตารางแล้วหลอกฟังก์ชันได้)
DO $$
DECLARE f record; cfg text;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proconfig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prosecdef AND n.nspname IN ('app', 'auth', 'platform', 'public')
  LOOP
    SELECT substr(c, 13) INTO cfg FROM unnest(f.proconfig) c WHERE c LIKE 'search_path=%';
    IF cfg IS NULL THEN cfg := 'pg_catalog, public'; END IF;
    IF cfg NOT LIKE '%pg_temp%' THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = %s, pg_temp', f.sig, cfg);
    END IF;
  END LOOP;
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
END $$;
