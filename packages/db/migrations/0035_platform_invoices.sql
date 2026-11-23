CREATE TABLE "platform"."invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text,
	"reference" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_invoice_lines_kind_check" CHECK ("platform"."invoice_lines"."kind" in ('release', 'reversal', 'late', 'adjustment')),
	CONSTRAINT "platform_invoice_lines_reason_check" CHECK ("platform"."invoice_lines"."kind" <> 'adjustment' or ("platform"."invoice_lines"."reason" is not null and char_length(btrim("platform"."invoice_lines"."reason")) between 3 and 500))
);
--> statement-breakpoint
CREATE TABLE "platform"."invoice_usage" (
	"usage_event_id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"asset_code" text,
	"late" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"period" text NOT NULL,
	"number" text NOT NULL,
	"timezone" text NOT NULL,
	"status" text NOT NULL,
	"total" bigint NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_by" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "platform_invoices_status_check" CHECK ("platform"."invoices"."status" in ('issued', 'paid', 'zero')),
	CONSTRAINT "platform_invoices_period_format" CHECK ("platform"."invoices"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "platform"."pending_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"source_invoice_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"reference" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_invoice_id" uuid,
	CONSTRAINT "platform_pending_adjustments_amount_check" CHECK ("platform"."pending_adjustments"."amount" <> 0)
);
--> statement-breakpoint
ALTER TABLE "platform"."invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."invoice_lines" ADD CONSTRAINT "invoice_lines_created_by_operators_id_fk" FOREIGN KEY ("created_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."invoice_usage" ADD CONSTRAINT "invoice_usage_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."invoices" ADD CONSTRAINT "invoices_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."invoices" ADD CONSTRAINT "invoices_issued_by_operators_id_fk" FOREIGN KEY ("issued_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."pending_adjustments" ADD CONSTRAINT "pending_adjustments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."pending_adjustments" ADD CONSTRAINT "pending_adjustments_source_invoice_id_invoices_id_fk" FOREIGN KEY ("source_invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."pending_adjustments" ADD CONSTRAINT "pending_adjustments_created_by_operators_id_fk" FOREIGN KEY ("created_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."pending_adjustments" ADD CONSTRAINT "pending_adjustments_applied_invoice_id_invoices_id_fk" FOREIGN KEY ("applied_invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_invoice_lines_invoice_idx" ON "platform"."invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "platform_invoice_usage_invoice_idx" ON "platform"."invoice_usage" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_invoices_org_period_key" ON "platform"."invoices" USING btree ("org_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_invoices_number_key" ON "platform"."invoices" USING btree ("number");--> statement-breakpoint
CREATE INDEX "platform_invoices_period_idx" ON "platform"."invoices" USING btree ("period");--> statement-breakpoint
CREATE INDEX "platform_pending_adjustments_org_idx" ON "platform"."pending_adjustments" USING btree ("org_id");