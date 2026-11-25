CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("org_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_action_time_idx" ON "audit_log" USING btree ("org_id","action","created_at");--> statement-breakpoint
CREATE INDEX "bill_lines_rental_idx" ON "bill_lines" USING btree ("rental_id");--> statement-breakpoint
CREATE INDEX "rental_items_asset_idx" ON "rental_items" USING btree ("asset_id","released_at");--> statement-breakpoint
CREATE INDEX "fleet_count_scans_asset_idx" ON "fleet_count_scans" USING btree ("asset_id","scanned_at");