-- ช่วง 2d · เกณฑ์ความเสี่ยงและ "ตรวจแล้ว" · เจ้าของเท่านั้น (อ่านและเขียน) · ไม่มีลบ
ALTER TABLE risk_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE risk_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON risk_settings, risk_reviews TO rental_app;
--> statement-breakpoint
CREATE POLICY owner_all ON risk_settings FOR ALL TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner')
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner' AND updated_by = app.user_id());
--> statement-breakpoint
CREATE POLICY owner_all ON risk_reviews FOR ALL TO rental_app
  USING (org_id = app.org_id() AND app.org_role() = 'owner')
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner' AND reviewed_by = app.user_id());
