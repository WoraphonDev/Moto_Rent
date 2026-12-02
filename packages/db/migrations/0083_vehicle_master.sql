-- ADR 0004 ขั้น 2: ข้อมูลหลักรุ่นรถ (platform) + คำขอเพิ่มรุ่นจากร้าน + รุ่น/ปีรุ่นของรถ
-- (ตัดคำสั่งของ org_settings/chat_messages/media ที่ drizzle ใส่มาเพราะ snapshot เดิมไม่มี · มีอยู่แล้วจาก 0080/0081)
CREATE TABLE "vehicle_model_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"brand_id" uuid,
	"brand_name" text,
	"model_name" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolved_model_id" uuid,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_model_requests_status_check" CHECK ("vehicle_model_requests"."status" in ('pending', 'approved', 'matched', 'rejected')),
	CONSTRAINT "vehicle_model_requests_brand_check" CHECK ("vehicle_model_requests"."brand_id" is not null or char_length(btrim(coalesce("vehicle_model_requests"."brand_name", ''))) between 1 and 40),
	CONSTRAINT "vehicle_model_requests_name_len" CHECK (char_length(btrim("vehicle_model_requests"."model_name")) between 1 and 60),
	CONSTRAINT "vehicle_model_requests_note_len" CHECK ("vehicle_model_requests"."note" is null or char_length("vehicle_model_requests"."note") <= 300),
	CONSTRAINT "vehicle_model_requests_resolved_check" CHECK (("vehicle_model_requests"."status" = 'pending') = ("vehicle_model_requests"."resolved_at" is null))
);
--> statement-breakpoint
CREATE TABLE "platform"."vehicle_brands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_brands_name_len" CHECK (char_length(btrim("platform"."vehicle_brands"."name")) between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "platform"."vehicle_models" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"brand_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"cc_class" integer,
	"discontinued" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"source_url" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_models_name_len" CHECK (char_length(btrim("platform"."vehicle_models"."name")) between 1 and 60),
	CONSTRAINT "vehicle_models_category_check" CHECK ("platform"."vehicle_models"."category" in ('scooter', 'moped', 'big_scooter', 'motorcycle', 'atv', 'electric')),
	CONSTRAINT "vehicle_models_cc_check" CHECK ("platform"."vehicle_models"."cc_class" is null or "platform"."vehicle_models"."cc_class" between 30 and 2500)
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "model_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "model_request_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "model_year" integer;--> statement-breakpoint
ALTER TABLE "vehicle_model_requests" ADD CONSTRAINT "vehicle_model_requests_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_model_requests" ADD CONSTRAINT "vehicle_model_requests_brand_id_vehicle_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "platform"."vehicle_brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_model_requests" ADD CONSTRAINT "vehicle_model_requests_resolved_model_id_vehicle_models_id_fk" FOREIGN KEY ("resolved_model_id") REFERENCES "platform"."vehicle_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_model_requests" ADD CONSTRAINT "vehicle_model_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."vehicle_models" ADD CONSTRAINT "vehicle_models_brand_id_vehicle_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "platform"."vehicle_brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vehicle_model_requests_org_idx" ON "vehicle_model_requests" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_brands_name_key" ON "platform"."vehicle_brands" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_models_brand_name_key" ON "platform"."vehicle_models" USING btree ("brand_id",lower("name"));--> statement-breakpoint
CREATE INDEX "vehicle_models_brand_idx" ON "platform"."vehicle_models" USING btree ("brand_id");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_model_id_vehicle_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "platform"."vehicle_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_model_request_id_vehicle_model_requests_id_fk" FOREIGN KEY ("model_request_id") REFERENCES "public"."vehicle_model_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_model_idx" ON "assets" USING btree ("model_id");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_model_year_check" CHECK ("assets"."model_year" is null or "assets"."model_year" between 1980 and 2100);
