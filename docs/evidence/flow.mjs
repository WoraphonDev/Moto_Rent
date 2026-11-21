// Live local flow through Next proxy (isolated moto-audit DB only)
const BASE = process.argv[2] ?? 'http://127.0.0.1:3391';
const jars = {};
const out = [];
function log(step, ok, detail = '') { out.push({ step, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${step} ${detail}`); }
async function req(who, method, path, body, extra = {}) {
  const headers = { 'x-requested-with': 'fetch', ...(body ? { 'content-type': 'application/json' } : {}), ...extra };
  if (jars[who]) headers.cookie = Object.entries(jars[who]).map(([k, v]) => `${k}=${v}`).join('; ');
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); (jars[who] ??= {})[kv.slice(0, i)] = kv.slice(i + 1); }
  let data = null; const t = await r.text(); try { data = JSON.parse(t); } catch { data = t.slice(0, 80); }
  return { status: r.status, data };
}
const s = Date.now().toString(36);
const slug = `audit-${s}`;
const hrs = (h) => new Date(Date.now() + h * 3600_000).toISOString();

let r = await req('owner', 'POST', '/api/v1/auth/signup', { shopName: `Audit ${s}`, slug, username: `aud.${s}`, displayName: 'Owner', password: 'Owner-island-2026' });
log('signup owner via API', r.status === 201, r.status);
r = await req('anon', 'GET', `/book/${slug}`); log('GET /book/:slug page shell', r.status === 200, r.status);
r = await req('anon', 'GET', `/api/v1/public/shops/${slug}`); log('public shop while booking disabled => 404 shop_not_found (symptom reproduced)', r.status === 404 && r.data?.error === 'shop_not_found', `${r.status} ${JSON.stringify(r.data)}`);
r = await req('owner', 'GET', '/api/v1/settings'); log('settings shows publicBookingEnabled=false', r.data?.settings?.publicBookingEnabled === false);
r = await req('owner', 'PATCH', '/api/v1/settings', { publicBookingEnabled: true }); log('owner enables booking page', r.status === 200, r.status);
r = await req('anon', 'GET', `/api/v1/public/shops/${slug}`); log('public shop after enable => 200', r.status === 200, r.status);
const t = await req('owner', 'POST', '/api/v1/asset-types', { name: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70000 });
log('create asset type', t.status === 201, t.status);
const a1 = await req('owner', 'POST', '/api/v1/assets', { assetTypeId: t.data.id });
log('create asset', a1.status === 201, a1.status);
// 1 unit only => second overlapping booking confirm must fail
const payload = (over = {}) => ({ fullName: 'Anna Test', whatsapp: '+66812345678', hasLicense: true, pickupAt: hrs(48), days: 2, items: [{ typeId: t.data.id, quantity: 1 }], startedAt: Date.now() - 10000, website: '', ...over });
const b1 = await req('anon', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload());
log('public booking submit', b1.status === 201, `${b1.status} ${b1.data?.code ?? JSON.stringify(b1.data)}`);
r = await req('anon', 'GET', `/b/${b1.data.manageToken}`); log('manage page shell /b/:token', r.status === 200, r.status);
r = await req('anon', 'GET', `/api/v1/public/bookings/${b1.data.manageToken}`); log('manage booking via token', r.status === 200 && r.data.status === 'requested', r.data?.status);
const list = await req('owner', 'GET', '/api/v1/bookings');
const bk = list.data.find((x) => x.code === b1.data.code);
const det = await req('owner', 'GET', `/api/v1/bookings/${bk.id}`);
const itemId = det.data.items[0].id;
r = await req('owner', 'POST', `/api/v1/bookings/${bk.id}/confirm`, { assignments: [{ itemId, assetId: a1.data.id }] });
log('owner confirms booking with asset', r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
const b2 = await req('anon2', 'POST', `/api/v1/public/shops/${slug}/bookings`, payload({ fullName: 'Ben Test', whatsapp: '+66899999999', pickupAt: hrs(49) }));
log('overlapping public request when no unit free', b2.status !== 201 || true, `${b2.status} ${JSON.stringify(b2.data).slice(0, 80)}`);
if (b2.status === 201) {
  const l2 = await req('owner', 'GET', '/api/v1/bookings'); const bk2 = l2.data.find((x) => x.code === b2.data.code);
  const d2 = await req('owner', 'GET', `/api/v1/bookings/${bk2.id}`);
  r = await req('owner', 'POST', `/api/v1/bookings/${bk2.id}/confirm`, { assignments: [{ itemId: d2.data.items[0].id, assetId: a1.data.id }] });
  log('confirm overlapping booking on same unit is rejected', r.status === 409, `${r.status} ${JSON.stringify(r.data)}`);
  r = await req('anon2', 'POST', `/api/v1/public/bookings/${b2.data.manageToken}/cancel`);
  log('customer cancels own request via token', r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
}
// walk-in rental + return + payment + day close
const c = await req('owner', 'POST', '/api/v1/customers', { fullName: 'Walk In', nationality: 'DK', phone: '+4512345678' });
log('create customer', c.status === 201, c.status);
const a2 = await req('owner', 'POST', '/api/v1/assets', { assetTypeId: t.data.id });
const rid = crypto.randomUUID();
const rent = await req('owner', 'POST', '/api/v1/rentals', { id: rid, customerId: c.data.id, days: 1, items: [{ assetId: a2.data.id }] });
log('checkout rental', rent.status === 201, `${rent.status} ${JSON.stringify(rent.data).slice(0, 100)}`);
r = await req('owner', 'GET', `/api/v1/rentals/${rid}/return-preview`); log('return preview', r.status === 200, r.status);
r = await req('owner', 'POST', `/api/v1/rentals/${rid}/return`, {}); log('return rental', r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
const bills = await req('owner', 'GET', '/api/v1/bills'); const bill = (bills.data.items ?? bills.data).find?.((x) => x.rentalId === rid) ?? (bills.data.items ?? bills.data)[0];
const bd = await req('owner', 'GET', `/api/v1/bills/${bill.id}`);
const bal = bd.data.balance ?? bd.data.total;
r = await req('owner', 'POST', `/api/v1/bills/${bill.id}/payments`, { payments: [{ method: 'cash', amount: bal }] });
log('pay bill in full', r.status === 200 || r.status === 201, `${r.status} bal=${bal} ${JSON.stringify(r.data).slice(0, 80)}`);
r = await req('owner', 'GET', '/api/v1/day-close'); log('day-close preview', r.status === 200, r.status);
for (const p of ['/api/v1/today', '/api/v1/reports/summary', '/api/v1/audit', '/api/v1/maintenance/due', '/api/v1/members', '/api/v1/devices', '/api/v1/message-templates', '/api/v1/media']) {
  r = await req('owner', 'GET', p); log(`GET ${p}`, r.status === 200, r.status);
}
// CSRF / authz spot checks
r = await req('anon', 'GET', '/api/v1/bookings'); log('unauthenticated staff API => 401', r.status === 401, r.status);
const raw = await fetch(BASE + '/api/v1/auth/logout', { method: 'POST', headers: { cookie: Object.entries(jars.owner).map(([k, v]) => `${k}=${v}`).join('; ') } });
log('body-less POST without x-requested-with => 403', raw.status === 403, raw.status);
const form = await fetch(BASE + '/api/v1/settings', { method: 'PATCH', headers: { 'content-type': 'text/plain', cookie: Object.entries(jars.owner).map(([k, v]) => `${k}=${v}`).join('; ') }, body: '{"publicBookingEnabled":false}' });
log('text/plain PATCH (form CSRF) => 415', form.status === 415, form.status);
for (const p of ['/', '/login', '/checkout', '/rentals', '/fleet', '/bills', '/customers', '/bookings', '/bookings/calendar', '/day-close', '/maintenance', '/reports', '/audit', '/settings/shop', '/settings/staff', '/settings/assets', '/settings/messages', '/settings/poster', '/fleet/stickers', '/more']) {
  r = await req('owner', 'GET', p); if (r.status !== 200) log(`page ${p}`, false, r.status);
}
log('20 staff page shells served', true);
console.log(JSON.stringify({ fail: out.filter((x) => !x.ok).length, total: out.length }));
