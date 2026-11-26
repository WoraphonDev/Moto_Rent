-- ตรวจความปลอดภัยแชต (พี่เสือ · 27 พ.ย. 2569) · ไม่แก้ 0075 เพราะรันในเครื่องไปแล้ว

-- 1) วันปิดข้อพิพาทตั้งได้จาก trigger เท่านั้น (เดิม role ของ API แก้ dispute_closed_at ตรง ๆ ได้ = ย้อนวันปิดให้ลบแชตเร็วขึ้น)
REVOKE UPDATE ON chat_conversations FROM rental_app;--> statement-breakpoint
GRANT UPDATE (customer_id, rental_id, lang_override, status, assigned_to, unread_count, dispute_open,
  reply_token_enc, reply_token_expires_at, last_message_at, last_preview) ON chat_conversations TO rental_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.chat_conversation_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF NEW.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM OLD.customer_id
     AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = NEW.customer_id AND c.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'chat_link_other_org' USING ERRCODE = '42501';
  END IF;
  IF NEW.rental_id IS NOT NULL AND NEW.rental_id IS DISTINCT FROM OLD.rental_id
     AND NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = NEW.rental_id AND r.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'chat_link_other_org' USING ERRCODE = '42501';
  END IF;
  IF NEW.assigned_to IS NOT NULL AND NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = NEW.assigned_to AND m.org_id = NEW.org_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'chat_link_other_org' USING ERRCODE = '42501';
  END IF;
  -- วันปิดข้อพิพาท: ค่าเดิมเสมอ ยกเว้นตอนปิด (= ตอนนี้) หรือเปิดใหม่ (= ล้าง) · ตั้งย้อนหลังไม่ได้แม้ผ่านฟังก์ชัน
  NEW.dispute_closed_at := OLD.dispute_closed_at;
  IF OLD.dispute_open AND NOT NEW.dispute_open THEN NEW.dispute_closed_at := now(); END IF;
  IF NEW.dispute_open THEN NEW.dispute_closed_at := NULL; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint

-- 2) ข้อความจากลูกค้า (direction = 'in') เป็นหลักฐาน: แก้สถานะ/ช่องทาง/รหัสภายนอกไม่ได้ · ใส่คำแปลได้ (ปุ่มแปล)
CREATE FUNCTION app.chat_message_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  IF OLD.direction = 'in' AND (NEW.status, NEW.error_code, NEW.external_id, NEW.via)
     IS DISTINCT FROM (OLD.status, OLD.error_code, OLD.external_id, OLD.via) THEN
    RAISE EXCEPTION 'chat_inbound_readonly' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER chat_message_guard BEFORE UPDATE ON chat_messages FOR EACH ROW EXECUTE FUNCTION app.chat_message_guard();--> statement-breakpoint

-- 3) ลบแชตตามอายุ: ไม่ต่ำกว่า 90 วัน (เจ้าของตัดสิน) · เดิมยอม 30 = role ของ API สั่งลบแชตทุกร้านที่อายุ 30 วันได้
CREATE OR REPLACE FUNCTION app.chat_purge(days int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE n int; m int; cutoff timestamptz;
BEGIN
  IF days IS NULL OR days < 90 THEN RAISE EXCEPTION 'retention_too_short' USING ERRCODE = '22023'; END IF;
  cutoff := now() - make_interval(days => days);
  DELETE FROM chat_messages msg USING chat_conversations cv LEFT JOIN rentals r ON r.id = cv.rental_id
   WHERE msg.conversation_id = cv.id AND msg.created_at < cutoff
     AND NOT cv.dispute_open AND coalesce(r.status, '') <> 'active'
     AND coalesce(cv.dispute_closed_at, '-infinity') < cutoff
     AND coalesce(r.returned_at, '-infinity') < cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM chat_conversations cv
   WHERE cv.last_message_at < cutoff AND NOT cv.dispute_open
     AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.conversation_id = cv.id)
     AND NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = cv.rental_id AND (r.status = 'active' OR r.returned_at >= cutoff))
     AND coalesce(cv.dispute_closed_at, '-infinity') < cutoff;
  GET DIAGNOSTICS m = ROW_COUNT;
  DELETE FROM chat_usage WHERE month < to_char(now() - interval '13 months', 'YYYY-MM');
  RETURN n + m;
END $$;
