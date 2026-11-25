ALTER TABLE "org_settings" ADD COLUMN "open_time" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "close_time" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "cash_drawer_cap" bigint;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "expiry_warn_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "contact_line" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "contact_messenger" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "contact_instagram" text;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "marks" text;--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_hours_check" CHECK (("org_settings"."open_time" is null) = ("org_settings"."close_time" is null) and ("org_settings"."open_time" is null or ("org_settings"."open_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "org_settings"."close_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')));--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_cash_cap_check" CHECK ("org_settings"."cash_drawer_cap" is null or "org_settings"."cash_drawer_cap" > 0);--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_expiry_warn_check" CHECK ("org_settings"."expiry_warn_days" between 0 and 365);--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_social_check" CHECK (("org_settings"."contact_line" is null or "org_settings"."contact_line" ~ '^@?[A-Za-z0-9._-]{2,40}$') and ("org_settings"."contact_messenger" is null or "org_settings"."contact_messenger" ~ '^[A-Za-z0-9.]{3,60}$') and ("org_settings"."contact_instagram" is null or "org_settings"."contact_instagram" ~ '^[A-Za-z0-9._]{1,30}$'));