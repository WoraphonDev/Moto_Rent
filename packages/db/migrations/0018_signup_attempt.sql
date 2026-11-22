ALTER TABLE "orgs" ADD COLUMN "signup_attempt_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "orgs_signup_attempt_key" ON "orgs" USING btree ("signup_attempt_hash");