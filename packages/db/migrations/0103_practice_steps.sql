CREATE TABLE "practice_steps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"step" text NOT NULL,
	"first_done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_steps_step_check" CHECK ("practice_steps"."step" in ('scan', 'photos', 'deposit', 'return', 'shift'))
);
--> statement-breakpoint
ALTER TABLE "practice_steps" ADD CONSTRAINT "practice_steps_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_steps" ADD CONSTRAINT "practice_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "practice_steps_user_step_key" ON "practice_steps" USING btree ("org_id","user_id","step");