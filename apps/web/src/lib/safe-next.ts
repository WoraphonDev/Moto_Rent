/**
 * ปลายทางหลังเข้าระบบต้องเป็นหน้าในเว็บเดียวกันเท่านั้น (กัน open redirect เช่น /\evil.com, /%09/evil.com)
 * แปลงเป็น URL เต็มแล้วเทียบ origin จริง แทนการดูแค่ตัวอักษรนำหน้า
 */
export function safeNext(next: string | null, origin = window.location.origin): string {
  if (!next) return '/';
  try {
    const u = new URL(next, origin);
    if (u.origin !== origin) return '/';
    // /.//evil.com ผ่านการเทียบ origin แต่ pathname ที่ได้เป็น //evil.com (router ถือเป็นอีกเว็บ)
    if (!u.pathname.startsWith('/') || u.pathname.startsWith('//') || u.pathname.startsWith('/\\')) return '/';
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return '/';
  }
}
