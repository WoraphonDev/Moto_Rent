-- B4 · ทีมแพลตฟอร์ม (Q4-A) · ความปลอดภัยของ schema platform
-- 1) role แอปร้าน (rental_app) ไม่มีสิทธิ์ใช้ schema platform เลย → cookie/โค้ดฝั่งร้านแตะข้อมูลทีมงานไม่ได้
-- 2) role ทีมงาน (rental_platform) ไม่มีสิทธิ์ใช้ schema public → อ่านตารางร้านตรง ๆ ไม่ได้
--    อ่านข้อมูลร้านได้เฉพาะฟังก์ชัน platform.shop_* ที่คืนคอลัมน์ระดับร้าน (ไม่มีลูกค้า สัญญา บิลค่าเช่า รูป พาสปอร์ต)
-- 3) ประวัติการกระทำและโน้ตภายในเพิ่มได้อย่างเดียว

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rental_platform') THEN
    CREATE ROLE rental_platform NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA platform FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA platform TO rental_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON platform.operators, platform.operator_sessions, platform.operator_invitations TO rental_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON platform.audit_log, platform.shop_notes TO rental_platform;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE platform.audit_log_id_seq TO rental_platform;
--> statement-breakpoint

CREATE FUNCTION platform.append_only() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
--> statement-breakpoint
CREATE TRIGGER platform_audit_no_change BEFORE UPDATE OR DELETE ON platform.audit_log FOR EACH ROW EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
CREATE TRIGGER platform_audit_no_truncate BEFORE TRUNCATE ON platform.audit_log FOR EACH STATEMENT EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
CREATE TRIGGER shop_notes_no_change BEFORE UPDATE OR DELETE ON platform.shop_notes FOR EACH ROW EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint
CREATE TRIGGER shop_notes_no_truncate BEFORE TRUNCATE ON platform.shop_notes FOR EACH STATEMENT EXECUTE FUNCTION platform.append_only();
--> statement-breakpoint

-- ---------- ข้อมูลระดับร้านสำหรับทีมงาน ----------
-- เดือนนี้ = เดือนตามเขตเวลาของแต่ละร้าน · ปล่อยรถที่นับ = release − reversal (ADR 0002)
-- staff_count นับแบบเดียวกับการ์ดเตรียมร้าน (GET /v1/owner/setup): สมาชิกอื่นที่ใช้งานอยู่ + ลิงก์เชิญที่ยังใช้ได้
CREATE FUNCTION platform.shop_list()
RETURNS TABLE (
  org_id uuid, name text, slug text, status text, timezone text, created_at timestamptz,
  owner_username text, owner_display_name text, owner_phone text, owner_totp boolean,
  types_count int, assets_count int, staff_count int, released_ever boolean,
  releases_month int, amount_month bigint, last_active_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT o.id, o.name, o.slug, o.status, o.timezone, o.created_at,
          ow.username, ow.display_name, ow.phone,
          coalesce((SELECT t.enabled_at IS NOT NULL FROM user_totp t WHERE t.user_id = ow.id), false),
          (SELECT count(*)::int FROM asset_types x WHERE x.org_id = o.id AND x.archived_at IS NULL),
          (SELECT count(*)::int FROM assets x WHERE x.org_id = o.id AND x.status <> 'retired'),
          (SELECT count(*)::int FROM memberships m WHERE m.org_id = o.id AND m.status = 'active' AND m.user_id IS DISTINCT FROM ow.id)
            + (SELECT count(*)::int FROM invitations i WHERE i.org_id = o.id AND i.kind = 'invite'
                 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()),
          EXISTS (SELECT 1 FROM usage_events e WHERE e.org_id = o.id AND e.kind = 'release'),
          (SELECT (count(*) FILTER (WHERE e.kind = 'release') - count(*) FILTER (WHERE e.kind = 'reversal'))::int
             FROM usage_events e
            WHERE e.org_id = o.id AND e.occurred_at >= (date_trunc('month', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone)),
          (SELECT coalesce(sum(e.amount), 0)::bigint FROM usage_events e
            WHERE e.org_id = o.id AND e.occurred_at >= (date_trunc('month', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone)),
          (SELECT max(s.last_seen_at) FROM sessions s WHERE s.org_id = o.id)
     FROM orgs o
     LEFT JOIN LATERAL (
       SELECT u.id, u.username, u.display_name, u.phone
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = o.id AND m.role = 'owner' AND m.status = 'active'
        ORDER BY m.created_at LIMIT 1
     ) ow ON true
    ORDER BY o.created_at $$;
--> statement-breakpoint

CREATE FUNCTION platform.shop_detail(org_in uuid)
RETURNS TABLE (
  org_id uuid, name text, slug text, status text, timezone text, created_at timestamptz,
  owner_username text, owner_display_name text, owner_phone text, owner_email text,
  owner_totp boolean, owner_backup_left int,
  types_count int, assets_count int, members_count int, staff_count int, devices_approved int,
  released_ever boolean, first_release_at timestamptz, releases_month int, last_active_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT o.id, o.name, o.slug, o.status, o.timezone, o.created_at,
          ow.username, ow.display_name, ow.phone, ow.email,
          coalesce((SELECT t.enabled_at IS NOT NULL FROM user_totp t WHERE t.user_id = ow.id), false),
          (SELECT count(*)::int FROM user_backup_codes b WHERE b.user_id = ow.id AND b.used_at IS NULL),
          (SELECT count(*)::int FROM asset_types x WHERE x.org_id = o.id AND x.archived_at IS NULL),
          (SELECT count(*)::int FROM assets x WHERE x.org_id = o.id AND x.status <> 'retired'),
          (SELECT count(*)::int FROM memberships m WHERE m.org_id = o.id AND m.status = 'active'),
          (SELECT count(*)::int FROM memberships m WHERE m.org_id = o.id AND m.status = 'active' AND m.user_id IS DISTINCT FROM ow.id)
            + (SELECT count(*)::int FROM invitations i WHERE i.org_id = o.id AND i.kind = 'invite'
                 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()),
          (SELECT count(*)::int FROM devices d WHERE d.org_id = o.id AND d.status = 'approved'),
          EXISTS (SELECT 1 FROM usage_events e WHERE e.org_id = o.id AND e.kind = 'release'),
          (SELECT min(e.occurred_at) FROM usage_events e WHERE e.org_id = o.id AND e.kind = 'release'),
          (SELECT (count(*) FILTER (WHERE e.kind = 'release') - count(*) FILTER (WHERE e.kind = 'reversal'))::int
             FROM usage_events e
            WHERE e.org_id = o.id AND e.occurred_at >= (date_trunc('month', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone)),
          (SELECT max(s.last_seen_at) FROM sessions s WHERE s.org_id = o.id)
     FROM orgs o
     LEFT JOIN LATERAL (
       SELECT u.id, u.username, u.display_name, u.phone, u.email
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = o.id AND m.role = 'owner' AND m.status = 'active'
        ORDER BY m.created_at LIMIT 1
     ) ow ON true
    WHERE o.id = org_in $$;
--> statement-breakpoint

-- การใช้งานรายเดือนย้อนหลัง (เดือนตามเขตเวลาร้าน · สูงสุด 24 เดือน) · ไม่มีลูกค้า ราคาเช่า หรือรายได้ร้าน
CREATE FUNCTION platform.shop_usage(org_in uuid, months_in int)
RETURNS TABLE (month text, releases int, reversals int, extensions int, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ WITH o AS (SELECT x.id, x.timezone AS tz FROM orgs x WHERE x.id = org_in),
        ms AS (
          SELECT gs::timestamp AS m
            FROM o, generate_series(
              date_trunc('month', now() AT TIME ZONE o.tz) - make_interval(months => greatest(least(months_in, 24), 1) - 1),
              date_trunc('month', now() AT TIME ZONE o.tz),
              interval '1 month') gs
        )
   SELECT to_char(ms.m, 'YYYY-MM'),
          (SELECT count(*)::int FROM usage_events e WHERE e.org_id = o.id AND e.kind = 'release'
              AND e.occurred_at >= (ms.m AT TIME ZONE o.tz) AND e.occurred_at < ((ms.m + interval '1 month') AT TIME ZONE o.tz)),
          (SELECT count(*)::int FROM usage_events e WHERE e.org_id = o.id AND e.kind = 'reversal'
              AND e.occurred_at >= (ms.m AT TIME ZONE o.tz) AND e.occurred_at < ((ms.m + interval '1 month') AT TIME ZONE o.tz)),
          (SELECT count(*)::int FROM rental_extensions x WHERE x.org_id = o.id
              AND x.created_at >= (ms.m AT TIME ZONE o.tz) AND x.created_at < ((ms.m + interval '1 month') AT TIME ZONE o.tz)),
          (SELECT coalesce(sum(e.amount), 0)::bigint FROM usage_events e WHERE e.org_id = o.id
              AND e.occurred_at >= (ms.m AT TIME ZONE o.tz) AND e.occurred_at < ((ms.m + interval '1 month') AT TIME ZONE o.tz))
     FROM o, ms
    ORDER BY ms.m DESC $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.shop_list(), platform.shop_detail(uuid), platform.shop_usage(uuid, int), platform.append_only() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.shop_list(), platform.shop_detail(uuid), platform.shop_usage(uuid, int) TO rental_platform;
