CREATE TABLE "chat_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"display_name" text,
	"external_id" text,
	"secret_enc" text NOT NULL,
	"token_enc" text NOT NULL,
	"verify_token_enc" text,
	"secret_last4" text NOT NULL,
	"token_last4" text NOT NULL,
	"webhook_key" text NOT NULL,
	"last_event_at" timestamp with time zone,
	"last_error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_connections_provider_check" CHECK ("chat_connections"."provider" in ('line', 'messenger')),
	CONSTRAINT "chat_connections_status_check" CHECK ("chat_connections"."status" in ('active', 'disabled')),
	CONSTRAINT "chat_connections_webhook_key_format" CHECK ("chat_connections"."webhook_key" ~ '^[A-Za-z0-9_-]{40,64}$')
);
--> statement-breakpoint
CREATE TABLE "chat_conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_user_id" text NOT NULL,
	"display_name" text,
	"customer_id" uuid,
	"rental_id" uuid,
	"lang_override" text,
	"status" text DEFAULT 'open' NOT NULL,
	"assigned_to" uuid,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"last_preview" text,
	"reply_token_enc" text,
	"reply_token_expires_at" timestamp with time zone,
	"dispute_open" boolean DEFAULT false NOT NULL,
	"dispute_closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_conversations_provider_check" CHECK ("chat_conversations"."provider" in ('line', 'messenger')),
	CONSTRAINT "chat_conversations_status_check" CHECK ("chat_conversations"."status" in ('open', 'done')),
	CONSTRAINT "chat_conversations_lang_check" CHECK ("chat_conversations"."lang_override" is null or "chat_conversations"."lang_override" in ('thai', 'foreign')),
	CONSTRAINT "chat_conversations_unread_check" CHECK ("chat_conversations"."unread_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"kind" text DEFAULT 'text' NOT NULL,
	"body" text NOT NULL,
	"lang" text,
	"original_text" text,
	"translated_text" text,
	"external_id" text,
	"client_id" uuid,
	"sent_by" uuid,
	"via" text,
	"status" text DEFAULT 'received' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_direction_check" CHECK ("chat_messages"."direction" in ('in', 'out', 'auto')),
	CONSTRAINT "chat_messages_kind_check" CHECK ("chat_messages"."kind" in ('text', 'image', 'sticker', 'other')),
	CONSTRAINT "chat_messages_status_check" CHECK ("chat_messages"."status" in ('received', 'sending', 'sent', 'failed')),
	CONSTRAINT "chat_messages_lang_check" CHECK ("chat_messages"."lang" is null or "chat_messages"."lang" in ('th', 'en')),
	CONSTRAINT "chat_messages_via_check" CHECK ("chat_messages"."via" is null or "chat_messages"."via" in ('reply', 'push', 'send')),
	CONSTRAINT "chat_messages_body_len" CHECK (length("chat_messages"."body") <= 5000)
);
--> statement-breakpoint
CREATE TABLE "chat_settings" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"translate_enabled" boolean DEFAULT true NOT NULL,
	"auto_translate_incoming" boolean DEFAULT false NOT NULL,
	"translate_monthly_cap" integer DEFAULT 100000 NOT NULL,
	"line_monthly_quota" integer DEFAULT 300 NOT NULL,
	"line_quota_warn" boolean DEFAULT true NOT NULL,
	"auto_reply_enabled" boolean DEFAULT true NOT NULL,
	"auto_reply_text" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_settings_cap_check" CHECK ("chat_settings"."translate_monthly_cap" between 0 and 2000000),
	CONSTRAINT "chat_settings_quota_check" CHECK ("chat_settings"."line_monthly_quota" between 0 and 1000000),
	CONSTRAINT "chat_settings_auto_reply_len" CHECK ("chat_settings"."auto_reply_text" is null or length("chat_settings"."auto_reply_text") <= 500)
);
--> statement-breakpoint
CREATE TABLE "chat_usage" (
	"org_id" uuid NOT NULL,
	"month" text NOT NULL,
	"line_push" integer DEFAULT 0 NOT NULL,
	"translate_chars" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "chat_usage_org_id_month_pk" PRIMARY KEY("org_id","month"),
	CONSTRAINT "chat_usage_month_format" CHECK ("chat_usage"."month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "chat_usage_nonneg" CHECK ("chat_usage"."line_push" >= 0 and "chat_usage"."translate_chars" >= 0)
);
--> statement-breakpoint
ALTER TABLE "chat_connections" ADD CONSTRAINT "chat_connections_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_connections" ADD CONSTRAINT "chat_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_connection_id_chat_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."chat_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_rental_id_rentals_id_fk" FOREIGN KEY ("rental_id") REFERENCES "public"."rentals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_conversation_id_chat_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_settings" ADD CONSTRAINT "chat_settings_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_settings" ADD CONSTRAINT "chat_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_usage" ADD CONSTRAINT "chat_usage_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_connections_org_provider_key" ON "chat_connections" USING btree ("org_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_connections_webhook_key" ON "chat_connections" USING btree ("webhook_key");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_user_key" ON "chat_conversations" USING btree ("connection_id","external_user_id");--> statement-breakpoint
CREATE INDEX "chat_conversations_org_last_idx" ON "chat_conversations" USING btree ("org_id","last_message_at");--> statement-breakpoint
CREATE INDEX "chat_conversations_rental_idx" ON "chat_conversations" USING btree ("rental_id");--> statement-breakpoint
CREATE INDEX "chat_conversations_customer_idx" ON "chat_conversations" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "chat_messages_conv_idx" ON "chat_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_org_created_idx" ON "chat_messages" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_external_key" ON "chat_messages" USING btree ("conversation_id","external_id") WHERE "chat_messages"."external_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_client_key" ON "chat_messages" USING btree ("conversation_id","client_id") WHERE "chat_messages"."client_id" is not null;