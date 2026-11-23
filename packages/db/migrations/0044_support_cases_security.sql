-- B8 · เรื่องช่วยเหลือ · RLS ต่อร้าน + ฟังก์ชันของทีมงาน
ALTER TABLE support_cases ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE support_case_seq TO rental_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON support_cases TO rental_app;
--> statement-breakpoint
GRANT UPDATE (status, updated_at, closed_at) ON support_cases TO rental_app;
--> statement-breakpoint
-- พนักงานเห็นเรื่องที่ตัวเองเปิด · เจ้าของ/ผู้จัดการเห็นทั้งร้าน
CREATE POLICY member_read ON support_cases FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND (opened_by = app.user_id() OR app.org_role() IN ('owner', 'manager')));
--> statement-breakpoint
-- โต้แย้งยอดบิลค่าบริการ: เจ้าของ/ผู้จัดการเท่านั้น
CREATE POLICY member_insert ON support_cases FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND opened_by = app.user_id() AND status = 'new'
    AND (topic <> 'billing_dispute' OR app.org_role() IN ('owner', 'manager')));
--> statement-breakpoint
-- ร้านปิดเรื่องเองได้ (ปิดแล้วเปิดกลับไม่ได้จากฝั่งร้าน)
CREATE POLICY member_close ON support_cases FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND (opened_by = app.user_id() OR app.org_role() IN ('owner', 'manager')) AND status <> 'closed')
  WITH CHECK (org_id = app.org_id() AND status IN ('closed', 'in_progress'));
--> statement-breakpoint
GRANT SELECT, INSERT ON support_messages TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON support_messages FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND EXISTS (SELECT 1 FROM support_cases c WHERE c.id = support_messages.case_id));
--> statement-breakpoint
CREATE POLICY member_insert ON support_messages FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND author_kind = 'shop' AND author_user_id = app.user_id()
    AND EXISTS (SELECT 1 FROM support_cases c WHERE c.id = support_messages.case_id AND c.status <> 'closed'));
--> statement-breakpoint
-- โต้แย้ง: บิลต้องเป็นของร้านนี้ และยอดไม่เกินยอดบิล
CREATE FUNCTION app.support_cases_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE inv_total bigint;
BEGIN
  IF NEW.topic = 'billing_dispute' THEN
    SELECT i.total INTO inv_total FROM platform.invoices i WHERE i.id = NEW.invoice_id AND i.org_id = NEW.org_id;
    IF inv_total IS NULL THEN RAISE EXCEPTION 'cross_org_reference: invoices' USING ERRCODE = '23503'; END IF;
    IF NEW.disputed_amount > inv_total THEN RAISE EXCEPTION 'dispute_over_total' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- ตรวจบิลข้าม schema ต้องอ่าน platform.invoices (แอปไม่มีสิทธิ์) → ฟังก์ชัน definer
ALTER FUNCTION app.support_cases_guard() SECURITY DEFINER SET search_path = pg_catalog, public;
--> statement-breakpoint
CREATE TRIGGER support_cases_guard BEFORE INSERT ON support_cases FOR EACH ROW EXECUTE FUNCTION app.support_cases_guard();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.support_cases_guard() TO rental_app;
--> statement-breakpoint

-- ---------- ทีมงาน (PLT-05) ----------
CREATE FUNCTION platform.support_list(status_in text, max_rows int)
RETURNS TABLE (id uuid, number text, org_id uuid, shop text, topic text, status text, opened_by text, invoice_id uuid, disputed_amount bigint,
               resolution text, assignee uuid, created_at timestamptz, updated_at timestamptz, messages int, last_from text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT c.id, c.number, c.org_id, o.name, c.topic, c.status, u.display_name, c.invoice_id, c.disputed_amount, c.resolution, c.assignee_operator_id,
          c.created_at, c.updated_at, (SELECT count(*)::int FROM support_messages m WHERE m.case_id = c.id),
          (SELECT m.author_kind FROM support_messages m WHERE m.case_id = c.id ORDER BY m.created_at DESC LIMIT 1)
     FROM support_cases c JOIN orgs o ON o.id = c.org_id JOIN users u ON u.id = c.opened_by
    WHERE status_in IS NULL OR (status_in = 'open' AND c.status <> 'closed') OR c.status = status_in
    ORDER BY c.updated_at DESC LIMIT greatest(1, least(max_rows, 500)) $$;
--> statement-breakpoint
CREATE FUNCTION platform.support_case(case_in uuid)
RETURNS TABLE (id uuid, number text, org_id uuid, shop text, topic text, status text, body text, opened_by text, opened_role text, invoice_id uuid,
               disputed_amount bigint, resolution text, assignee uuid, created_at timestamptz, closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT c.id, c.number, c.org_id, o.name, c.topic, c.status, c.body, u.display_name, m.role, c.invoice_id, c.disputed_amount, c.resolution,
          c.assignee_operator_id, c.created_at, c.closed_at
     FROM support_cases c JOIN orgs o ON o.id = c.org_id JOIN users u ON u.id = c.opened_by
     LEFT JOIN memberships m ON m.org_id = c.org_id AND m.user_id = c.opened_by
    WHERE c.id = case_in $$;
--> statement-breakpoint
CREATE FUNCTION platform.support_messages(case_in uuid)
RETURNS TABLE (id uuid, author_kind text, author text, author_operator uuid, body text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT m.id, m.author_kind, u.display_name, m.author_operator_id, m.body, m.created_at
     FROM support_messages m LEFT JOIN users u ON u.id = m.author_user_id
    WHERE m.case_id = case_in ORDER BY m.created_at $$;
--> statement-breakpoint
-- ตอบ/เปลี่ยนสถานะ/รับเรื่อง/ผลโต้แย้ง · ข้อความไม่บังคับเมื่อแค่เปลี่ยนสถานะ
CREATE FUNCTION platform.support_update(case_in uuid, operator_in uuid, body_in text, status_in text, assign_self boolean, resolution_in text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE c support_cases%ROWTYPE; prev text;
BEGIN
  SELECT * INTO c FROM support_cases WHERE id = case_in FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  prev := current_setting('app.org_id', true);
  PERFORM set_config('app.org_id', c.org_id::text, true);
  IF body_in IS NOT NULL AND btrim(body_in) <> '' THEN
    INSERT INTO support_messages (org_id, case_id, author_kind, author_operator_id, body) VALUES (c.org_id, c.id, 'operator', operator_in, body_in);
  END IF;
  UPDATE support_cases SET
    status = coalesce(status_in, CASE WHEN body_in IS NOT NULL AND btrim(body_in) <> '' THEN 'answered' ELSE status END),
    assignee_operator_id = CASE WHEN assign_self THEN operator_in ELSE assignee_operator_id END,
    resolution = coalesce(resolution_in, resolution),
    updated_at = now(),
    closed_at = CASE WHEN coalesce(status_in, '') = 'closed' THEN now() ELSE closed_at END
   WHERE id = c.id;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN true;
END $$;
--> statement-breakpoint
-- ยอดที่โต้แย้งและยังไม่ตัดสิน ต่อบิล (ไม่นับเป็นค้าง · Q7)
CREATE FUNCTION platform.invoice_disputes()
RETURNS TABLE (invoice_id uuid, amount bigint, cases int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT c.invoice_id, sum(c.disputed_amount)::bigint, count(*)::int FROM support_cases c
    WHERE c.topic = 'billing_dispute' AND c.status <> 'closed' AND c.resolution IS NULL GROUP BY c.invoice_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.support_list(text, int), platform.support_case(uuid), platform.support_messages(uuid),
  platform.support_update(uuid, uuid, text, text, boolean, text), platform.invoice_disputes() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.support_list(text, int), platform.support_case(uuid), platform.support_messages(uuid),
  platform.support_update(uuid, uuid, text, text, boolean, text), platform.invoice_disputes() TO rental_platform;
