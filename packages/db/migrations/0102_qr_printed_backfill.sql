-- ร้านที่ใช้งานอยู่แล้ว (เคยปล่อยรถจริง) ติดสติกเกอร์ไปก่อนมีช่อง qr_printed_at
-- ถือว่าพิมพ์แล้ว ณ เวลาที่เพิ่มรถ · หน้าสติกเกอร์จะได้ไม่ขึ้น "ยังไม่พิมพ์" ทุกคัน
-- ร้านที่ยังไม่เคยปล่อยรถไม่แตะ (ขั้นเตรียมร้าน "พิมพ์สติกเกอร์" ต้องสะท้อนของจริง)
DO $$
DECLARE
  org uuid;
  prev text := current_setting('app.org_id', true);
BEGIN
  FOR org IN SELECT DISTINCT r.org_id FROM rentals r WHERE r.released_at IS NOT NULL LOOP
    -- ตัวกันอ้างอิงข้ามร้าน (same_org_refs) อ่าน app.org_id (แบบเดียวกับ 0091)
    PERFORM set_config('app.org_id', org::text, true);
    UPDATE assets a SET qr_printed_at = a.created_at WHERE a.org_id = org AND a.qr_printed_at IS NULL;
  END LOOP;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
END $$;
