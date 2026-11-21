const BASE = 'http://127.0.0.1:3391';
const jar = {};
async function req(who, method, path, body, raw) {
  const headers = { 'x-requested-with': 'fetch' };
  if (body && !raw) headers['content-type'] = 'application/json';
  if (jar[who]) headers.cookie = Object.entries(jar[who]).map(([k, v]) => `${k}=${v}`).join('; ');
  const r = await fetch(BASE + path, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); (jar[who] ??= {})[kv.slice(0, i)] = kv.slice(i + 1); }
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t.length; }
  return { status: r.status, data: d, headers: r.headers };
}
const res = [];
const log = (n, ok, d = '') => { res.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${d}`); };
const s = Date.now().toString(36);
for (const w of ['a', 'b']) await req(w, 'POST', '/api/v1/auth/signup', { shopName: `M ${w}${s}`, slug: `m${w}-${s}`, username: `m${w}.${s}`, displayName: 'O', password: 'Owner-island-2026' });
const c = await req('a', 'POST', '/api/v1/customers', { fullName: 'Doc Person', nationality: 'DK' });
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const fd = new FormData(); fd.set('kind', 'document'); fd.set('slot', 'passport'); fd.set('customerId', c.data.id); fd.set('file', new Blob([png], { type: 'image/png' }), 'p.png');
const up = await req('a', 'POST', '/api/v1/media', null, fd);
log('upload document PNG (local storage)', up.status === 201, `${up.status} ${JSON.stringify(up.data).slice(0, 60)}`);
const g = await req('a', 'GET', `/api/v1/media/${up.data.id}/content`);
log('owner reads own document', g.status === 200, `${g.status} nosniff=${g.headers.get('x-content-type-options')} cache=${g.headers.get('cache-control')}`);
const x = await req('b', 'GET', `/api/v1/media/${up.data.id}/content`);
log('other shop cannot read document', x.status === 404 || x.status === 403, x.status);
const xc = await req('b', 'GET', `/api/v1/customers/${c.data.id}`);
log('other shop cannot read customer', xc.status === 404 || xc.status === 403, xc.status);
const fd2 = new FormData(); fd2.set('kind', 'document'); fd2.set('slot', 'passport'); fd2.set('customerId', c.data.id); fd2.set('file', new Blob(['<svg onload=alert(1)>'], { type: 'image/png' }), 'x.png');
const bad = await req('a', 'POST', '/api/v1/media', null, fd2);
log('non-image disguised as PNG rejected', bad.status === 400 || bad.status === 415, `${bad.status} ${JSON.stringify(bad.data)}`);
const fd3 = new FormData(); fd3.set('kind', 'document'); fd3.set('slot', 'passport'); fd3.set('customerId', c.data.id); fd3.set('file', new Blob([png], { type: 'image/png' }), 'p.png');
const nohdr = await fetch(BASE + '/api/v1/media', { method: 'POST', body: fd3, headers: { cookie: Object.entries(jar.a).map(([k, v]) => `${k}=${v}`).join('; ') } });
log('multipart without x-requested-with => 403', nohdr.status === 403, nohdr.status);
console.log(JSON.stringify({ fail: res.filter((v) => !v).length, total: res.length }));
