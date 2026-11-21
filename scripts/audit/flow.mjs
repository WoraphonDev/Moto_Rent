// flow ธุรกิจหลักผ่าน Next proxy (ระบบ audit ในเครื่องเท่านั้น)
//   AUDIT_BASE=http://127.0.0.1:3391 node scripts/audit/flow.mjs
import { assertSlugInAuditDb, guardAuditStack, guardBase, guardWiring, makeChecker, makeClient, run } from './lib.mjs';

const BASE = guardBase(process.env.AUDIT_BASE ?? 'http://127.0.0.1:3391');
guardAuditStack();
const req = makeClient(BASE);
const ck = makeChecker();
const { check } = ck;
const hrs = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const s = Date.now().toString(36);
const slug = `audit-${s}`;

async function bookingId(code) {
  const l = await req('owner', 'GET', '/api/v1/bookings');
  const b = l.data.find((x) => x.code === code);
  if (!b) throw new Error(`booking ${code} not listed`);
  return b.id;
}
async function itemOf(id) {
  return (await req('owner', 'GET', `/api/v1/bookings/${id}`)).data.items[0].id;
}
let phoneN = 0;
const payload = (typeId, pickupH, over = {}) => ({
  fullName: `Guest ${++phoneN}`,
  whatsapp: `+668${String(10_000_000 + phoneN * 7919).slice(0, 8)}`,
  hasLicense: true,
  pickupAt: hrs(pickupH),
  days: 2,
  items: [{ typeId, quantity: 1 }],
  startedAt: Date.now() - 10_000,
  website: '',
  ...over,
});

async function main() {
  await guardWiring(BASE);
  let r = await req('owner', 'POST', '/api/v1/auth/signup', { shopName: `Audit ${s}`, slug, username: `aud.${s}`, displayName: 'Owner', password: 'Owner-island-2026' });
  check('signup.status', r.status, 201);
  assertSlugInAuditDb(slug);

  // อาการ 404 ของหน้าจอง
  check('book-page.disabled.status', (await req('anon', 'GET', `/book/${slug}`)).status, 200);
  r = await req('anon', 'GET', `/api/v1/public/shops/${slug}`);
  check('public-shop.disabled', [r.status, r.data?.error], [404, 'shop_not_found']);
  check('settings.publicBookingEnabled.default', (await req('owner', 'GET', '/api/v1/settings')).data?.settings?.publicBookingEnabled, false);
  check('settings.enable.status', (await req('owner', 'PATCH', '/api/v1/settings', { publicBookingEnabled: true })).status, 200);
  check('public-shop.enabled.status', (await req('anon', 'GET', `/api/v1/public/shops/${slug}`)).status, 200);

  // fixture 1: ประเภทที่มี 1 คัน → ยืนยันแล้วรถเต็ม → คำขอทับเวลาถูกปฏิเสธที่หน้าจอง
  const one = await req('owner', 'POST', '/api/v1/asset-types', { name: 'Solo', tracking: 'unit', codePrefix: 'S-', pricePerDay: 50_000 });
  check('fixture1.type.status', one.status, 201);
  const s1 = await req('owner', 'POST', '/api/v1/assets', { assetTypeId: one.data.id });
  check('fixture1.asset.status', s1.status, 201);
  const f1 = await req('anon', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload(one.data.id, 48));
  check('fixture1.request.status', f1.status, 201);
  check('book-manage-page.status', (await req('anon', 'GET', `/b/${f1.data.manageToken}`)).status, 200);
  r = await req('anon', 'GET', `/api/v1/public/bookings/${f1.data.manageToken}`);
  check('fixture1.manage', [r.status, r.data?.status], [200, 'requested']);
  const f1id = await bookingId(f1.data.code);
  r = await req('owner', 'POST', `/api/v1/bookings/${f1id}/confirm`, { assignments: [{ itemId: await itemOf(f1id), assetId: s1.data.id }] });
  check('fixture1.confirm', [r.status, r.data?.status], [200, 'confirmed']);
  r = await req('anon2', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload(one.data.id, 49));
  check('fixture1.overlap-request-when-full', [r.status, r.data?.error], [409, 'not_available']);

  // fixture 2: ประเภทที่มี 2 คัน → ส่งคำขอทับเวลาได้ แต่ยืนยันซ้ำคันเดิมไม่ได้ → ลูกค้ายกเลิกเอง
  const two = await req('owner', 'POST', '/api/v1/asset-types', { name: 'Duo', tracking: 'unit', codePrefix: 'D-', pricePerDay: 60_000 });
  const d1 = await req('owner', 'POST', '/api/v1/assets', { assetTypeId: two.data.id });
  const d2 = await req('owner', 'POST', '/api/v1/assets', { assetTypeId: two.data.id });
  check('fixture2.setup', [two.status, d1.status, d2.status], [201, 201, 201]);
  const b1 = await req('anon3', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload(two.data.id, 72));
  const b2 = await req('anon4', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload(two.data.id, 73));
  check('fixture2.requests', [b1.status, b2.status], [201, 201]);
  const b1id = await bookingId(b1.data.code);
  const b2id = await bookingId(b2.data.code);
  r = await req('owner', 'POST', `/api/v1/bookings/${b1id}/confirm`, { assignments: [{ itemId: await itemOf(b1id), assetId: d1.data.id }] });
  check('fixture2.confirm-first', r.status, 200);
  r = await req('owner', 'POST', `/api/v1/bookings/${b2id}/confirm`, { assignments: [{ itemId: await itemOf(b2id), assetId: d1.data.id }] });
  check('fixture2.confirm-same-asset-overlap', [r.status, r.data?.error], [409, 'asset_reserved']);
  r = await req('anon4', 'POST', `/api/v1/public/bookings/${b2.data.manageToken}/cancel`);
  check('fixture2.customer-cancel', [r.status, r.data?.status], [200, 'cancelled']);
  r = await req('anon4', 'GET', `/api/v1/public/bookings/${b2.data.manageToken}`);
  check('fixture2.after-cancel-view', r.data?.status, 'cancelled');

  // ปล่อยเช่า → รับคืน → รับเงิน → ปิดยอด
  const c = await req('owner', 'POST', '/api/v1/customers', { fullName: 'Walk In', nationality: 'DK', phone: '+4512345678' });
  check('customer.create.status', c.status, 201);
  const rid = crypto.randomUUID();
  r = await req('owner', 'POST', '/api/v1/rentals', { id: rid, customerId: c.data.id, days: 1, items: [{ assetId: d2.data.id }] });
  check('rental.checkout', [r.status, r.data?.id, r.data?.total], [201, rid, 60_000]);
  check('rental.return-preview.status', (await req('owner', 'GET', `/api/v1/rentals/${rid}/return-preview`)).status, 200);
  r = await req('owner', 'POST', `/api/v1/rentals/${rid}/return`, {});
  check('rental.return.status', r.status, 200);
  const bills = await req('owner', 'GET', '/api/v1/bills');
  const list = Array.isArray(bills.data) ? bills.data : bills.data?.items ?? [];
  // บิลรวมต่อลูกค้า (ไม่ใช่ต่อสัญญา)
  const bill = list.find((x) => x.customerId === c.data.id);
  check('bill.open-for-customer', [!!bill, bill?.total], [true, 60_000]);
  if (!bill) throw new Error('no open bill for customer');
  const bd = await req('owner', 'GET', `/api/v1/bills/${bill.id}`);
  check('bill.balance-before', bd.data?.balance, 60_000);
  r = await req('owner', 'POST', `/api/v1/bills/${bill.id}/payments`, { payments: [{ method: 'cash', amount: 60_000 }] });
  check('bill.pay.status', r.status, 200);
  check('bill.balance-after', (await req('owner', 'GET', `/api/v1/bills/${bill.id}`)).data?.balance, 0);
  check('day-close.get.status', (await req('owner', 'GET', '/api/v1/day-close')).status, 200);

  // media: ต้องมี filter · ไม่มี filter = 400 (ตั้งใจ)
  check('media.list-filtered.status', (await req('owner', 'GET', `/api/v1/media?customerId=${c.data.id}`)).status, 200);
  r = await req('owner', 'GET', '/api/v1/media');
  check('media.list-unfiltered.rejected', [r.status, r.data?.error], [400, 'invalid_input']);

  for (const p of ['/api/v1/today', '/api/v1/reports/summary', '/api/v1/audit', '/api/v1/maintenance/due', '/api/v1/members', '/api/v1/devices', '/api/v1/message-templates']) {
    check(`get${p}.status`, (await req('owner', 'GET', p)).status, 200);
  }

  // CSRF / auth
  check('csrf.unauth-staff-api', (await req('anon', 'GET', '/api/v1/bookings')).status, 401);
  r = await req('owner', 'POST', '/api/v1/auth/logout', null, { noCsrf: true });
  check('csrf.bodyless-post-without-header', [r.status, r.data?.error], [403, 'csrf_header_required']);
  r = await req('owner', 'PATCH', '/api/v1/settings', null, { noCsrf: true, headers: { 'content-type': 'text/plain' }, raw: '{"publicBookingEnabled":false}' });
  check('csrf.text-plain-patch', [r.status, r.data?.error], [415, 'json_required']);
  check('csrf.setting-unchanged', (await req('owner', 'GET', '/api/v1/settings')).data?.settings?.publicBookingEnabled, true);

  // หน้าเว็บ: ผลรายหน้า (ตรวจแค่ได้ shell ของหน้า ไม่ใช่การคลิกในเบราว์เซอร์)
  for (const p of ['/', '/login', '/checkout', '/rentals', '/fleet', '/bills', '/customers', '/bookings', '/bookings/calendar', '/day-close', '/maintenance', '/reports', '/audit', '/settings/shop', '/settings/staff', '/settings/assets', '/settings/messages', '/settings/poster', '/fleet/stickers', '/more']) {
    check(`page${p}.status`, (await req('owner', 'GET', p)).status, 200);
  }
}

run(main, ck);
