-- รหัสคำขอสมัครย้ายจาก orgs.signup_attempt_hash (0018–0019) ไปตาราง signup_attempts ที่มีวงจรชัดเจน (created / abandoned)
-- เหตุ: แบบเดิมแยก "คำขอเดิมยังไม่ commit / หมดเวลากู้ / กู้ไม่ผ่าน" ออกจาก "ไม่ได้สร้าง" ไม่ได้ (Friday re-review 2026-11-23)
DROP TRIGGER orgs_signup_attempt_guard ON orgs;--> statement-breakpoint
DROP FUNCTION app.orgs_signup_attempt_guard();--> statement-breakpoint
CREATE TABLE "signup_attempts" (
	"attempt_hash" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"org_id" uuid,
	"owner_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "signup_attempts_state_check" CHECK ("signup_attempts"."state" in ('created', 'abandoned')),
	CONSTRAINT "signup_attempts_hash_format" CHECK ("signup_attempts"."attempt_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
DROP INDEX "orgs_signup_attempt_key";--> statement-breakpoint
ALTER TABLE "signup_attempts" ADD CONSTRAINT "signup_attempts_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signup_attempts" ADD CONSTRAINT "signup_attempts_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orgs" DROP COLUMN "signup_attempt_hash";