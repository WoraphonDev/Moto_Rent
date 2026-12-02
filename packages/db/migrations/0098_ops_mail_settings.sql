CREATE TABLE "platform"."mail_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"host" text,
	"port" integer,
	"username" text,
	"password_sealed" text,
	"from_name" text,
	"from_email" text,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_settings_single_row" CHECK ("platform"."mail_settings"."id"),
	CONSTRAINT "mail_settings_account_complete" CHECK (("platform"."mail_settings"."host" is null and "platform"."mail_settings"."port" is null and "platform"."mail_settings"."username" is null and "platform"."mail_settings"."password_sealed" is null and "platform"."mail_settings"."from_name" is null and "platform"."mail_settings"."from_email" is null)
        or ("platform"."mail_settings"."host" is not null and "platform"."mail_settings"."port" is not null and "platform"."mail_settings"."username" is not null and "platform"."mail_settings"."password_sealed" is not null and "platform"."mail_settings"."from_name" is not null and "platform"."mail_settings"."from_email" is not null)),
	CONSTRAINT "mail_settings_port_check" CHECK ("platform"."mail_settings"."port" is null or "platform"."mail_settings"."port" between 1 and 65535),
	CONSTRAINT "mail_settings_host_len" CHECK ("platform"."mail_settings"."host" is null or char_length("platform"."mail_settings"."host") between 3 and 253),
	CONSTRAINT "mail_settings_from_name_len" CHECK ("platform"."mail_settings"."from_name" is null or char_length("platform"."mail_settings"."from_name") between 1 and 80),
	CONSTRAINT "mail_settings_test_pair" CHECK (("platform"."mail_settings"."last_test_at" is null) = ("platform"."mail_settings"."last_test_ok" is null))
);
--> statement-breakpoint
ALTER TABLE "platform"."mail_settings" ADD CONSTRAINT "mail_settings_updated_by_operators_id_fk" FOREIGN KEY ("updated_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;