-- ADR 0004 ขั้น 4 · เหตุผลแบบรายการ + ช่องลิ้นชักพาสปอร์ต
-- แบบเดียวกับ pay_later_reasons (0057): ทุกคนในร้านอ่าน (พนักงานเลือกตอนทำงาน) · เพิ่ม/แก้ = เจ้าของ · ไม่มีลบ (ประวัติเก่าอ้างถึง → ซ่อน/ปิดแทน)
ALTER TABLE reason_options ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE drawer_slots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON reason_options, drawer_slots TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON reason_options FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON reason_options FOR INSERT TO rental_app WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON reason_options FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY member_read ON drawer_slots FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON drawer_slots FOR INSERT TO rental_app WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON drawer_slots FOR UPDATE TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint

-- ---------- ชุดตั้งต้นของทุกร้าน (ร้านเดิม + ร้านใหม่ผ่าน trigger orgs_seed_defaults) ----------
CREATE FUNCTION app.seed_reason_options(o uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ INSERT INTO reason_options (org_id, kind, label, sort_order) VALUES
     (o, 'rental_cancel', 'ลูกค้าเปลี่ยนใจ', 1), (o, 'rental_cancel', 'ลูกค้าไม่มาตามนัด', 2), (o, 'rental_cancel', 'รถมีปัญหาก่อนออก', 3), (o, 'rental_cancel', 'ออกสัญญาผิด/ซ้ำ', 4),
     (o, 'bill_void', 'ออกบิลผิด/ซ้ำ', 1), (o, 'bill_void', 'ลูกค้ายกเลิก', 2), (o, 'bill_void', 'ย้ายไปรวมบิลอื่น', 3),
     (o, 'refund', 'คืนรถก่อนกำหนด', 1), (o, 'refund', 'คิดเงินเกิน', 2), (o, 'refund', 'รถเสียระหว่างเช่า', 3), (o, 'refund', 'ลูกค้ายกเลิก', 4),
     (o, 'late_fee', 'ลูกค้าแจ้งล่วงหน้า', 1), (o, 'late_fee', 'รถมีปัญหา/รอซ่อม', 2), (o, 'late_fee', 'ลูกค้าประจำ', 3), (o, 'late_fee', 'ร้านอนุโลม', 4),
     (o, 'discount', 'ลูกค้าประจำ', 1), (o, 'discount', 'เช่าหลายวัน', 2), (o, 'discount', 'ชดเชยรถมีปัญหา', 3), (o, 'discount', 'โปรโมชัน', 4),
     (o, 'stock_adjust', 'ของหาย', 1), (o, 'stock_adjust', 'ของชำรุด', 2), (o, 'stock_adjust', 'ตรวจนับใหม่', 3), (o, 'stock_adjust', 'ซื้อเพิ่ม', 4),
     (o, 'shift_mismatch', 'ทอนเงินผิด', 1), (o, 'shift_mismatch', 'ลืมบันทึกรับเงิน', 2), (o, 'shift_mismatch', 'จ่ายค่าใช้จ่ายร้านจากลิ้นชัก', 3), (o, 'shift_mismatch', 'นับเงินผิด', 4),
     (o, 'shift_reopen', 'ปิดกะเร็วเกิน', 1), (o, 'shift_reopen', 'ลืมบันทึกรายการ', 2), (o, 'shift_reopen', 'นับเงินผิด', 3)
   ON CONFLICT DO NOTHING $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.seed_reason_options(uuid) FROM PUBLIC;
--> statement-breakpoint
SELECT app.seed_reason_options(id) FROM orgs;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.orgs_seed_defaults() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  PERFORM app.seed_pay_later_reasons(NEW.id);
  PERFORM app.seed_reason_options(NEW.id);
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ---------- นับว่าเหตุผลไหนใช้บ่อย (เจ้าของดูในตั้งค่า) · อ่านจากประวัติร้านตัวเอง ----------
-- ประวัติ (audit_log) ของร้านอ่านได้เฉพาะเจ้าของ/ผู้จัดการ · ฟังก์ชันนี้คืนแค่ตัวเลขต่อ reasonId (ไม่คืนเนื้อประวัติ) จึงเรียกจากหน้าตั้งค่าได้
CREATE FUNCTION app.reason_usage(days int) RETURNS TABLE (reason_id uuid, uses int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT (l.after ->> 'reasonId')::uuid, count(*)::int
     FROM audit_log l
    WHERE l.org_id = app.org_id() AND app.org_role() IN ('owner', 'manager')
      AND l.created_at > now() - make_interval(days => greatest(1, least(days, 366)))
      AND l.after ? 'reasonId' AND (l.after ->> 'reasonId') ~ '^[0-9a-f-]{36}$'
    GROUP BY 1 $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reason_usage(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reason_usage(int) TO rental_app;
