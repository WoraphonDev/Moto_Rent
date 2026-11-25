-- ฟังก์ชัน definer ของช่วง 2a/2b ต้องค้น pg_temp ท้ายสุด (กฎเดียวกับ Codex B10 #1)
ALTER FUNCTION app.seed_pay_later_reasons(uuid) SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION app.orgs_seed_defaults() SET search_path = pg_catalog, public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION app.legacy_hotel_accommodation() SET search_path = pg_catalog, public, pg_temp;
