-- แก้ข้อบกพร่องเดิม (B7) ที่พบตอนเทสต์ทั้งระบบช่วง 2d:
-- push_due เลือกรายการที่ถึงเวลาก่อน (LIMIT) แล้วจึงกรองเครื่องที่ปิดแจ้งเตือนออก → รายการของเครื่องที่ปิดแล้วค้าง pending ตลอดไป
-- และเมื่อสะสมเกินขนาดชุดส่ง (10) แจ้งเตือนใหม่ทุกรายการจะไม่ถูกส่งอีกเลย
-- แก้: รายการของเครื่องที่ปิดแล้ว = จบเป็น failed ("device_disabled") และเลือกเฉพาะรายการของเครื่องที่ยังเปิดอยู่
CREATE OR REPLACE FUNCTION app.push_due(max_rows int)
RETURNS TABLE (delivery_id uuid, endpoint text, p256dh text, auth text, title text, body text, href text, attempts int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ BEGIN
  UPDATE notification_deliveries d SET status = 'failed', last_error = coalesce(d.last_error, 'device_disabled')
    FROM push_subscriptions s
   WHERE s.id = d.subscription_id AND s.disabled_at IS NOT NULL AND d.status IN ('pending', 'retrying');
  RETURN QUERY
  UPDATE notification_deliveries d SET next_attempt_at = now() + interval '2 minutes'
     FROM notifications n, push_subscriptions s
    WHERE d.id IN (SELECT x.id FROM notification_deliveries x JOIN push_subscriptions xs ON xs.id = x.subscription_id AND xs.disabled_at IS NULL
                    WHERE x.status IN ('pending', 'retrying') AND x.next_attempt_at <= now()
                    ORDER BY x.next_attempt_at LIMIT greatest(1, least(max_rows, 200)) FOR UPDATE OF x SKIP LOCKED)
      AND n.id = d.notification_id AND s.id = d.subscription_id AND s.disabled_at IS NULL
   RETURNING d.id, s.endpoint, s.p256dh, s.auth, n.title, n.body, n.href, d.attempts;
END $$;
