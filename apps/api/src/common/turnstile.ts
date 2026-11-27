import type { Config } from '../config.js';

/** action ที่หน้าจองตั้งให้ widget · token จากหน้าอื่น (เช่น ถ้าวันหลังใส่ในหน้าสมัคร) ใช้แทนกันไม่ได้ */
export const TURNSTILE_BOOKING_ACTION = 'booking';
const TIMEOUT_MS = 5_000;

export type TurnstileResult = 'ok' | 'failed' | 'unavailable';

/** เปิดใช้เมื่อตั้งครบทั้ง site key และ secret key */
export function turnstileEnabled(config: Pick<Config, 'TURNSTILE_SITE_KEY' | 'TURNSTILE_SECRET_KEY'>): boolean {
  return !!(config.TURNSTILE_SITE_KEY && config.TURNSTILE_SECRET_KEY);
}

/**
 * ตรวจ token ของ Cloudflare Turnstile กับ Cloudflare (siteverify)
 * - ok: ผ่าน และเป็น token ของหน้าจอง (action ตรง)
 * - failed: token ผิด/หมดอายุ/ใช้ซ้ำ/คนละ action → ให้ลูกค้ากดยืนยันใหม่
 * - unavailable: ติดต่อ Cloudflare ไม่ได้ → ไม่รับการจอง (ปิดไว้ก่อนดีกว่าเปิดให้บอท) หน้าจองบอกให้ทัก WhatsApp ร้านแทน
 * ไม่ log token/secret
 */
export async function verifyTurnstile(config: Config, token: string, remoteIp: string | undefined, expectedAction = TURNSTILE_BOOKING_ACTION): Promise<TurnstileResult> {
  if (!config.TURNSTILE_SECRET_KEY) return 'unavailable';
  if (!token || token.length > 2048) return 'failed';
  const body = new URLSearchParams({ secret: config.TURNSTILE_SECRET_KEY, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  let res: Response;
  try {
    res = await fetch(config.TURNSTILE_VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  } catch {
    return 'unavailable';
  }
  if (!res.ok) return 'unavailable';
  const j = (await res.json().catch(() => null)) as { success?: unknown; action?: unknown; 'error-codes'?: unknown } | null;
  if (!j || typeof j.success !== 'boolean') return 'unavailable';
  if (!j.success) {
    const codes = Array.isArray(j['error-codes']) ? j['error-codes'] : [];
    // ปัญหาฝั่งเรา (secret ผิด) ไม่ใช่ความผิดของลูกค้า แต่ก็ไม่รับการจองเหมือนกัน
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret') || codes.includes('internal-error')) return 'unavailable';
    return 'failed';
  }
  if (typeof j.action === 'string' && j.action !== expectedAction) return 'failed';
  return 'ok';
}
