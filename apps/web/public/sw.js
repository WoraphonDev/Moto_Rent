/*
 * service worker ของแอปหลังร้าน (PWA)
 * - ไฟล์ของแอป (/_next/static, ฟอนต์, ไอคอน): เก็บไว้ในเครื่อง ใช้ของในเครื่องก่อน (ชื่อไฟล์มี hash เปลี่ยนเมื่อมีเวอร์ชันใหม่)
 * - หน้าเว็บ: ขอจากเน็ตก่อน · เน็ตหลุดใช้หน้าที่เคยเปิด จึงเปิดแอปได้แม้ออฟไลน์
 * - /b/*, /book/*/done: ไม่เก็บ (มีข้อมูลลูกค้า)
 * - /ops/*: ไม่เก็บ (หน้าทีมแพลตฟอร์ม · ลิงก์เชิญมี token ใน URL · ใช้ออนไลน์เท่านั้น)
 * - /api/*: ไม่เก็บเด็ดขาด (ข้อมูลลูกค้า/เงินต้องสดและไม่ค้างในเครื่อง) · งานที่ต้องส่งตอนออฟไลน์อยู่ใน lib/offline.ts
 */
// เปลี่ยนเวอร์ชัน = ล้างหน้าที่เคยเก็บไว้ทั้งหมด (v2: เลิกเก็บหน้าบิล/หน้าจองเสร็จที่มีข้อมูลลูกค้า)
const VERSION = 'rental-v5'; // v5: ล้างหน้าที่มี token ในลิงก์ที่เคยถูกเก็บไว้ (เชิญ/กู้บัญชี/ยืนยันอีเมล) · v4: โลโก้ใหม่
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isStatic(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg' || /\.(woff2?|ttf|otf)$/.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  // หน้าบิลของลูกค้า (/b/…) หน้าเซ็นสัญญา (/sign/…) และหน้าจองเสร็จ (/book/…/done) มีข้อมูลส่วนตัว · ไม่เก็บในเครื่อง
  if (url.pathname === '/ops' || url.pathname.startsWith('/ops/')) return;
  if (url.pathname.startsWith('/b/') || url.pathname.startsWith('/sign/') || /^\/book\/[^/]+\/done\/?$/.test(url.pathname)) return;
  // ลิงก์ที่มี token (เชิญ · กู้บัญชี · เปลี่ยน/ยืนยันอีเมล · QR) · เก็บไว้ในเครื่องร้านที่ใช้ร่วมกัน = token ค้างใน Cache Storage
  if (/^\/(invite|recover|email-change|email-cancel|verify-email|q)\//.test(url.pathname)) return;

  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // clone ก่อนคืน response (body อ่านได้ครั้งเดียว)
          if (res.ok) {
            const copy = res.clone();
            caches.open(PAGE_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match('/')) || Response.error()),
    );
  }
});

// B7 · แจ้งเตือนบนเครื่อง (Web Push) · ข้อความไม่มีข้อมูลลับ · กดแล้วเปิดหน้าในแอป (ต้องเข้าระบบตามปกติ)
self.addEventListener('push', (event) => {
  let data = { title: 'การแจ้งเตือน', body: '', href: '/' };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    /* ข้อมูลอ่านไม่ได้ = ใช้ค่าเริ่มต้น */
  }
  const href = typeof data.href === 'string' && /^\/[A-Za-z0-9/_?=&.-]*$/.test(data.href) ? data.href : '/';
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/icon-192.png', data: { href }, tag: href }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
          c.navigate(href);
          return c.focus();
        }
      }
      return self.clients.openWindow(href);
    }),
  );
});
