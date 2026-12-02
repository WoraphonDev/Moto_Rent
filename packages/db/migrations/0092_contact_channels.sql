ALTER TABLE "message_templates" ADD COLUMN "body_th" text;--> statement-breakpoint
ALTER TABLE "chat_connections" ADD COLUMN "basic_id" text;--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_body_th_len" CHECK ("message_templates"."body_th" is null or char_length("message_templates"."body_th") between 5 and 1000);--> statement-breakpoint
ALTER TABLE "chat_connections" ADD CONSTRAINT "chat_connections_basic_id_format" CHECK ("chat_connections"."basic_id" is null or "chat_connections"."basic_id" ~ '^@[A-Za-z0-9._-]{2,40}$');