-- ADR 0004 ขั้น 3 · เชื่อม LINE ของลูกค้าด้วยรหัสครั้งเดียว
-- webhook ไม่มี session: API หา "รหัส → ร้าน/ลูกค้า/พนักงานที่ขอรหัส" จาก Valkey (ใช้ครั้งเดียว 15 นาที) แล้วผูกผ่านฟังก์ชันนี้
-- ผูกได้เฉพาะ: แชต LINE ของการเชื่อมต่อนั้น + ร้านเดียวกัน + ลูกค้าของร้านนั้น · ลงประวัติในธุรกรรมเดียวกัน (ผู้กระทำ = พนักงานที่ขอรหัส)
-- คืนชื่อลูกค้า · null = ไม่ตรงเงื่อนไข (ไม่ผูก)
CREATE FUNCTION auth.chat_link_customer(connection uuid, conversation uuid, org_in uuid, customer_in uuid, actor uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ DECLARE cname text; prev uuid;
BEGIN
  SELECT c.full_name INTO cname FROM customers c WHERE c.id = customer_in AND c.org_id = org_in;
  IF cname IS NULL THEN RETURN NULL; END IF;
  SELECT cv.customer_id INTO prev FROM chat_conversations cv
   WHERE cv.id = conversation AND cv.connection_id = connection AND cv.org_id = org_in AND cv.provider = 'line' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE chat_conversations SET customer_id = customer_in WHERE id = conversation;
  INSERT INTO audit_log (org_id, actor_user_id, action, entity_type, entity_id, before, after)
  VALUES (org_in, actor, 'chat.customer_linked', 'chat_conversation', conversation::text,
          CASE WHEN prev IS NULL THEN NULL ELSE jsonb_build_object('customerId', prev) END,
          jsonb_build_object('customerId', customer_in, 'via', 'line_code'));
  RETURN cname;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.chat_link_customer(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.chat_link_customer(uuid, uuid, uuid, uuid, uuid) TO rental_app;
