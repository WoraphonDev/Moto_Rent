-- ช่วง 2c · หน้าสแกน QR ติดรถ: เพิ่มช่องทาง LINE / Messenger / Instagram ของร้าน (ยังไม่มีข้อมูลลูกค้า สัญญา ทะเบียน)
CREATE OR REPLACE FUNCTION pub.qr_lookup(token_in text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT jsonb_build_object(
     'shopName', o.name, 'shopSlug', o.slug, 'code', a.code,
     'typeId', t.id, 'typePublicName', coalesce(t.public_name, t.name),
     'contactWhatsapp', s.contact_whatsapp, 'contactPhone', s.contact_phone,
     'contactLine', s.contact_line, 'contactMessenger', s.contact_messenger, 'contactInstagram', s.contact_instagram,
     'bookingEnabled', s.public_booking_enabled,
     'hasCover', coalesce(a.cover_media_id, t.cover_media_id) IS NOT NULL,
     'coverMediaId', coalesce(a.cover_media_id, t.cover_media_id))
   FROM assets a
   JOIN asset_types t ON t.id = a.asset_type_id
   JOIN orgs o ON o.id = a.org_id
   JOIN org_settings s ON s.org_id = o.id
   WHERE a.qr_token = token_in AND o.status = 'active' $$;
