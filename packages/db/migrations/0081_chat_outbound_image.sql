-- ADR 0003 · ร้านส่งรูปถึงลูกค้า (LINE / Messenger)
-- รูปเก็บใน media (kind = chat_image · ลบอัตโนมัติ 90 วันผ่าน app.media_due_for_purge เหมือนรูปอื่น)
-- LINE/Meta ดึงรูปจากลิงก์ https สาธารณะ: /v1/public/chat-media/<token> · token สุ่ม 32 ไบต์ เก็บแค่ hash · ใช้ได้เฉพาะรูปที่ร้านส่งออก ไม่เกิน 90 วัน
ALTER TABLE "media" DROP CONSTRAINT "media_kind_check";--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_kind_check" CHECK ("media"."kind" in ('vehicle_photo', 'document', 'signature', 'maintenance_receipt', 'cover', 'chat_image'));--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "media_id" uuid REFERENCES "media"("id");--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "media_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_media_token_key" ON "chat_messages" ("media_token_hash") WHERE "media_token_hash" IS NOT NULL;--> statement-breakpoint
-- รูปออกต้องมาจากร้าน (out) · มีรูป = มี token
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_media_check" CHECK (("media_id" IS NULL AND "media_token_hash" IS NULL) OR ("direction" = 'out' AND "kind" = 'image' AND "media_id" IS NOT NULL AND "media_token_hash" ~ '^[0-9a-f]{64}$'));--> statement-breakpoint
-- รูปของข้อความต้องเป็นรูปแชตของร้านเดียวกัน (กันผูกเอกสาร/พาสปอร์ตของร้านอื่นหรือของร้านเองออกไปทางลิงก์สาธารณะ)
CREATE FUNCTION app.chat_message_media_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  IF NEW.media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media m WHERE m.id = NEW.media_id AND m.org_id = NEW.org_id AND m.kind = 'chat_image') THEN
    RAISE EXCEPTION 'chat_media_invalid' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.media_id, NEW.media_token_hash) IS DISTINCT FROM (OLD.media_id, OLD.media_token_hash) THEN
    RAISE EXCEPTION 'chat_media_frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER chat_message_media_guard BEFORE INSERT OR UPDATE ON chat_messages FOR EACH ROW EXECUTE FUNCTION app.chat_message_media_guard();--> statement-breakpoint
-- หน้าสาธารณะ (LINE/Meta ดึงรูป) · ไม่มี session · คืนเฉพาะที่เก็บไฟล์ของรูปแชตขาออกที่ยังไม่ถูกลบ
CREATE FUNCTION pub.chat_media(token_hash text) RETURNS TABLE (storage_key text, content_type text, size_bytes int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT m.storage_key, m.content_type, m.size_bytes
     FROM chat_messages cm JOIN media m ON m.id = cm.media_id
    WHERE token_hash ~ '^[0-9a-f]{64}$' AND cm.media_token_hash = token_hash
      AND cm.direction = 'out' AND cm.kind = 'image' AND m.kind = 'chat_image' AND m.org_id = cm.org_id
      AND m.deleted_at IS NULL AND cm.created_at > now() - interval '90 days'
    LIMIT 1 $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION pub.chat_media(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pub.chat_media(text) TO rental_app;
