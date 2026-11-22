CREATE TABLE "cash_shifts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid,
	"user_id" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_float" bigint NOT NULL,
	"closed_at" timestamp with time zone,
	"expected_cash" bigint,
	"counted_cash" bigint,
	"counted_detail" jsonb,
	"note" text,
	"float_left" bigint,
	"reopened_at" timestamp with time zone,
	"reopened_by" uuid,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_shifts_money_check" CHECK ("cash_shifts"."opening_float" >= 0 and coalesce("cash_shifts"."counted_cash", 0) >= 0 and coalesce("cash_shifts"."float_left", 0) >= 0),
	CONSTRAINT "cash_shifts_closed_check" CHECK (("cash_shifts"."closed_at" is null and "cash_shifts"."counted_cash" is null and "cash_shifts"."expected_cash" is null)
        or ("cash_shifts"."closed_at" is not null and "cash_shifts"."counted_cash" is not null and "cash_shifts"."expected_cash" is not null and "cash_shifts"."float_left" is not null)),
	CONSTRAINT "cash_shifts_reason_check" CHECK ("cash_shifts"."closed_at" is null or "cash_shifts"."counted_cash" = "cash_shifts"."expected_cash" or "cash_shifts"."note" is not null)
);
--> statement-breakpoint
CREATE TABLE "fleet_count_scans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"scanned_by" uuid NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fleet_counts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid,
	"business_date" date NOT NULL,
	"kind" text NOT NULL,
	"started_by" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"missing_count" integer,
	"result" jsonb,
	CONSTRAINT "fleet_counts_kind_check" CHECK ("fleet_counts"."kind" in ('morning', 'evening')),
	CONSTRAINT "fleet_counts_done_check" CHECK (("fleet_counts"."completed_at" is null) = ("fleet_counts"."completed_by" is null) and ("fleet_counts"."completed_at" is null) = ("fleet_counts"."result" is null))
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"rental_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_events_kind_check" CHECK (("usage_events"."kind" = 'release' and "usage_events"."amount" > 0) or ("usage_events"."kind" = 'reversal' and "usage_events"."amount" < 0))
);
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "deposit_method" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "passport_no" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "passport_name" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "drawer_slot" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "deposit_returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "deposit_returned_by" uuid;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "released_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_count_scans" ADD CONSTRAINT "fleet_count_scans_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_count_scans" ADD CONSTRAINT "fleet_count_scans_count_id_fleet_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."fleet_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_count_scans" ADD CONSTRAINT "fleet_count_scans_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_count_scans" ADD CONSTRAINT "fleet_count_scans_scanned_by_users_id_fk" FOREIGN KEY ("scanned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_counts" ADD CONSTRAINT "fleet_counts_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_counts" ADD CONSTRAINT "fleet_counts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_counts" ADD CONSTRAINT "fleet_counts_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_counts" ADD CONSTRAINT "fleet_counts_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_rental_id_rentals_id_fk" FOREIGN KEY ("rental_id") REFERENCES "public"."rentals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_shifts_one_open_per_user" ON "cash_shifts" USING btree ("org_id","user_id") WHERE "cash_shifts"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "cash_shifts_org_time_idx" ON "cash_shifts" USING btree ("org_id","opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_count_scans_key" ON "fleet_count_scans" USING btree ("count_id","asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_counts_slot_key" ON "fleet_counts" USING btree ("org_id",coalesce("branch_id", '00000000-0000-0000-0000-000000000000'::uuid),"business_date","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_once" ON "usage_events" USING btree ("rental_id","asset_id","kind");--> statement-breakpoint
CREATE INDEX "usage_events_org_time_idx" ON "usage_events" USING btree ("org_id","occurred_at");--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_deposit_returned_by_users_id_fk" FOREIGN KEY ("deposit_returned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rentals_drawer_slot_held" ON "rentals" USING btree ("org_id",upper("drawer_slot")) WHERE "rentals"."deposit_method" = 'passport' and "rentals"."deposit_returned_at" is null;--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_deposit_method_check" CHECK ("rentals"."deposit_method" in ('passport', 'cash', 'none'));--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_deposit_detail_check" CHECK (("rentals"."deposit_method" <> 'passport' or ("rentals"."passport_no" is not null and "rentals"."passport_name" is not null and "rentals"."drawer_slot" is not null))
        and ("rentals"."deposit_method" <> 'cash' or coalesce("rentals"."deposit", 0) > 0));--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_deposit_returned_check" CHECK (("rentals"."deposit_returned_at" is null) = ("rentals"."deposit_returned_by" is null));--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_released_check" CHECK (("rentals"."released_at" is null) = ("rentals"."released_by" is null));