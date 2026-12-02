-- อีเมลระบบ (ops › ตั้งค่า) · ทีมงาน (rental_platform) อ่าน/เพิ่ม/แก้แถวเดียวได้ตรง · ลบไม่ได้
-- API ร้าน/ก่อนเข้าระบบ (rental_app) ไม่มีสิทธิ์ใน schema platform → อ่านค่าที่ใช้ส่งผ่าน auth.mail_settings() เท่านั้น
GRANT SELECT, INSERT, UPDATE ON platform.mail_settings TO rental_platform;
--> statement-breakpoint
CREATE FUNCTION auth.mail_settings()
RETURNS TABLE (enabled boolean, host text, port int, username text, password_sealed text, from_name text, from_email text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.enabled, s.host, s.port, s.username, s.password_sealed, s.from_name, s.from_email, s.updated_at
     FROM platform.mail_settings s WHERE s.id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mail_settings() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.mail_settings() TO rental_app;
