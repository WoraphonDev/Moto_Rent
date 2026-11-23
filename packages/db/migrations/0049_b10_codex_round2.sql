-- B10 · ผลตรวจอิสระรอบสอง (Codex @cbb8fc1) · ไฟล์ใหม่ ไม่แก้ migration เดิม
-- 1) รายการยกเลิกแบบเดิม (ก่อน 0047 ไม่มี source_bill_id) ที่คืนเงินจากบิลที่จ่ายปิดแล้ว → ผูกบิลต้นทาง (นับเต็มรายการ = ระวังเกิน ไม่คืนเกิน)
-- 2) เรื่องโต้แย้งยอดบิล: ปิด/ตอบ = เจ้าของเท่านั้น (ผู้จัดการถอนเรื่องโต้แย้งของเจ้าของไม่ได้)
-- 3) งานเบื้องหลัง: ส่งลิงก์กู้บัญชีไม่ได้ → คืนคำขอเป็น "รอ" (รอบหน้าออกลิงก์ใหม่) · ไม่ถือธุรกรรมค้างระหว่างส่งอีเมล
-- 4) SECURITY DEFINER ทุก schema ที่ไม่ใช่ของระบบ (รวม pub) ได้ pg_temp ท้าย search_path

-- ---------- 1) ผูกบิลต้นทางให้รายการยกเลิกแบบเดิม ----------
-- รายการยกเลิกที่หักเกินยอดของสัญญาในบิลตัวเอง = ส่วนเกินมาจากบิลที่จ่ายปิดแล้ว
-- ผูกกับบิลที่จ่ายปิดแล้วใบแรกของสัญญานั้น และนับทั้งรายการเป็นเครดิตที่ใช้ไปแล้ว (ระวังเกิน: ลดเครดิตที่เหลือ ไม่เพิ่ม)
CREATE FUNCTION app.backfill_cancel_sources() RETURNS int
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE n int;
BEGIN
  WITH legacy AS (
    SELECT l.id,
           (SELECT b2.id FROM bill_lines x JOIN bills b2 ON b2.id = x.bill_id
             WHERE x.rental_id = l.rental_id AND x.bill_id <> l.bill_id AND x.kind <> 'cancel' AND b2.status = 'paid' AND b2.org_id = l.org_id
             ORDER BY b2.created_at, b2.id LIMIT 1) AS src
      FROM bill_lines l
     WHERE l.kind = 'cancel' AND l.source_bill_id IS NULL AND l.rental_id IS NOT NULL
       AND -l.amount > (SELECT coalesce(sum(y.amount), 0) FROM bill_lines y
                         WHERE y.bill_id = l.bill_id AND y.rental_id = l.rental_id AND y.kind <> 'cancel'))
  UPDATE bill_lines l SET source_bill_id = legacy.src FROM legacy WHERE l.id = legacy.id AND legacy.src IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.backfill_cancel_sources() FROM PUBLIC;
--> statement-breakpoint
SELECT app.backfill_cancel_sources();
--> statement-breakpoint

-- ---------- 2) เรื่องโต้แย้งยอดบิล: เจ้าของเท่านั้นที่ปิด/ตอบ ----------
DROP POLICY member_close ON support_cases;
--> statement-breakpoint
CREATE POLICY member_close ON support_cases FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.is_member() AND (opened_by = app.user_id() OR app.org_role() IN ('owner', 'manager')) AND status <> 'closed'
         AND (topic <> 'billing_dispute' OR app.org_role() = 'owner'))
  WITH CHECK (org_id = app.org_id() AND status IN ('closed', 'in_progress'));
--> statement-breakpoint
DROP POLICY member_insert ON support_messages;
--> statement-breakpoint
CREATE POLICY member_insert ON support_messages FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND author_kind = 'shop' AND author_user_id = app.user_id()
    AND EXISTS (SELECT 1 FROM support_cases c WHERE c.id = support_messages.case_id AND c.status <> 'closed'
                AND (c.topic <> 'billing_dispute' OR app.org_role() = 'owner')));
--> statement-breakpoint

-- ---------- 3) ลิงก์กู้บัญชีส่งไม่ได้ → กลับไปรอ ----------
CREATE FUNCTION auth.recovery_mature_revert(req uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  UPDATE recovery_requests SET status = 'waiting' WHERE id = req AND status = 'ready';
  IF NOT FOUND THEN RETURN false; END IF;
  -- ลิงก์ที่ออกไปแต่ส่งไม่ถึง ใช้ไม่ได้ (รอบหน้าออกใหม่)
  UPDATE email_tokens SET used_at = now() WHERE request_id = req AND purpose = 'recovery_ready' AND used_at IS NULL;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.recovery_mature_revert(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.recovery_mature_revert(uuid) TO rental_worker;
--> statement-breakpoint

-- ---------- 4) SECURITY DEFINER ทุก schema ของแอป (รวม pub) ----------
DO $$
DECLARE f record; cfg text;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proconfig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'
  LOOP
    SELECT substr(c, 13) INTO cfg FROM unnest(f.proconfig) c WHERE c LIKE 'search_path=%';
    IF cfg IS NULL THEN cfg := 'pg_catalog, public'; END IF;
    IF cfg NOT LIKE '%pg_temp%' THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = %s, pg_temp', f.sig, cfg);
    END IF;
  END LOOP;
END $$;
