CREATE TABLE "platform"."bank_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"amount" bigint NOT NULL,
	"reference" text,
	"account" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_entries_amount_check" CHECK ("platform"."bank_entries"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "platform"."payment_matches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"bank_entry_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"report_id" uuid,
	"amount" bigint NOT NULL,
	"matched_by" uuid NOT NULL,
	"matched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"reverse_reason" text,
	CONSTRAINT "payment_matches_amount_check" CHECK ("platform"."payment_matches"."amount" > 0),
	CONSTRAINT "payment_matches_reverse_check" CHECK (("platform"."payment_matches"."reversed_at" is null) = ("platform"."payment_matches"."reversed_by" is null) and ("platform"."payment_matches"."reversed_at" is null or char_length(btrim(coalesce("platform"."payment_matches"."reverse_reason", ''))) >= 3))
);
--> statement-breakpoint
CREATE TABLE "platform"."payment_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"transferred_at" timestamp with time zone NOT NULL,
	"bank_ref" text,
	"slip_key" text,
	"slip_type" text,
	"reported_by" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reject_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reports_status_check" CHECK ("platform"."payment_reports"."status" in ('pending', 'rejected', 'matched')),
	CONSTRAINT "payment_reports_amount_check" CHECK ("platform"."payment_reports"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "platform"."bank_entries" ADD CONSTRAINT "bank_entries_created_by_operators_id_fk" FOREIGN KEY ("created_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_matches" ADD CONSTRAINT "payment_matches_bank_entry_id_bank_entries_id_fk" FOREIGN KEY ("bank_entry_id") REFERENCES "platform"."bank_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_matches" ADD CONSTRAINT "payment_matches_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_matches" ADD CONSTRAINT "payment_matches_report_id_payment_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "platform"."payment_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_matches" ADD CONSTRAINT "payment_matches_matched_by_operators_id_fk" FOREIGN KEY ("matched_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_matches" ADD CONSTRAINT "payment_matches_reversed_by_operators_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_reports" ADD CONSTRAINT "payment_reports_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_reports" ADD CONSTRAINT "payment_reports_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."payment_reports" ADD CONSTRAINT "payment_reports_decided_by_operators_id_fk" FOREIGN KEY ("decided_by") REFERENCES "platform"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_entries_unique" ON "platform"."bank_entries" USING btree ("account",coalesce("reference", ''),"received_at","amount");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_matches_entry_active" ON "platform"."payment_matches" USING btree ("bank_entry_id") WHERE "platform"."payment_matches"."reversed_at" is null;--> statement-breakpoint
CREATE INDEX "payment_matches_invoice_idx" ON "platform"."payment_matches" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_reports_client_key" ON "platform"."payment_reports" USING btree ("org_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_reports_one_pending" ON "platform"."payment_reports" USING btree ("invoice_id") WHERE "platform"."payment_reports"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "payment_reports_invoice_idx" ON "platform"."payment_reports" USING btree ("invoice_id");