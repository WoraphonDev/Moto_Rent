import { ApiError } from './api';
import { LEGAL_VERSION } from './legal';
import { messageFor } from './messages';

/** ข้อมูลฟอร์มสมัครร้าน · ตรงกับ POST /v1/auth/signup */
export interface SignupForm {
  shopName: string;
  slug: string;
  displayName: string;
  username: string;
  /** B8 · Q1-B อีเมลเจ้าของ (บังคับ) · ใช้กู้บัญชีเอง */
  email: string;
  phone: string;
  password: string;
}

export type SignupField = keyof SignupForm;
export type SignupErrors = Partial<Record<SignupField, string>>;

// รูปแบบเดียวกับ signupBody ใน apps/api/src/auth/auth.controller.ts (API ตรวจซ้ำเสมอ)
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const USERNAME_RE = /^(?=.*[a-zA-Z])[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/;
const PHONE_RE = /^\+?[0-9]{8,15}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const MSG = {
  shopName: 'ใส่ชื่อร้าน 2–80 ตัวอักษร',
  slug: 'ใช้ a-z ตัวเลข และ - ยาว 2–41 ตัว ขึ้นต้นด้วยตัวอักษรหรือตัวเลข',
  slugTaken: 'ชื่อย่อนี้มีร้านอื่นใช้แล้ว ลองเติมชื่อหาดหรือย่าน เช่น sairee-bike-north',
  displayName: 'ใส่ชื่อที่แสดง',
  username: 'ใช้ a-z ตัวเลข . _ - ยาว 3–32 ตัว และต้องมีตัวอักษรอย่างน้อย 1 ตัว',
  usernameTaken: 'ชื่อผู้ใช้นี้มีคนใช้แล้ว ถ้าเป็นของคุณ ให้เข้าระบบแทน',
  phone: 'ใส่เบอร์เป็นตัวเลข 8–15 หลัก ขึ้นต้นด้วย + ได้ เช่น +66812345678',
  phoneTaken: 'เบอร์นี้ใช้กับบัญชีอื่นแล้ว ใช้เบอร์อื่นหรือเว้นว่างไว้',
  email: 'ใส่อีเมลให้ถูกรูปแบบ เช่น ton@example.com',
  emailTaken: 'อีเมลนี้ใช้กับบัญชีอื่นแล้ว ถ้าเป็นของคุณ ให้เข้าระบบแทน',
  passwordIdentity: 'มีชื่อผู้ใช้ เบอร์โทร หรือชื่อย่อร้านอยู่ในรหัส เปลี่ยนเป็นคำอื่น',
  passwordCommon: 'รหัสเดาง่ายเกินไป เช่น 1234… หรือ pass… ตั้งใหม่ให้เดายากขึ้น',
} as const;

/** กฎชื่อผู้ใช้เดียวกับ server (สมัครร้าน + เชิญพนักงาน) · คืนข้อความไทย หรือ null ถ้าถูก */
export function usernameProblem(v: string): string | null {
  return USERNAME_RE.test(v.trim()) ? null : MSG.username;
}

/** เบอร์ไม่บังคับ · ใส่มาแล้วต้องตรงรูปแบบเดียวกับ server */
export function phoneProblem(v: string): string | null {
  const p = normalizePhone(v);
  return !p || PHONE_RE.test(p) ? null : MSG.phone;
}

/** เบอร์ที่คนพิมพ์มักมีช่องว่าง/ขีด · ตัดออกก่อนส่ง */
export function normalizePhone(v: string): string {
  return v.replace(/[\s()-]/g, '');
}

/** เดาชื่อย่อร้านจากชื่อร้านภาษาอังกฤษ · ชื่อไทยคืนค่าว่าง (ให้เจ้าของพิมพ์เอง) */
export function slugFromName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 41)
    .replace(/-+$/, '');
  return SLUG_RE.test(s) ? s : '';
}

/** ตรวจก่อนส่ง (ไม่รวมรหัสผ่าน ซึ่งใช้ passwordChecks) */
export function validateSignup(f: SignupForm): SignupErrors {
  const e: SignupErrors = {};
  const shopName = f.shopName.trim();
  if (shopName.length < 2 || shopName.length > 80) e.shopName = MSG.shopName;
  if (!SLUG_RE.test(f.slug.trim().toLowerCase())) e.slug = MSG.slug;
  const displayName = f.displayName.trim();
  if (displayName.length < 1 || displayName.length > 60) e.displayName = MSG.displayName;
  if (!USERNAME_RE.test(f.username.trim())) e.username = MSG.username;
  const email = f.email.trim();
  if (!EMAIL_RE.test(email) || email.length > 254) e.email = MSG.email;
  const phone = normalizePhone(f.phone);
  if (phone && !PHONE_RE.test(phone)) e.phone = MSG.phone;
  return e;
}

/** ข้อมูลที่ส่งจริง (ตัดช่องว่าง · slug ตัวเล็ก · ไม่มีเบอร์ = ไม่ส่ง) */
export interface SignupBody {
  shopName: string;
  slug: string;
  displayName: string;
  username: string;
  email: string;
  phone?: string;
  password: string;
  /** B9 · Q8 ฉบับข้อกำหนด/ความเป็นส่วนตัวที่ติ๊กยอมรับ */
  termsVersion: string;
}

export function signupBody(f: SignupForm): SignupBody {
  const phone = normalizePhone(f.phone);
  return {
    shopName: f.shopName.trim(),
    slug: f.slug.trim().toLowerCase(),
    displayName: f.displayName.trim(),
    username: f.username.trim(),
    email: f.email.trim().toLowerCase(),
    ...(phone ? { phone } : {}),
    password: f.password,
    termsVersion: LEGAL_VERSION,
  };
}

/**
 * คำขอสมัครหนึ่งครั้ง = รหัสสุ่ม 256 บิต ผูกกับข้อมูลชุดเดียว (ห้ามแก้)
 * อยู่ในหน่วยความจำของหน้าสมัครเท่านั้น · ไม่เก็บลง storage/URL/log
 * ส่งซ้ำด้วยรหัสเดิม + ข้อมูลเดิม → server คืนผลของร้านเดิมแทนการสร้างใหม่
 */
export interface SignupAttempt {
  readonly key: string;
  readonly payloadKey: string;
  readonly body: Readonly<SignupBody>;
}

export function newSignupAttempt(body: SignupBody): SignupAttempt {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return Object.freeze({ key, payloadKey: payloadKeyOf(body), body: Object.freeze({ ...body }) });
}

/** ข้อมูลชุดเดียวกันไหม (รวมรหัสผ่าน) */
export function payloadKeyOf(body: SignupBody): string {
  return JSON.stringify([body.shopName, body.slug, body.displayName, body.username, body.email, body.phone ?? null, body.password]);
}

/**
 * ผลถามผลคำขอ (POST /v1/auth/signup/resolve · 200) ตรวจตอนรันจริง (generic ของ TypeScript ไม่ได้ตรวจอะไร)
 * ยอมรับแค่ { status: 'ok' } และ { status: 'not_created' } · อย่างอื่น (body ว่าง, {}, status แปลก/ผิดรูป) = null → ยังไม่รู้ผล
 */
export function resolveStatusOf(data: unknown): 'ok' | 'not_created' | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const status = (data as { status?: unknown }).status;
  return status === 'ok' || status === 'not_created' ? status : null;
}

/**
 * คำตอบนี้ตัดสินคำขอสมัครแล้วหรือยัง (ลืมสถานะ "ไม่รู้ผล" ได้ไหม)
 * ตัดสินแล้ว = server ตรวจข้อมูลแล้วปฏิเสธ: 400 (ข้อมูลผิด/รหัสอ่อน) หรือ 409 ชื่อซ้ำ (create_org ทำงานแล้วล้ม)
 * ไม่นับ: เน็ตขาด, คำตอบไม่ครบ, 5xx, 429 (ถูกพักก่อนถึงขั้นสร้าง) และ 4xx อื่นที่ไม่รู้ความหมาย
 */
export function resolvesSignupAttempt(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 400) return true;
  return err.status === 409 && ['slug_taken', 'username_taken', 'phone_taken', 'email_taken'].includes(err.code);
}

/** แปลงคำตอบ error จาก API เป็นข้อความที่ช่อง (ถ้าชี้ได้) หรือข้อความรวมด้านบน */
export function signupErrorFrom(err: unknown): { fields: SignupErrors; banner: string | null } {
  if (!(err instanceof ApiError)) return { fields: {}, banner: messageFor(err) };
  switch (err.code) {
    case 'slug_taken':
      return { fields: { slug: MSG.slugTaken }, banner: null };
    case 'username_taken':
      return { fields: { username: MSG.usernameTaken }, banner: null };
    case 'phone_taken':
      return { fields: { phone: MSG.phoneTaken }, banner: null };
    case 'email_taken':
      return { fields: { email: MSG.emailTaken }, banner: null };
    case 'email_format':
      return { fields: { email: MSG.email }, banner: null };
    case 'weak_password': {
      const problems = Array.isArray(err.data.problems) ? (err.data.problems as string[]) : [];
      return { fields: { password: problems.includes('password_contains_identity') ? MSG.passwordIdentity : MSG.passwordCommon }, banner: null };
    }
    case 'invalid_input': {
      const fields: SignupErrors = {};
      const list = Array.isArray(err.data.fields) ? (err.data.fields as Array<{ path?: string }>) : [];
      for (const { path } of list) {
        if (path === 'shopName') fields.shopName = MSG.shopName;
        else if (path === 'slug') fields.slug = MSG.slug;
        else if (path === 'displayName') fields.displayName = MSG.displayName;
        else if (path === 'username') fields.username = MSG.username;
        else if (path === 'phone') fields.phone = MSG.phone;
        else if (path === 'password') fields.password = 'รหัสผ่านต้องยาว 8–128 ตัว';
      }
      return Object.keys(fields).length ? { fields, banner: null } : { fields: {}, banner: messageFor(err) };
    }
    default:
      return { fields: {}, banner: messageFor(err) };
  }
}
