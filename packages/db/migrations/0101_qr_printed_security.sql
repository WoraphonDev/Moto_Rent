-- สติกเกอร์ QR ที่สั่งพิมพ์แล้ว (ขั้นเตรียมร้าน "พิมพ์สติกเกอร์ QR แล้วติดรถ")
-- พนักงานตั้งค่าเองไม่ได้ (เหมือน qr_token) · ออก QR ใหม่ = สติกเกอร์เดิมใช้ไม่ได้ → กลับเป็นยังไม่พิมพ์เสมอ

CREATE OR REPLACE FUNCTION app.assets_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF app.org_role() NOT IN ('owner', 'manager') AND
     (NEW.asset_type_id, NEW.code, NEW.status, NEW.price_per_day, NEW.plate, NEW.model, NEW.color, NEW.branch_id, NEW.cover_media_id, NEW.qr_token, NEW.marks,
      NEW.model_id, NEW.model_request_id, NEW.model_year, NEW.qr_printed_at)
     IS DISTINCT FROM (OLD.asset_type_id, OLD.code, OLD.status, OLD.price_per_day, OLD.plate, OLD.model, OLD.color, OLD.branch_id, OLD.cover_media_id, OLD.qr_token, OLD.marks,
      OLD.model_id, OLD.model_request_id, OLD.model_year, OLD.qr_printed_at) THEN
    RAISE EXCEPTION 'forbidden_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION app.assets_qr_printed_reset() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.qr_token IS DISTINCT FROM OLD.qr_token THEN
    NEW.qr_printed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER assets_qr_printed_reset BEFORE UPDATE OF qr_token ON assets
  FOR EACH ROW EXECUTE FUNCTION app.assets_qr_printed_reset();
