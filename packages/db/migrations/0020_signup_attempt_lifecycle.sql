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
-- ย้ายรหัสคำขอของร้านที่สร้างด้วยกลไก 0018–0019 ก่อนลบคอลัมน์ (Friday round 3 · P1)
-- ข้อยกเว้นกติกา "ห้ามแก้ migration ที่รันไปแล้ว": Zo อนุมัติ 2026-11-23 เพราะไฟล์นี้ยังไม่เคยรันบนฐานข้อมูลที่ยังอยู่
--   (0018–0022 อยู่แค่ใน branch ในเครื่อง · rental-dev = 0017, moto-audit = 0013 · image deploy ล่าสุด build ก่อน 0018 · รันแค่ใน fixture ที่ลบแล้ว)
--   ฐานข้อมูลที่เคยรันไฟล์ฉบับก่อนแก้ จะไม่รันซ้ำและไม่มีข้อมูลเดิมให้ย้ายแล้ว (ต้องอาศัย backup)
-- เวลาสร้างเดิม = orgs.created_at (หน้าต่างกู้ 30 นาทีของ 0019 นับจากเวลานี้) ไม่ใช่เวลาอัปเกรด
-- เจ้าของ = สมาชิก role owner คนแรกของร้าน (ผู้สร้าง · สถานะใดก็ได้) · ไม่มี → null: ยังนับว่า "สร้างแล้ว" แต่กู้ไม่ได้ ไม่ใช่ "ไม่ได้สร้าง"
INSERT INTO "signup_attempts" ("attempt_hash", "state", "org_id", "owner_user_id", "created_at")
SELECT o."signup_attempt_hash", 'created', o."id",
       (SELECT m."user_id" FROM "memberships" m WHERE m."org_id" = o."id" AND m."role" = 'owner' ORDER BY m."created_at", m."user_id" LIMIT 1),
       o."created_at"
FROM "orgs" o
WHERE o."signup_attempt_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" DROP COLUMN "signup_attempt_hash";