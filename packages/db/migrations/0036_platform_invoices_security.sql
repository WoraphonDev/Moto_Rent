-- B5 · บิลค่าระบบ · สิทธิ์และกฎในฐานข้อมูล
-- ทีมงาน (rental_platform): ออกบิล/ปรับยอดผ่านตาราง platform.* · อ่าน usage ทุกร้านผ่าน platform.usage_unbilled เท่านั้น
-- ร้าน (rental_app): อ่านบิลของร้านตัวเองผ่าน app.platform_invoice* (เจ้าของ/ผู้จัดการ) · แก้อะไรไม่ได้
-- บรรทัดบิล/สำเนา usage เพิ่มได้อย่างเดียว · หัวบิลแก้ได้เฉพาะสถานะ/ยอดรวม/วันชำระ
GRANT SELECT, INSERT, UPDATE ON platform.invoices, platform.pending_adjustments TO rental_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON platform.invoice_lines, platform.invoice_usage TO rental_platform;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_no_change BEFORE UPDATE OR DELETE ON platform.invoice_lines FOR EACH ROW EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
CREATE TRIGGER invoice_usage_no_change BEFORE UPDATE OR DELETE ON platform.invoice_usage FOR EACH ROW EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
CREATE FUNCTION platform.invoices_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'invoices cannot be deleted'; END IF;
  IF (NEW.org_id, NEW.period, NEW.number, NEW.timezone, NEW.issued_at, NEW.issued_by, NEW.due_at)
     IS DISTINCT FROM (OLD.org_id, OLD.period, OLD.number, OLD.timezone, OLD.issued_at, OLD.issued_by, OLD.due_at) THEN
    RAISE EXCEPTION 'invoice_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_guard BEFORE UPDATE OR DELETE ON platform.invoices FOR EACH ROW EXECUTE FUNCTION platform.invoices_guard();
--> statement-breakpoint
CREATE FUNCTION platform.pending_adjustments_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'pending_adjustments cannot be deleted'; END IF;
  IF (NEW.org_id, NEW.source_invoice_id, NEW.amount, NEW.reason, NEW.reference, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.org_id, OLD.source_invoice_id, OLD.amount, OLD.reason, OLD.reference, OLD.created_by, OLD.created_at)
     OR (OLD.applied_invoice_id IS NOT NULL AND NEW.applied_invoice_id IS DISTINCT FROM OLD.applied_invoice_id) THEN
    RAISE EXCEPTION 'adjustment_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER pending_adjustments_guard BEFORE UPDATE OR DELETE ON platform.pending_adjustments FOR EACH ROW EXECUTE FUNCTION platform.pending_adjustments_guard();
--> statement-breakpoint

-- usage ที่ยังไม่อยู่ในบิลใด (ทุกร้าน หรือร้านเดียว) · ไม่มีข้อมูลลูกค้า/สัญญา (มีแค่รหัสรถ)
-- effective_at = วันที่นับ: คืนค่าบริการนับที่เวลาปล่อยคันนั้น (Q6 · เดือนเดียวกับการปล่อยที่มันหักล้าง)
CREATE FUNCTION platform.usage_unbilled(org_in uuid)
RETURNS TABLE (event_id uuid, org_id uuid, kind text, amount bigint, occurred_at timestamptz, effective_at timestamptz, created_at timestamptz, asset_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT e.id, e.org_id, e.kind, e.amount, e.occurred_at,
          CASE WHEN e.kind = 'reversal'
               THEN coalesce((SELECT r.occurred_at FROM usage_events r
                               WHERE r.rental_id = e.rental_id AND r.asset_id = e.asset_id AND r.kind = 'release'), e.occurred_at)
               ELSE e.occurred_at END,
          e.created_at, a.code
     FROM usage_events e LEFT JOIN assets a ON a.id = e.asset_id
    WHERE (org_in IS NULL OR e.org_id = org_in)
      AND NOT EXISTS (SELECT 1 FROM platform.invoice_usage u WHERE u.usage_event_id = e.id)
    ORDER BY e.org_id, e.occurred_at $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.usage_unbilled(uuid), platform.invoices_guard(), platform.pending_adjustments_guard() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.usage_unbilled(uuid) TO rental_platform;
--> statement-breakpoint

-- ---------- ร้านอ่านบิลของตัวเอง (เจ้าของ/ผู้จัดการ) ----------
CREATE FUNCTION app.platform_invoices()
RETURNS TABLE (id uuid, period text, number text, status text, total bigint, issued_at timestamptz, due_at timestamptz, paid_at timestamptz, releases int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT i.id, i.period, i.number, i.status, i.total, i.issued_at, i.due_at, i.paid_at,
          (SELECT coalesce(sum(CASE WHEN u.kind = 'release' THEN 1 WHEN u.kind = 'reversal' THEN -1 ELSE 0 END), 0)::int
             FROM platform.invoice_usage u WHERE u.invoice_id = i.id)
     FROM platform.invoices i
    WHERE i.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
    ORDER BY i.period DESC $$;
--> statement-breakpoint
CREATE FUNCTION app.platform_invoice_lines(inv uuid)
RETURNS TABLE (id uuid, kind text, description text, quantity int, amount bigint, reason text, reference text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT l.id, l.kind, l.description, l.quantity, l.amount, l.reason, l.reference, l.created_at
     FROM platform.invoice_lines l JOIN platform.invoices i ON i.id = l.invoice_id
    WHERE l.invoice_id = inv AND i.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
    ORDER BY l.created_at, l.kind $$;
--> statement-breakpoint
CREATE FUNCTION app.platform_invoice_usage(inv uuid)
RETURNS TABLE (usage_event_id uuid, kind text, amount bigint, occurred_at timestamptz, asset_code text, late boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT u.usage_event_id, u.kind, u.amount, u.occurred_at, u.asset_code, u.late
     FROM platform.invoice_usage u JOIN platform.invoices i ON i.id = u.invoice_id
    WHERE u.invoice_id = inv AND i.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
    ORDER BY u.occurred_at $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.platform_invoices(), app.platform_invoice_lines(uuid), app.platform_invoice_usage(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.platform_invoices(), app.platform_invoice_lines(uuid), app.platform_invoice_usage(uuid) TO rental_app;
