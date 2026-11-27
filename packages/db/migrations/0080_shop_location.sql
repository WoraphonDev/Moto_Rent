-- ปุ่มด่วนในแชต "ตำแหน่งร้าน" · ที่อยู่ร้าน + ลิงก์แผนที่ (Google Maps / Apple Maps เท่านั้น https) · ว่าง = ไม่มีปุ่ม
ALTER TABLE "org_settings" ADD COLUMN "shop_address" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "map_url" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_location_check" CHECK (("org_settings"."shop_address" is null or char_length("org_settings"."shop_address") between 3 and 200) and ("org_settings"."map_url" is null or (char_length("org_settings"."map_url") <= 300 and "org_settings"."map_url" ~ '^https://(maps\.app\.goo\.gl/|goo\.gl/maps/|(www\.)?google\.[a-z.]{2,6}/maps|maps\.google\.[a-z.]{2,6}/|maps\.apple\.com/)[^\s<>"]*$')));
