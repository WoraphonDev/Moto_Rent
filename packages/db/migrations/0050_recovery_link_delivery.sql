ALTER TABLE "recovery_requests" ADD COLUMN "link_issued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recovery_requests" ADD COLUMN "link_sent_at" timestamp with time zone;