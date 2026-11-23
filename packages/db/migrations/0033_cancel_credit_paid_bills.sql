-- Q9 · ยกเลิกสัญญาหลังบิลจ่ายปิดไปแล้ว: ลงยอดคืน (kind = cancel) ในบิลที่เปิดอยู่ของลูกค้าได้
-- เดิม (0017) หักได้ไม่เกินยอดของสัญญาใน "บิลนี้" เท่านั้น → บิลที่จ่ายปิดแล้วคืนเงินไม่ได้เลย
-- ใหม่: หักได้ไม่เกิน ยอดของสัญญาในบิลนี้ + ส่วนที่ลูกค้าจ่ายจริงในบิลที่ปิดแล้ว (ต่อบิล: ไม่เกินยอดของสัญญาในบิลนั้น และไม่เกินเงินสุทธิที่บิลนั้นรับ)
-- ส่วนอื่นของฟังก์ชันเหมือน 0017 ทุกบรรทัด
CREATE OR REPLACE FUNCTION app.bill_lines_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE st text; cap bigint; given bigint; rental_total bigint; paid_part bigint;
BEGIN
  SELECT status INTO st FROM bills WHERE id = NEW.bill_id FOR UPDATE;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'bill_closed' USING ERRCODE = '23514'; END IF;
  IF NEW.kind = 'discount' AND app.org_role() <> 'owner' THEN
    cap := app.discount_cap();
    SELECT coalesce(-sum(l.amount), 0) INTO given FROM bill_lines l
      JOIN memberships m ON m.user_id = l.created_by AND m.org_id = l.org_id
      WHERE l.bill_id = NEW.bill_id AND l.kind = 'discount' AND m.role <> 'owner';
    IF given - NEW.amount > cap THEN RAISE EXCEPTION 'discount_over_limit' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NEW.kind = 'cancel' THEN
    IF NEW.rental_id IS NULL OR NOT EXISTS (SELECT 1 FROM rentals r WHERE r.id = NEW.rental_id AND r.status = 'cancelled') THEN
      RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(sum(l.amount), 0) INTO rental_total FROM bill_lines l WHERE l.bill_id = NEW.bill_id AND l.rental_id = NEW.rental_id;
    SELECT coalesce(sum(greatest(0, least(x.amount, x.net_paid))), 0) INTO paid_part FROM (
      SELECT sum(l.amount) AS amount,
             (SELECT coalesce(sum(p.amount), 0) FROM payments p WHERE p.bill_id = b.id)
             - (SELECT coalesce(sum(f.amount), 0) FROM refunds f WHERE f.bill_id = b.id) AS net_paid
        FROM bill_lines l JOIN bills b ON b.id = l.bill_id
       WHERE l.rental_id = NEW.rental_id AND b.id <> NEW.bill_id AND b.status = 'paid'
       GROUP BY b.id) x;
    IF -NEW.amount > rental_total + paid_part THEN RAISE EXCEPTION 'cancel_line_invalid' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
