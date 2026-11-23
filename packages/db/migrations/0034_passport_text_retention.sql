-- Q8 (อนุมัติ 2026-11-23): เลข/ชื่อพาสปอร์ตแบบข้อความในสัญญา เหลือ 4 ตัวท้าย หลังคืนพาสปอร์ต (คืนรถ/ยกเลิก) เกิน N วัน
-- งานเบื้องหลัง (ไม่มี session ร้าน) · ตั้ง org ของแถวนั้นชั่วคราวในธุรกรรม (trigger same_org_refs ใช้) แล้วคืนค่าเดิม
-- บันทึก audit ต่อสัญญา (ไม่มีข้อมูลพาสปอร์ตใน audit)
CREATE FUNCTION app.mask_passports_due(days int, max_rows int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE r record; prev text; n int := 0;
BEGIN
  prev := current_setting('app.org_id', true);
  FOR r IN
    SELECT id, org_id FROM rentals
     WHERE deposit_method = 'passport' AND deposit_returned_at IS NOT NULL
       AND deposit_returned_at < now() - make_interval(days => greatest(days, 1))
       AND passport_no NOT LIKE '••••%'
     ORDER BY deposit_returned_at
     LIMIT greatest(1, least(max_rows, 500))
     FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM set_config('app.org_id', r.org_id::text, true);
    UPDATE rentals
       SET passport_no = '••••' || right(regexp_replace(passport_no, '\s', '', 'g'), 4),
           passport_name = '••••' || right(btrim(passport_name), 4)
     WHERE id = r.id;
    INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id) VALUES (r.org_id, NULL, 'rental.passport_masked', 'rental', r.id::text);
    n := n + 1;
  END LOOP;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.mask_passports_due(int, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.mask_passports_due(int, int) TO rental_app;
