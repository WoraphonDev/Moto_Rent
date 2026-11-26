-- ADR 0003 · แชตรวม · RLS ต่อร้าน + ฟังก์ชันของ webhook (ยังไม่รู้ตัวตน) + ตัวนับโควตา + ลบตามอายุ
-- ทุกคนในร้านเห็น/ตอบแชตได้ · เชื่อมช่องทาง/ตั้งค่า = เจ้าของ · token/secret เข้ารหัสที่ API ก่อนถึงฐานข้อมูล

ALTER TABLE chat_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chat_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chat_conversations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chat_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- ---------- การเชื่อมต่อ ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON chat_connections TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON chat_connections FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON chat_connections FOR INSERT TO rental_app WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON chat_connections FOR UPDATE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id());
--> statement-breakpoint
CREATE POLICY owner_delete ON chat_connections FOR DELETE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint

-- ---------- ค่าตั้ง ----------
GRANT SELECT, INSERT, UPDATE ON chat_settings TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON chat_settings FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY owner_insert ON chat_settings FOR INSERT TO rental_app WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON chat_settings FOR UPDATE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id());
--> statement-breakpoint

-- ---------- บทสนทนา: สร้างจาก webhook เท่านั้น · ทุกคนในร้านแก้ช่องที่ใช้ทำงาน · ลบ = เจ้าของ ----------
GRANT SELECT, DELETE ON chat_conversations TO rental_app;
--> statement-breakpoint
GRANT UPDATE (customer_id, rental_id, lang_override, status, assigned_to, unread_count, dispute_open, dispute_closed_at,
  reply_token_enc, reply_token_expires_at, last_message_at, last_preview) ON chat_conversations TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON chat_conversations FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_update ON chat_conversations FOR UPDATE TO rental_app USING (org_id = app.org_id() AND app.is_member()) WITH CHECK (org_id = app.org_id());
--> statement-breakpoint
CREATE POLICY owner_delete ON chat_conversations FOR DELETE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
-- FK ไม่ได้ตรวจว่าเป็นของร้านเดียวกัน · ผูกลูกค้า/สัญญา/ผู้รับผิดชอบของร้านอื่นไม่ได้
CREATE FUNCTION app.chat_conversation_guard() RETURNS trigger LANGUAGE plpgsql AS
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
  -- ปิดข้อพิพาท = เริ่มนับ 90 วันจากตอนนี้ · เปิดใหม่ = ล้างวันปิด
  IF OLD.dispute_open AND NOT NEW.dispute_open THEN NEW.dispute_closed_at := now(); END IF;
  IF NEW.dispute_open THEN NEW.dispute_closed_at := NULL; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER chat_conversation_guard BEFORE UPDATE ON chat_conversations FOR EACH ROW EXECUTE FUNCTION app.chat_conversation_guard();
--> statement-breakpoint

-- ---------- ข้อความ: ร้านเพิ่มได้เฉพาะข้อความขาออก · ข้อความลูกค้ามาจาก webhook ----------
GRANT SELECT, INSERT ON chat_messages TO rental_app;
--> statement-breakpoint
GRANT UPDATE (status, error_code, external_id, via, translated_text) ON chat_messages TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON chat_messages FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
CREATE POLICY member_insert ON chat_messages FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.is_member() AND direction = 'out' AND sent_by = app.user_id()
    AND EXISTS (SELECT 1 FROM chat_conversations c WHERE c.id = chat_messages.conversation_id AND c.org_id = app.org_id()));
--> statement-breakpoint
CREATE POLICY member_update ON chat_messages FOR UPDATE TO rental_app USING (org_id = app.org_id() AND app.is_member()) WITH CHECK (org_id = app.org_id());
--> statement-breakpoint

-- ---------- ยอดใช้ต่อเดือน: อ่านได้ · เปลี่ยนผ่านฟังก์ชันที่ตรวจเพดานในคำสั่งเดียว (ไม่เกินแม้กดพร้อมกัน) ----------
GRANT SELECT ON chat_usage TO rental_app;
--> statement-breakpoint
CREATE POLICY member_read ON chat_usage FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.is_member());
--> statement-breakpoint
-- กินโควตา n หน่วย · เกินเพดาน = false (ไม่บวก) · kind: line_push / translate
CREATE FUNCTION app.chat_usage_take(kind text, month_in text, n int, cap int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE org uuid := app.org_id(); ok boolean;
BEGIN
  IF org IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF kind NOT IN ('line_push', 'translate') OR n IS NULL OR n <= 0 OR cap IS NULL OR cap < 0 OR month_in !~ '^[0-9]{4}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'invalid_usage' USING ERRCODE = '22023';
  END IF;
  INSERT INTO chat_usage (org_id, month) VALUES (org, month_in) ON CONFLICT (org_id, month) DO NOTHING;
  IF kind = 'line_push' THEN
    UPDATE chat_usage SET line_push = line_push + n WHERE org_id = org AND month = month_in AND line_push + n <= cap RETURNING true INTO ok;
  ELSE
    UPDATE chat_usage SET translate_chars = translate_chars + n WHERE org_id = org AND month = month_in AND translate_chars + n <= cap RETURNING true INTO ok;
  END IF;
  RETURN coalesce(ok, false);
END $$;
--> statement-breakpoint
-- คืนโควตาเมื่อส่ง/แปลไม่สำเร็จ (ไม่ต่ำกว่า 0)
CREATE FUNCTION app.chat_usage_refund(kind text, month_in text, n int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE org uuid := app.org_id();
BEGIN
  IF org IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF n IS NULL OR n <= 0 OR n > 5000 THEN RAISE EXCEPTION 'invalid_usage' USING ERRCODE = '22023'; END IF;
  IF kind = 'line_push' THEN
    UPDATE chat_usage SET line_push = greatest(0, line_push - n) WHERE org_id = org AND month = month_in;
  ELSIF kind = 'translate' THEN
    UPDATE chat_usage SET translate_chars = greatest(0, translate_chars - n) WHERE org_id = org AND month = month_in;
  ELSE
    RAISE EXCEPTION 'invalid_usage' USING ERRCODE = '22023';
  END IF;
END $$;
--> statement-breakpoint

-- ---------- webhook (ยังไม่รู้ตัวตน): หา secret จาก key แล้ว API ตรวจลายเซ็นก่อนเรียก chat_ingest ----------
CREATE FUNCTION auth.chat_webhook_lookup(key_in text)
RETURNS TABLE (connection_id uuid, org_id uuid, provider text, external_id text, secret_enc text, token_enc text, verify_token_enc text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT c.id, c.org_id, c.provider, c.external_id, c.secret_enc, c.token_enc, c.verify_token_enc
     FROM chat_connections c JOIN orgs o ON o.id = c.org_id
    WHERE c.webhook_key = key_in AND c.status = 'active' AND o.status = 'active' $$;
--> statement-breakpoint
-- ข้อความลูกค้าหนึ่งข้อความ · ส่งซ้ำ (webhook retry) = ไม่เพิ่ม · คืนว่าเพิ่มจริงไหม ลูกค้าใหม่ไหม และลูกค้าทักครั้งก่อนเมื่อไร (ตอบรับอัตโนมัติ)
CREATE FUNCTION auth.chat_ingest(connection uuid, ext_user text, ext_msg text, kind_in text, body_in text, reply_enc text, reply_expires timestamptz, at_in timestamptz)
RETURNS TABLE (conversation_id uuid, message_id uuid, inserted boolean, new_conversation boolean, org_id uuid, prev_inbound_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ #variable_conflict use_column
DECLARE c chat_connections%ROWTYPE; conv uuid; created boolean := false; mid uuid; at_v timestamptz; prev timestamptz;
BEGIN
  SELECT * INTO c FROM chat_connections x WHERE x.id = connection AND x.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'chat_connection_inactive' USING ERRCODE = '42501'; END IF;
  IF ext_user IS NULL OR length(ext_user) NOT BETWEEN 1 AND 100 OR ext_msg IS NULL OR length(ext_msg) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid_event' USING ERRCODE = '22023';
  END IF;
  -- เวลาจากผู้ให้บริการ: ไม่ยอมเวลาในอนาคต (เรียงแชตผิด) หรือเก่าเกิน 7 วัน
  at_v := least(greatest(coalesce(at_in, now()), now() - interval '7 days'), now());
  INSERT INTO chat_conversations AS cv (org_id, connection_id, provider, external_user_id, last_message_at)
  VALUES (c.org_id, c.id, c.provider, ext_user, at_v)
  ON CONFLICT (connection_id, external_user_id) DO NOTHING
  RETURNING cv.id INTO conv;
  IF conv IS NULL THEN
    SELECT cv.id, cv.last_inbound_at INTO conv, prev FROM chat_conversations cv WHERE cv.connection_id = c.id AND cv.external_user_id = ext_user;
  ELSE
    created := true;
  END IF;
  INSERT INTO chat_messages AS m (org_id, conversation_id, direction, kind, body, external_id, status, created_at)
  VALUES (c.org_id, conv, 'in', kind_in, left(body_in, 5000), ext_msg, 'received', at_v)
  ON CONFLICT (conversation_id, external_id) WHERE external_id IS NOT NULL DO NOTHING
  RETURNING m.id INTO mid;
  IF mid IS NOT NULL THEN
    UPDATE chat_conversations cv
       SET last_message_at = greatest(cv.last_message_at, at_v), last_inbound_at = greatest(coalesce(cv.last_inbound_at, at_v), at_v),
           last_preview = left(body_in, 140), unread_count = least(cv.unread_count + 1, 9999), status = 'open',
           reply_token_enc = coalesce(reply_enc, cv.reply_token_enc),
           reply_token_expires_at = CASE WHEN reply_enc IS NOT NULL THEN reply_expires ELSE cv.reply_token_expires_at END
     WHERE cv.id = conv;
  END IF;
  UPDATE chat_connections SET last_event_at = now(), last_error = NULL WHERE id = c.id;
  RETURN QUERY SELECT conv, mid, mid IS NOT NULL, created, c.org_id, prev;
END $$;
--> statement-breakpoint
-- ชื่อที่แสดงของลูกค้า (จาก LINE profile / Messenger) · เฉพาะบทสนทนาของการเชื่อมต่อนั้น
CREATE FUNCTION auth.chat_set_profile(connection uuid, conversation uuid, name_in text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ UPDATE chat_conversations SET display_name = left(name_in, 80)
    WHERE id = conversation AND connection_id = connection AND name_in IS NOT NULL AND length(trim(name_in)) > 0 $$;
--> statement-breakpoint
-- ใช้ reply token (ครั้งเดียว · ยังไม่หมดอายุ) · คืนค่าที่เข้ารหัส หรือ null
CREATE FUNCTION auth.chat_take_reply(connection uuid, conversation uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE t text;
BEGIN
  SELECT reply_token_enc INTO t FROM chat_conversations
   WHERE id = conversation AND connection_id = connection AND reply_token_expires_at > now() FOR UPDATE;
  UPDATE chat_conversations SET reply_token_enc = NULL, reply_token_expires_at = NULL WHERE id = conversation AND connection_id = connection;
  RETURN t;
END $$;
--> statement-breakpoint
-- บันทึกข้อความตอบรับอัตโนมัติที่ส่งแล้ว (ฟรี ไม่นับโควตา)
CREATE FUNCTION auth.chat_log_auto(connection uuid, conversation uuid, body_in text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ INSERT INTO chat_messages (org_id, conversation_id, direction, kind, body, via, status)
   SELECT cv.org_id, cv.id, 'auto', 'text', left(body_in, 5000), 'reply', 'sent' FROM chat_conversations cv
    WHERE cv.id = conversation AND cv.connection_id = connection $$;
--> statement-breakpoint
-- ค่าตั้งตอบรับอัตโนมัติของร้าน (webhook ไม่มี session)
CREATE FUNCTION auth.chat_auto_reply(connection uuid) RETURNS TABLE (enabled boolean, body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT coalesce(s.auto_reply_enabled, true), s.auto_reply_text
     FROM chat_connections c LEFT JOIN chat_settings s ON s.org_id = c.org_id WHERE c.id = connection $$;
--> statement-breakpoint
CREATE FUNCTION auth.chat_connection_error(connection uuid, err text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ UPDATE chat_connections SET last_error = left(err, 120) WHERE id = connection $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.chat_webhook_lookup(text), auth.chat_ingest(uuid, text, text, text, text, text, timestamptz, timestamptz),
  auth.chat_set_profile(uuid, uuid, text), auth.chat_take_reply(uuid, uuid), auth.chat_log_auto(uuid, uuid, text),
  auth.chat_auto_reply(uuid), auth.chat_connection_error(uuid, text), app.chat_usage_take(text, text, int, int), app.chat_usage_refund(text, text, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.chat_webhook_lookup(text), auth.chat_ingest(uuid, text, text, text, text, text, timestamptz, timestamptz),
  auth.chat_set_profile(uuid, uuid, text), auth.chat_take_reply(uuid, uuid), auth.chat_log_auto(uuid, uuid, text),
  auth.chat_auto_reply(uuid), auth.chat_connection_error(uuid, text), app.chat_usage_take(text, text, int, int), app.chat_usage_refund(text, text, int) TO rental_app;
--> statement-breakpoint

-- ---------- ลบตามอายุ (PDPA · เจ้าของตัดสิน 27 พ.ย. 2569) ----------
-- เก็บ 90 วันนับจากข้อความ · ผูกสัญญาที่ยังเปิด หรือมีข้อพิพาท = เก็บทั้งหมดจนปิด แล้วนับ 90 วันจากวันที่ปิด
CREATE FUNCTION app.chat_purge(days int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE n int; m int; cutoff timestamptz;
BEGIN
  IF days IS NULL OR days < 30 THEN RAISE EXCEPTION 'retention_too_short' USING ERRCODE = '22023'; END IF;
  cutoff := now() - make_interval(days => days);
  DELETE FROM chat_messages msg USING chat_conversations cv LEFT JOIN rentals r ON r.id = cv.rental_id
   WHERE msg.conversation_id = cv.id AND msg.created_at < cutoff
     AND NOT cv.dispute_open AND coalesce(r.status, '') <> 'active'
     AND coalesce(cv.dispute_closed_at, '-infinity') < cutoff
     AND coalesce(r.returned_at, '-infinity') < cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- บทสนทนาที่ไม่เหลือข้อความ และเงียบเกินกำหนด
  DELETE FROM chat_conversations cv
   WHERE cv.last_message_at < cutoff AND NOT cv.dispute_open
     AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.conversation_id = cv.id)
     AND NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = cv.rental_id AND (r.status = 'active' OR r.returned_at >= cutoff))
     AND coalesce(cv.dispute_closed_at, '-infinity') < cutoff;
  GET DIAGNOSTICS m = ROW_COUNT;
  DELETE FROM chat_usage WHERE month < to_char(now() - interval '13 months', 'YYYY-MM');
  RETURN n + m;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.chat_purge(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.chat_purge(int) TO rental_app;
