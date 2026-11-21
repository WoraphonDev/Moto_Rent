// ไฟล์เอกสาร: อัปโหลด/อ่าน/ข้ามร้าน/ชนิดไฟล์/CSRF (ระบบ audit ในเครื่องเท่านั้น)
//   AUDIT_BASE=http://127.0.0.1:3391 node scripts/audit/media.mjs
import { assertSlugInAuditDb, guardAuditStack, guardBase, guardWiring, makeChecker, makeClient, run } from './lib.mjs';

const BASE = guardBase(process.env.AUDIT_BASE ?? 'http://127.0.0.1:3391');
guardAuditStack();
const req = makeClient(BASE);
const ck = makeChecker();
const { check } = ck;
const s = Date.now().toString(36);
// PNG 1x1 ที่ถูกต้อง
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

function form(customerId, bytes, type = 'image/png') {
  const fd = new FormData();
  fd.set('kind', 'document');
  fd.set('slot', 'passport');
  fd.set('customerId', customerId);
  fd.set('file', new Blob([bytes], { type }), 'f.png');
  return fd;
}

async function main() {
  await guardWiring(BASE);
  for (const w of ['a', 'b']) {
    const r = await req(w, 'POST', '/api/v1/auth/signup', { shopName: `M ${w}${s}`, slug: `m${w}-${s}`, username: `m${w}.${s}`, displayName: 'O', password: 'Owner-island-2026' });
    check(`signup.${w}.status`, r.status, 201);
    assertSlugInAuditDb(`m${w}-${s}`);
  }
  const c = await req('a', 'POST', '/api/v1/customers', { fullName: 'Doc Person', nationality: 'DK' });
  check('customer.create.status', c.status, 201);

  const up = await req('a', 'POST', '/api/v1/media', null, { raw: form(c.data.id, PNG) });
  check('upload.document', [up.status, up.data?.kind, up.data?.slot], [201, 'document', 'passport']);

  const g = await req('a', 'GET', `/api/v1/media/${up.data.id}/content`);
  check('read.own.status', g.status, 200);
  check('read.own.bytes-identical', g.buf.equals(PNG), true);
  check('read.own.content-type', g.headers.get('content-type'), 'image/png');
  check('read.own.header.nosniff', g.headers.get('x-content-type-options'), 'nosniff');
  check('read.own.header.cache-control', g.headers.get('cache-control'), 'private, no-store');

  let r = await req('b', 'GET', `/api/v1/media/${up.data.id}/content`);
  check('read.other-shop', [r.status, r.data?.error], [404, 'not_found']);
  r = await req('b', 'GET', `/api/v1/customers/${c.data.id}`);
  check('customer.other-shop', [r.status, r.data?.error], [404, 'not_found']);
  r = await req('anon', 'GET', `/api/v1/media/${up.data.id}/content`);
  check('read.unauthenticated.status', r.status, 401);

  r = await req('a', 'POST', '/api/v1/media', null, { raw: form(c.data.id, Buffer.from('<svg onload=alert(1)>')) });
  check('upload.svg-disguised-as-png', [r.status, r.data?.error], [415, 'image_only']);
  r = await req('a', 'POST', '/api/v1/media', null, { raw: form(c.data.id, PNG), noCsrf: true });
  check('upload.multipart-without-csrf-header', [r.status, r.data?.error], [403, 'csrf_header_required']);
  // ลูกค้าของร้านอื่น: อัปโหลดผูกไม่ได้
  r = await req('b', 'POST', '/api/v1/media', null, { raw: form(c.data.id, PNG) });
  check('upload.other-shop-customer.rejected', [r.status, r.data?.error], [404, 'not_found']);
}

run(main, ck);
