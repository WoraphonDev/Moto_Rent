-- เลขเรื่อง SR-0001 ใช้ร่วมทุกร้าน (ทีมงานอ้างถึงได้เลขเดียว)
CREATE SEQUENCE IF NOT EXISTS support_case_seq;
--> statement-breakpoint
CREATE TABLE "support_cases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"number" text DEFAULT 'SR-' || lpad(nextval('support_case_seq')::text, 4, '0') NOT NULL,
	"topic" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"opened_by" uuid NOT NULL,
	"invoice_id" uuid,
	"disputed_amount" bigint,
	"resolution" text,
	"assignee_operator_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "support_cases_topic_check" CHECK ("support_cases"."topic" in ('usage', 'billing', 'account', 'other', 'billing_dispute')),
	CONSTRAINT "support_cases_status_check" CHECK ("support_cases"."status" in ('new', 'in_progress', 'waiting_shop', 'answered', 'closed')),
	CONSTRAINT "support_cases_body_len" CHECK (char_length(btrim("support_cases"."body")) between 10 and 2000),
	CONSTRAINT "support_cases_dispute_check" CHECK (("support_cases"."topic" = 'billing_dispute') = ("support_cases"."invoice_id" is not null and "support_cases"."disputed_amount" is not null and "support_cases"."disputed_amount" > 0)),
	CONSTRAINT "support_cases_resolution_check" CHECK ("support_cases"."resolution" is null or "support_cases"."resolution" in ('accepted', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "support_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"author_kind" text NOT NULL,
	"author_user_id" uuid,
	"author_operator_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_messages_author_check" CHECK (("support_messages"."author_kind" = 'shop' and "support_messages"."author_user_id" is not null) or ("support_messages"."author_kind" = 'operator' and "support_messages"."author_operator_id" is not null)),
	CONSTRAINT "support_messages_body_len" CHECK (char_length(btrim("support_messages"."body")) between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_case_id_support_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."support_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "support_cases_number_key" ON "support_cases" USING btree ("number");--> statement-breakpoint
CREATE INDEX "support_cases_org_idx" ON "support_cases" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "support_messages_case_idx" ON "support_messages" USING btree ("case_id","created_at");