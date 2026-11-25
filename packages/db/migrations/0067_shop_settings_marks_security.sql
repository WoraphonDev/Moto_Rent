-- ช่วง 2c · จุดสังเกตรถแก้ได้เฉพาะเจ้าของ/ผู้จัดการ (เหมือนทะเบียน/สี/รุ่น) · พนักงานยังแก้ไมล์/หมายเหตุได้เหมือนเดิม
-- ค่าร้านใหม่อยู่ใน org_settings ซึ่ง policy owner_update (0001) ให้เจ้าของแก้เท่านั้นอยู่แล้ว
CREATE OR REPLACE FUNCTION app.assets_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF app.org_role() NOT IN ('owner', 'manager') AND
     (NEW.asset_type_id, NEW.code, NEW.status, NEW.price_per_day, NEW.plate, NEW.model, NEW.color, NEW.branch_id, NEW.cover_media_id, NEW.qr_token, NEW.marks)
     IS DISTINCT FROM (OLD.asset_type_id, OLD.code, OLD.status, OLD.price_per_day, OLD.plate, OLD.model, OLD.color, OLD.branch_id, OLD.cover_media_id, OLD.qr_token, OLD.marks) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
