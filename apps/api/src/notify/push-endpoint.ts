/**
 * ที่อยู่ Web Push ต้องเป็นของผู้ให้บริการ push จริงเท่านั้น
 * ถ้ารับ URL https อะไรก็ได้ ผู้ใช้ลงทะเบียน https://169.254.169.254/… หรือ host ภายใน
 * แล้วเซิร์ฟเวอร์จะยิง POST ไปทุกครั้งที่มีแจ้งเตือน (SSRF) และรหัสสถานะที่ได้กลับมาแสดงในรายการเครื่อง
 */
const EXACT = new Set(['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const SUFFIX = ['.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];

export function isPushServiceEndpoint(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port !== '') return false;
  const host = u.hostname.toLowerCase();
  return EXACT.has(host) || SUFFIX.some((s) => host.endsWith(s));
}
