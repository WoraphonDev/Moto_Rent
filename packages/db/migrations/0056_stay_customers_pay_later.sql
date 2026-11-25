CREATE TABLE "accommodations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pay_later" boolean DEFAULT false NOT NULL,
	"no_deposit" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accommodations_name_len" CHECK (char_length(btrim("accommodations"."name")) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "pay_later_reasons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"partner_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_later_reasons_label_len" CHECK (char_length(btrim("pay_later_reasons"."label")) between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "kind" text DEFAULT 'foreign' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "kind_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "doc_no" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "doc_no_norm" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "phone_norm" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "line_id" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "province" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_accommodation_id" uuid;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_name" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_room" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_checkout_date" date;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_pay_later" boolean;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "stay_no_deposit" boolean;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "pay_later_reason_id" uuid;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "pay_later_reason_text" text;--> statement-breakpoint
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_later_reasons" ADD CONSTRAINT "pay_later_reasons_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodations_org_name_key" ON "accommodations" USING btree ("org_id",lower(btrim("name")));--> statement-breakpoint
CREATE UNIQUE INDEX "pay_later_reasons_org_label_key" ON "pay_later_reasons" USING btree ("org_id",lower(btrim("label")));--> statement-breakpoint
CREATE UNIQUE INDEX "pay_later_reasons_one_partner_default" ON "pay_later_reasons" USING btree ("org_id") WHERE "pay_later_reasons"."partner_default";--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_stay_accommodation_id_accommodations_id_fk" FOREIGN KEY ("stay_accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_pay_later_reason_id_pay_later_reasons_id_fk" FOREIGN KEY ("pay_later_reason_id") REFERENCES "public"."pay_later_reasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customers_doc_norm_idx" ON "customers" USING btree ("org_id","doc_no_norm");--> statement-breakpoint
CREATE INDEX "customers_phone_norm_idx" ON "customers" USING btree ("org_id","phone_norm");--> statement-breakpoint
CREATE INDEX "rentals_stay_checkout_idx" ON "rentals" USING btree ("org_id","stay_checkout_date");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_kind_check" CHECK ("customers"."kind" in ('thai', 'foreign'));--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_stay_partner_check" CHECK (("rentals"."stay_pay_later" is null) = ("rentals"."stay_no_deposit" is null) and ("rentals"."stay_pay_later" is null or "rentals"."stay_accommodation_id" is not null));--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_pay_later_reason_check" CHECK (("rentals"."pay_later_reason_id" is null or "rentals"."pay_later_reason_text" is null) and ("rentals"."payment_mode" = 'at_checkout' or ("rentals"."pay_later_reason_id" is null and "rentals"."pay_later_reason_text" is null)));