ALTER TABLE "bill_lines" DROP CONSTRAINT "bill_lines_kind_check";--> statement-breakpoint
ALTER TABLE "bill_lines" DROP CONSTRAINT "bill_lines_discount_check";--> statement-breakpoint
ALTER TABLE "bill_lines" DROP CONSTRAINT "bill_lines_reason_check";--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_kind_check" CHECK ("bill_lines"."kind" in ('rental', 'extension', 'late_fee', 'fuel', 'damage', 'gear', 'discount', 'cancel', 'other'));--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_discount_check" CHECK (("bill_lines"."kind" in ('discount', 'cancel')) = ("bill_lines"."amount" < 0));--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_reason_check" CHECK ("bill_lines"."kind" not in ('discount', 'cancel', 'other') or "bill_lines"."reason" is not null);