-- B6 · รับชำระค่าบริการ · สิทธิ์และกฎในฐานข้อมูล
-- ทีมงาน: กรอกเงินเข้า/จับคู่/ปฏิเสธ/ยกเลิกการยืนยัน · ร้าน: แจ้งโอนและอ่านสถานะผ่าน app.* (เจ้าของ/ผู้จัดการ · ร้านตัวเอง)
GRANT SELECT, UPDATE ON platform.payment_reports TO rental_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON platform.bank_entries TO rental_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON platform.payment_matches TO rental_platform;
--> statement-breakpoint
CREATE TRIGGER bank_entries_no_change BEFORE UPDATE OR DELETE ON platform.bank_entries FOR EACH ROW EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
-- การแจ้งโอน: ทีมงานเปลี่ยนได้เฉพาะผลตรวจ · pending → rejected | matched · matched → pending (ยกเลิกการยืนยัน)
CREATE FUNCTION platform.payment_reports_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment_reports cannot be deleted'; END IF;
  IF (NEW.invoice_id, NEW.org_id, NEW.client_id, NEW.amount, NEW.transferred_at, NEW.bank_ref, NEW.slip_key, NEW.slip_type, NEW.reported_by, NEW.created_at)
     IS DISTINCT FROM (OLD.invoice_id, OLD.org_id, OLD.client_id, OLD.amount, OLD.transferred_at, OLD.bank_ref, OLD.slip_key, OLD.slip_type, OLD.reported_by, OLD.created_at) THEN
    RAISE EXCEPTION 'report_frozen';
  END IF;
  IF NOT ((OLD.status = 'pending' AND NEW.status IN ('rejected', 'matched')) OR (OLD.status = 'matched' AND NEW.status = 'pending') OR OLD.status = NEW.status) THEN
    RAISE EXCEPTION 'report_status_invalid';
  END IF;
  IF NEW.status = 'rejected' AND char_length(btrim(coalesce(NEW.reject_reason, ''))) < 3 THEN RAISE EXCEPTION 'reason_required'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_reports_guard BEFORE UPDATE OR DELETE ON platform.payment_reports FOR EACH ROW EXECUTE FUNCTION platform.payment_reports_guard();
--> statement-breakpoint
-- การจับคู่: แก้ได้ครั้งเดียวเพื่อยกเลิก (reversed_*) · ลบไม่ได้
CREATE FUNCTION platform.payment_matches_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment_matches cannot be deleted'; END IF;
  IF OLD.reversed_at IS NOT NULL
     OR (NEW.bank_entry_id, NEW.invoice_id, NEW.report_id, NEW.amount, NEW.matched_by, NEW.matched_at)
        IS DISTINCT FROM (OLD.bank_entry_id, OLD.invoice_id, OLD.report_id, OLD.amount, OLD.matched_by, OLD.matched_at) THEN
    RAISE EXCEPTION 'match_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_matches_guard BEFORE UPDATE OR DELETE ON platform.payment_matches FOR EACH ROW EXECUTE FUNCTION platform.payment_matches_guard();
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.payment_reports_guard(), platform.payment_matches_guard() FROM PUBLIC;
--> statement-breakpoint

-- ---------- ร้าน: แจ้งโอน ----------
-- ส่งซ้ำ client_id เดิม = คืนการแจ้งเดิม · มีการแจ้งที่รอตรวจอยู่ = แจ้งใหม่ไม่ได้ · บิลต้องรอชำระอยู่
CREATE FUNCTION app.platform_report_payment(inv uuid, client uuid, amount_in bigint, at_in timestamptz, ref_in text, slip_key_in text, slip_type_in text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE i platform.invoices%ROWTYPE; existing platform.payment_reports%ROWTYPE; rid uuid;
BEGIN
  IF app.org_role() IS NULL OR app.org_role() NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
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
-- สถานะการจ่ายของบิล (ร้านตัวเอง): การแจ้งโอนทั้งหมด + เงินที่ตรวจแล้ว
CREATE FUNCTION app.platform_invoice_payments(inv uuid)
RETURNS TABLE (kind text, id uuid, amount bigint, at timestamptz, status text, reason text, has_slip boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT 'report', r.id, r.amount, r.transferred_at, r.status, r.reject_reason, r.slip_key IS NOT NULL
     FROM platform.payment_reports r JOIN platform.invoices i ON i.id = r.invoice_id
    WHERE r.invoice_id = inv AND i.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
   UNION ALL
   SELECT 'confirmed', m.id, m.amount, m.matched_at, CASE WHEN m.reversed_at IS NULL THEN 'active' ELSE 'reversed' END, m.reverse_reason, false
     FROM platform.payment_matches m JOIN platform.invoices i ON i.id = m.invoice_id
    WHERE m.invoice_id = inv AND i.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
   ORDER BY 4 $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.platform_report_payment(uuid, uuid, bigint, timestamptz, text, text, text), app.platform_invoice_payments(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.platform_report_payment(uuid, uuid, bigint, timestamptz, text, text, text), app.platform_invoice_payments(uuid) TO rental_app;
