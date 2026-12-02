CREATE TABLE "drawer_slots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawer_slots_label_format" CHECK ("drawer_slots"."label" ~ '^[A-Z0-9-]{1,12}$')
);
--> statement-breakpoint
CREATE TABLE "reason_options" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reason_options_kind_check" CHECK ("reason_options"."kind" in ('rental_cancel', 'bill_void', 'refund', 'late_fee', 'discount', 'stock_adjust', 'shift_mismatch', 'shift_reopen')),
	CONSTRAINT "reason_options_label_len" CHECK (char_length(btrim("reason_options"."label")) between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "drawer_slots" ADD CONSTRAINT "drawer_slots_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reason_options" ADD CONSTRAINT "reason_options_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drawer_slots_org_label_key" ON "drawer_slots" USING btree ("org_id",upper("label"));--> statement-breakpoint
CREATE UNIQUE INDEX "reason_options_org_kind_label_key" ON "reason_options" USING btree ("org_id","kind",lower(btrim("label")));