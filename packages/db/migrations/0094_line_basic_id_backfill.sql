-- ADR 0004 ขั้น 3 (ผู้ตรวจอิสระ): basic ID ของ LINE OA ที่ถาม LINE ทีหลัง ต้องเก็บได้ไม่ว่าใครกดขอรหัส
-- (นโยบาย UPDATE ของ chat_connections ให้เฉพาะเจ้าของ · พนักงาน/ผู้จัดการขอรหัสเชื่อม LINE ได้)
-- เขียนได้เฉพาะ basic_id ของการเชื่อมต่อ LINE ของร้านนั้น · เฉพาะที่ยังว่าง · รูปแบบตาม check ของตาราง
CREATE FUNCTION auth.chat_set_basic_id(connection uuid, org_in uuid, basic_in text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ UPDATE chat_connections SET basic_id = basic_in
    WHERE id = connection AND org_id = org_in AND provider = 'line' AND basic_id IS NULL $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.chat_set_basic_id(uuid, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.chat_set_basic_id(uuid, uuid, text) TO rental_app;
