CREATE TABLE "request_voids" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"request_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_voids_kind_check" CHECK ("request_voids"."kind" in ('payment', 'extension'))
);
--> statement-breakpoint
ALTER TABLE "request_voids" ADD CONSTRAINT "request_voids_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_voids" ADD CONSTRAINT "request_voids_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "request_voids_request_key" ON "request_voids" USING btree ("org_id","kind","request_id");--> statement-breakpoint
CREATE INDEX "request_voids_target_idx" ON "request_voids" USING btree ("target_id");