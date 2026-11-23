-- B7 · แจ้งเตือน (Q3-A) · RLS ต่อร้าน + ฟังก์ชันของตัวส่ง (งานเบื้องหลัง ไม่มี session ร้าน)
-- ผู้รับ = เจ้าของเสมอ + ผู้จัดการที่เจ้าของเลือก · กล่องแจ้งเตือนเห็นเฉพาะของตัวเอง

ALTER TABLE notification_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_recipients ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON notification_settings TO rental_app;
--> statement-breakpoint
CREATE POLICY admin_read ON notification_settings FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager'));
--> statement-breakpoint
CREATE POLICY owner_insert ON notification_settings FOR INSERT TO rental_app WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint
CREATE POLICY owner_update ON notification_settings FOR UPDATE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner') WITH CHECK (org_id = app.org_id());
--> statement-breakpoint

GRANT SELECT, INSERT, DELETE ON notification_recipients TO rental_app;
--> statement-breakpoint
CREATE POLICY admin_read ON notification_recipients FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager'));
--> statement-breakpoint
CREATE POLICY owner_insert ON notification_recipients FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND app.org_role() = 'owner'
    AND EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = app.org_id() AND m.user_id = notification_recipients.user_id AND m.status = 'active' AND m.role = 'manager'));
--> statement-breakpoint
CREATE POLICY owner_delete ON notification_recipients FOR DELETE TO rental_app USING (org_id = app.org_id() AND app.org_role() = 'owner');
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions TO rental_app;
--> statement-breakpoint
CREATE POLICY self_or_owner_read ON push_subscriptions FOR SELECT TO rental_app
  USING (org_id = app.org_id() AND (user_id = app.user_id() OR app.org_role() = 'owner'));
--> statement-breakpoint
CREATE POLICY self_insert ON push_subscriptions FOR INSERT TO rental_app
  WITH CHECK (org_id = app.org_id() AND user_id = app.user_id() AND app.org_role() IN ('owner', 'manager'));
--> statement-breakpoint
CREATE POLICY self_update ON push_subscriptions FOR UPDATE TO rental_app USING (org_id = app.org_id() AND user_id = app.user_id()) WITH CHECK (org_id = app.org_id() AND user_id = app.user_id());
--> statement-breakpoint
CREATE POLICY self_delete ON push_subscriptions FOR DELETE TO rental_app USING (org_id = app.org_id() AND user_id = app.user_id());
--> statement-breakpoint

GRANT SELECT, UPDATE (read_at) ON notifications TO rental_app;
--> statement-breakpoint
CREATE POLICY self_read ON notifications FOR SELECT TO rental_app USING (org_id = app.org_id() AND user_id = app.user_id());
--> statement-breakpoint
CREATE POLICY self_mark ON notifications FOR UPDATE TO rental_app USING (org_id = app.org_id() AND user_id = app.user_id()) WITH CHECK (org_id = app.org_id() AND user_id = app.user_id());
--> statement-breakpoint

GRANT SELECT ON notification_deliveries TO rental_app;
--> statement-breakpoint
CREATE POLICY admin_read ON notification_deliveries FOR SELECT TO rental_app USING (org_id = app.org_id() AND app.org_role() IN ('owner', 'manager'));
--> statement-breakpoint

-- ---------- ตัวส่ง (งานเบื้องหลัง) ----------
-- เหตุการณ์ที่ยังไม่ส่ง (เฉพาะชนิดแจ้งเตือน) · ล็อกแถวไว้ (SKIP LOCKED) ระหว่างธุรกรรม · นับครั้งที่ลอง
CREATE FUNCTION app.outbox_claim(max_rows int)
RETURNS TABLE (id uuid, org_id uuid, type text, payload jsonb, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE outbox_events o SET attempts = o.attempts + 1
    WHERE o.id IN (SELECT e.id FROM outbox_events e
                    WHERE e.published_at IS NULL AND e.type IN ('owner.alert', 'platform.invoice', 'notify.test')
                    ORDER BY e.created_at LIMIT greatest(1, least(max_rows, 200)) FOR UPDATE SKIP LOCKED)
   RETURNING o.id, o.org_id, o.type, o.payload, o.created_at $$;
--> statement-breakpoint
CREATE FUNCTION app.outbox_mark_published(event uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE outbox_events SET published_at = now() WHERE id = event AND published_at IS NULL $$;
--> statement-breakpoint
-- ผู้รับของเรื่องนี้ในร้าน: เจ้าของที่ใช้งานอยู่ + ผู้จัดการที่เลือกไว้ · เรื่องที่ร้านปิดไว้ = ไม่มีผู้รับ
CREATE FUNCTION app.notify_targets(org uuid, kind_in text)
RETURNS TABLE (user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = org AND m.status = 'active' AND u.disabled_at IS NULL
      AND (m.role = 'owner' OR (m.role = 'manager' AND EXISTS (SELECT 1 FROM notification_recipients r WHERE r.org_id = org AND r.user_id = m.user_id)))
      AND NOT EXISTS (SELECT 1 FROM notification_settings s WHERE s.org_id = org AND kind_in = ANY (s.disabled_kinds)) $$;
--> statement-breakpoint
-- ลงกล่องแจ้งเตือน + สร้างรายการส่งต่อเครื่องที่เปิดไว้ · ทำซ้ำได้ (ไม่เกิดซ้ำ)
CREATE FUNCTION app.notify_insert(event uuid, org uuid, target uuid, kind_in text, title_in text, body_in text, href_in text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE nid uuid;
BEGIN
  INSERT INTO notifications (org_id, user_id, event_id, kind, title, body, href)
  VALUES (org, target, event, kind_in, left(title_in, 120), left(body_in, 400), href_in)
  ON CONFLICT (event_id, user_id) DO NOTHING
  RETURNING id INTO nid;
  IF nid IS NULL THEN
    SELECT id INTO nid FROM notifications WHERE event_id = event AND user_id = target;
  END IF;
  INSERT INTO notification_deliveries (org_id, notification_id, subscription_id)
  SELECT org, nid, s.id FROM push_subscriptions s WHERE s.org_id = org AND s.user_id = target AND s.disabled_at IS NULL
  ON CONFLICT (notification_id, subscription_id) DO NOTHING;
  RETURN nid;
END $$;
--> statement-breakpoint
-- รายการที่ถึงเวลาส่ง · จองไว้ 2 นาที (กันสองเครื่องส่งซ้ำ)
CREATE FUNCTION app.push_due(max_rows int)
RETURNS TABLE (delivery_id uuid, endpoint text, p256dh text, auth text, title text, body text, href text, attempts int)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE notification_deliveries d SET next_attempt_at = now() + interval '2 minutes'
     FROM notifications n, push_subscriptions s
    WHERE d.id IN (SELECT x.id FROM notification_deliveries x
                    WHERE x.status IN ('pending', 'retrying') AND x.next_attempt_at <= now()
                    ORDER BY x.next_attempt_at LIMIT greatest(1, least(max_rows, 200)) FOR UPDATE SKIP LOCKED)
      AND n.id = d.notification_id AND s.id = d.subscription_id AND s.disabled_at IS NULL
   RETURNING d.id, s.endpoint, s.p256dh, s.auth, n.title, n.body, n.href, d.attempts $$;
--> statement-breakpoint
-- ผลการส่ง · ล้ม: ลองใหม่ 1 → 5 → 30 นาที (สูงสุด 3 ครั้ง) · ผู้รับปิดแจ้งเตือน (404/410) = หยุดทันที + ปิดเครื่องนั้น
CREATE FUNCTION app.push_result(delivery uuid, ok boolean, err text, permanent boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE d notification_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO d FROM notification_deliveries WHERE id = delivery FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF ok THEN
    UPDATE notification_deliveries SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = delivery;
    RETURN;
  END IF;
  IF permanent OR d.attempts + 1 >= 3 THEN
    UPDATE notification_deliveries SET status = 'failed', attempts = attempts + 1, last_error = left(err, 200) WHERE id = delivery;
    IF permanent THEN
      UPDATE push_subscriptions SET disabled_at = coalesce(disabled_at, now()), last_error = left(err, 200) WHERE id = d.subscription_id;
    END IF;
  ELSE
    UPDATE notification_deliveries
       SET status = 'retrying', attempts = attempts + 1, last_error = left(err, 200),
           next_attempt_at = now() + CASE d.attempts WHEN 0 THEN interval '1 minute' WHEN 1 THEN interval '5 minutes' ELSE interval '30 minutes' END
     WHERE id = delivery;
  END IF;
END $$;
--> statement-breakpoint
-- เลย 9:00 (เวลาร้าน) ยังไม่นับรถเช้า → เหตุการณ์แจ้งเจ้าของ วันละครั้ง (ร้านที่มีรถ)
CREATE FUNCTION app.fleet_morning_overdue_emit() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE r record; n int := 0; prev text;
BEGIN
  prev := current_setting('app.org_id', true);
  FOR r IN
    SELECT o.id, (now() AT TIME ZONE o.timezone)::date AS d
      FROM orgs o
     WHERE o.status = 'active'
       AND (now() AT TIME ZONE o.timezone)::time >= time '09:00'
       AND EXISTS (SELECT 1 FROM assets a WHERE a.org_id = o.id AND a.status <> 'retired')
       AND NOT EXISTS (SELECT 1 FROM fleet_counts f WHERE f.org_id = o.id AND f.kind = 'morning'
                        AND f.business_date = (now() AT TIME ZONE o.timezone)::date AND f.completed_at IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM outbox_events e WHERE e.org_id = o.id AND e.type = 'owner.alert'
                        AND e.payload->>'type' = 'morning_count_overdue' AND e.payload->>'date' = ((now() AT TIME ZONE o.timezone)::date)::text)
  LOOP
    PERFORM set_config('app.org_id', r.id::text, true);
    INSERT INTO outbox_events (org_id, type, payload) VALUES (r.id, 'owner.alert', jsonb_build_object('type', 'morning_count_overdue', 'date', r.d::text));
    n := n + 1;
  END LOOP;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN n;
END $$;
--> statement-breakpoint
-- Q7: เตือนบิลค่าบริการ วันครบกำหนด และเลยกำหนด 7 วัน (ครั้งเดียวต่อขั้น)
CREATE FUNCTION app.invoice_due_emit() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT i.id, i.org_id, i.number, i.timezone,
           i.total - (SELECT coalesce(sum(m.amount), 0) FROM platform.payment_matches m WHERE m.invoice_id = i.id AND m.reversed_at IS NULL) AS remaining,
           CASE WHEN now() >= i.due_at + interval '7 days' THEN 'overdue7' ELSE 'due' END AS stage
      FROM platform.invoices i
     WHERE i.status = 'issued' AND now() >= i.due_at
  LOOP
    IF r.remaining > 0 AND NOT EXISTS (SELECT 1 FROM outbox_events e WHERE e.org_id = r.org_id AND e.type = 'platform.invoice'
                                        AND e.payload->>'invoiceId' = r.id::text AND e.payload->>'stage' = r.stage) THEN
      INSERT INTO outbox_events (org_id, type, payload)
      VALUES (r.org_id, 'platform.invoice', jsonb_build_object('stage', r.stage, 'invoiceId', r.id, 'number', r.number, 'remaining', r.remaining));
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.outbox_claim(int), app.outbox_mark_published(uuid), app.notify_targets(uuid, text), app.notify_insert(uuid, uuid, uuid, text, text, text, text),
  app.push_due(int), app.push_result(uuid, boolean, text, boolean), app.fleet_morning_overdue_emit(), app.invoice_due_emit() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.outbox_claim(int), app.outbox_mark_published(uuid), app.notify_targets(uuid, text), app.notify_insert(uuid, uuid, uuid, text, text, text, text),
  app.push_due(int), app.push_result(uuid, boolean, text, boolean), app.fleet_morning_overdue_emit(), app.invoice_due_emit() TO rental_app;
--> statement-breakpoint

-- ---------- ทีมแพลตฟอร์ม ----------
-- แจ้งร้านเรื่องบิล (ออกบิล / ส่งเตือนการชำระ) · เขียนเป็นเหตุการณ์ของร้านนั้น
CREATE FUNCTION platform.notify_shop(org uuid, payload_in jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ DECLARE eid uuid; prev text;
BEGIN
  prev := current_setting('app.org_id', true);
  PERFORM set_config('app.org_id', org::text, true);
  INSERT INTO outbox_events (org_id, type, payload) VALUES (org, 'platform.invoice', payload_in) RETURNING id INTO eid;
  PERFORM set_config('app.org_id', coalesce(prev, ''), true);
  RETURN eid;
END $$;
--> statement-breakpoint
-- PLT-11 สถานะการส่ง (ไม่มีเนื้อความ)
CREATE FUNCTION platform.notify_deliveries(status_in text, max_rows int)
RETURNS TABLE (id uuid, created_at timestamptz, org_id uuid, shop text, kind text, recipient text, recipient_role text, channel text, attempts int, status text, last_error text, sent_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT d.id, d.created_at, d.org_id, o.name, n.kind, u.display_name, m.role, d.channel, d.attempts, d.status, d.last_error, d.sent_at
     FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id JOIN orgs o ON o.id = d.org_id
     JOIN users u ON u.id = n.user_id LEFT JOIN memberships m ON m.org_id = d.org_id AND m.user_id = n.user_id
    WHERE status_in IS NULL OR d.status = status_in
    ORDER BY d.created_at DESC LIMIT greatest(1, least(max_rows, 500)) $$;
--> statement-breakpoint
CREATE FUNCTION platform.notify_retry(delivery uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE notification_deliveries SET status = 'retrying', next_attempt_at = now(), retried_manually = true
    WHERE id = delivery AND status = 'failed' RETURNING true $$;
--> statement-breakpoint
CREATE FUNCTION platform.notify_health()
RETURNS TABLE (pending int, oldest timestamptz, sent_24h int, retrying int, failed int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT (SELECT count(*)::int FROM outbox_events WHERE published_at IS NULL AND type IN ('owner.alert', 'platform.invoice', 'notify.test')),
          (SELECT min(created_at) FROM outbox_events WHERE published_at IS NULL AND type IN ('owner.alert', 'platform.invoice', 'notify.test')),
          (SELECT count(*)::int FROM notification_deliveries WHERE status = 'sent' AND sent_at > now() - interval '24 hours'),
          (SELECT count(*)::int FROM notification_deliveries WHERE status = 'retrying'),
          (SELECT count(*)::int FROM notification_deliveries WHERE status = 'failed' AND created_at > now() - interval '30 days') $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.notify_shop(uuid, jsonb), platform.notify_deliveries(text, int), platform.notify_retry(uuid), platform.notify_health() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.notify_shop(uuid, jsonb), platform.notify_deliveries(text, int), platform.notify_retry(uuid), platform.notify_health() TO rental_platform;
