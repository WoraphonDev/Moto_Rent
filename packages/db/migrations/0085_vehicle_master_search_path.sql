-- ADR 0004 ขั้น 2: ฟังก์ชัน definer ของ 0084 ต้องค้น pg_temp เป็นลำดับสุดท้าย (กติกา B10 · กันตาราง/ฟังก์ชันชั่วคราวปลอมตัว)
ALTER FUNCTION app.vehicle_catalog() SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION app.vehicle_brands() SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION platform.model_requests(text, int) SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION platform.model_request_resolve(uuid, uuid, text, uuid) SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION platform.vehicle_model_usage() SET search_path = pg_catalog, public, pg_temp;
