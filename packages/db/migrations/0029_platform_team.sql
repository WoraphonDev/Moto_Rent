CREATE SCHEMA "platform";
--> statement-breakpoint
CREATE TABLE "platform"."operator_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"token_hash" text NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"roles" text[] NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_operator_id" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "operator_invitations_roles_check" CHECK (cardinality("platform"."operator_invitations"."roles") >= 1 and "platform"."operator_invitations"."roles" <@ array['admin','support','billing','payments']::text[])
);
--> statement-breakpoint
CREATE TABLE "platform"."operator_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"operator_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"stage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip" text,
	CONSTRAINT "operator_sessions_stage_check" CHECK ("platform"."operator_sessions"."stage" in ('totp', 'enroll', 'full'))
);
--> statement-breakpoint
CREATE TABLE "platform"."operators" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"roles" text[] NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secret" text,
	"totp_pending_secret" text,
	"totp_enabled_at" timestamp with time zone,
	"totp_last_step" bigint,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	"disabled_by" uuid,
	CONSTRAINT "operators_username_format" CHECK ("platform"."operators"."username" ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$'),
	CONSTRAINT "operators_roles_check" CHECK (cardinality("platform"."operators"."roles") >= 1 and "platform"."operators"."roles" <@ array['admin','support','billing','payments']::text[])
);
--> statement-breakpoint
CREATE TABLE "platform"."audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "platform"."audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"operator_id" uuid,
	"action" text NOT NULL,
	"org_id" uuid,
	"entity_type" text,
	"entity_id" text,
	"detail" jsonb,
	"ip" text
);
--> statement-breakpoint
CREATE TABLE "platform"."shop_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"operator_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_notes_body_len" CHECK (char_length("platform"."shop_notes"."body") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "platform"."operator_invitations" ADD CONSTRAINT "operator_invitations_created_by_operators_id_fk" FOREIGN KEY ("created_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."operator_sessions" ADD CONSTRAINT "operator_sessions_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."audit_log" ADD CONSTRAINT "audit_log_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."audit_log" ADD CONSTRAINT "audit_log_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."shop_notes" ADD CONSTRAINT "shop_notes_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."shop_notes" ADD CONSTRAINT "shop_notes_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "operator_invitations_token_key" ON "platform"."operator_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "operator_sessions_token_key" ON "platform"."operator_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "operator_sessions_operator_idx" ON "platform"."operator_sessions" USING btree ("operator_id");--> statement-breakpoint
CREATE UNIQUE INDEX "operators_username_key" ON "platform"."operators" USING btree (lower("username"));--> statement-breakpoint
CREATE INDEX "platform_audit_at_idx" ON "platform"."audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "platform_audit_operator_idx" ON "platform"."audit_log" USING btree ("operator_id","at");--> statement-breakpoint
CREATE INDEX "platform_audit_org_idx" ON "platform"."audit_log" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "shop_notes_org_idx" ON "platform"."shop_notes" USING btree ("org_id","created_at");