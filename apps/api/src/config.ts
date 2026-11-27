import { createHash } from 'node:crypto';
import { z } from 'zod';

const schema = z.object({
  DATABASE_APP_URL: z.string().url(),
  VALKEY_URL: z.string().url(),
  API_PORT: z.coerce.number().int().default(4100),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** อายุสูงสุดของ session (ชั่วโมง) */
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  /** ไม่ได้ใช้นานเกินนี้ (นาที) session หมดอายุที่ฝั่งเซิร์ฟเวอร์ · การล็อกจอ 15 นาทีทำที่ฝั่งแอป */
  SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(240),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  /** URL หน้าเว็บสำหรับสร้างลิงก์เชิญ */
  WEB_ORIGIN: z.string().url().default('http://127.0.0.1:3100'),
  /** หน้าจองสาธารณะของร้าน (เฟส 3) · ค่าเริ่มต้น = WEB_ORIGIN */
  BOOKING_ORIGIN: z.string().url().optional(),
  STORAGE_DIR: z.string().default('.data/uploads'),
  /**
   * ช่วงทดลองบนเครื่องเดียว: ยอมให้ production เก็บไฟล์ลงดิสก์ (STORAGE_DIR) แทน S3/R2
   * ใช้ได้เฉพาะตอนมี API ตัวเดียว · ตั้ง R2 แล้วต้องปิดและย้ายไฟล์ขึ้น bucket
   */
  ALLOW_LOCAL_STORAGE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  NODE_ENV: z.string().optional(),
  /** กุญแจเข้ารหัส secret ของยืนยันตัวตน 2 ชั้น (base64 ยาว 32 ไบต์) · production ต้องตั้ง */
  TOTP_ENC_KEY: z.string().optional(),
  /**
   * ฝั่งทีมแพลตฟอร์ม (B4): ต่อฐานข้อมูลด้วย role rental_platform_api ที่ไม่เห็นตารางร้าน
   * ไม่ตั้ง = ปิด /v1/ops/* ทั้งหมด (ตอบ 503 ops_disabled)
   */
  DATABASE_PLATFORM_URL: z.string().url().optional(),
  /** B10 · บัญชีฐานข้อมูลของงานเบื้องหลัง (role rental_worker) · ไม่ตั้ง = ไม่ส่งแจ้งเตือน/ไม่เตือนบิล/ไม่ปล่อยลิงก์กู้บัญชีที่ครบเวลา */
  DATABASE_WORKER_URL: z.string().url().optional(),
  /** Q5 ค่าตั้งของแพลตฟอร์ม: ชื่อผู้ให้บริการบนใบแจ้งค่าบริการ/ใบรับเงิน · ไม่ตั้ง = แสดงว่ายังไม่ได้ตั้ง */
  PLATFORM_PROVIDER_NAME: z.string().trim().min(1).max(120).optional(),
  /** Q5 เลข PromptPay ที่รับค่าบริการ (เบอร์มือถือ 10 หลัก / เลข 13 หลัก / e-Wallet 15 หลัก) · ไม่ตั้ง = ไม่แสดง QR */
  PLATFORM_PROMPTPAY_ID: z
    .string()
    .trim()
    .regex(/^[0-9 -]{10,20}$/)
    .optional(),
  /**
   * B7 Web Push (Q3-A · ฟรี ไม่ต้องมีบัญชีบริการ) · สร้างกุญแจด้วย npx web-push generate-vapid-keys
   * ไม่ตั้ง = มีแค่กล่องแจ้งเตือนในแอป (ปุ่มเปิดแจ้งเตือนบนเครื่องจะบอกว่ายังไม่เปิดใช้)
   */
  WEB_PUSH_PUBLIC_KEY: z.string().trim().min(40).optional(),
  WEB_PUSH_PRIVATE_KEY: z.string().trim().min(20).optional(),
  WEB_PUSH_SUBJECT: z.string().trim().regex(/^(mailto:|https:\/\/)/).optional(),
  /**
   * B8 อีเมล (Q1-B) · SMTP ของผู้ให้บริการส่งอีเมลแบบฟรีที่เลือกเอง (smtps://user:pass@host:465)
   * ไม่ตั้ง: dev/test เก็บอีเมลไว้ใน Valkey (ไม่ส่งออก) · production = ไม่ส่ง (ยืนยัน/กู้บัญชีด้วยอีเมลใช้ไม่ได้)
   */
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.string().trim().min(3).max(200).optional(),
  /** Q10 ช่องทางซัพพอร์ต (แสดงในหน้า ขอความช่วยเหลือ / เข้าไม่ได้) */
  SUPPORT_LINE_ID: z.string().trim().max(60).optional(),
  SUPPORT_HOURS: z.string().trim().max(60).default('08:30–20:00'),
  /** รอบของตัวส่งแจ้งเตือน (วินาที) */
  NOTIFY_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(600).default(15),
  /** อายุ session ทีมงาน (ชั่วโมง) · ไม่ใช้งานเกิน OPS_IDLE_MINUTES = หมด */
  OPS_SESSION_HOURS: z.coerce.number().int().positive().default(8),
  OPS_IDLE_MINUTES: z.coerce.number().int().positive().default(30),
  /**
   * ADR 0003 แชตรวม · กุญแจเข้ารหัส token/secret ของ LINE/Messenger ที่ร้านวาง (base64 ยาว 32 ไบต์) · production ต้องตั้ง
   * เครื่องพัฒนาไม่ตั้งได้ (ใช้กุญแจคงที่สำหรับพัฒนาเท่านั้น)
   */
  CHANNEL_ENC_KEY: z.string().optional(),
  /** ที่อยู่สาธารณะที่ LINE/Meta ส่ง webhook มา (โดเมนที่ Caddy ส่ง /api/* ไป API) · ค่าเริ่มต้น = WEB_ORIGIN */
  PUBLIC_ORIGIN: z.string().url().optional(),
  /** ที่อยู่ API ของผู้ให้บริการ · เปลี่ยนได้เพื่อเทสต์เท่านั้น (production ต้องเป็น https) */
  LINE_API_BASE: z.string().url().default('https://api.line.me'),
  LINE_DATA_BASE: z.string().url().default('https://api-data.line.me'),
  META_GRAPH_BASE: z.string().url().default('https://graph.facebook.com/v21.0'),
  /** อายุ reply token ของ LINE ที่ระบบยอมใช้ (วินาที) · ยังไม่ได้วัดจริง (T3) จึงตั้งต่ำไว้ก่อน */
  LINE_REPLY_TOKEN_SECONDS: z.coerce.number().int().min(5).max(600).default(50),
  /** บริการแปล Azure AI Translator (แพ็กเกจฟรี F0) · ไม่ตั้ง key = ปุ่มแปลซ่อน ระบบแชตทำงานปกติ */
  TRANSLATOR_KEY: z.string().trim().min(10).optional(),
  TRANSLATOR_REGION: z.string().trim().max(40).optional(),
  TRANSLATOR_ENDPOINT: z.string().url().default('https://api.cognitive.microsofttranslator.com'),
  /** เพดานรวมทั้งระบบต่อเดือน (ตัวอักษร) · บัญชี Azure เดียวใช้ร่วมทุกร้าน · F0 ฟรี 2 ล้าน → เผื่อไว้ 5% */
  TRANSLATE_PLATFORM_MONTHLY_CHARS: z.coerce.number().int().min(0).max(1_000_000_000).default(1_900_000),
  /** เพดานสูงสุดที่เจ้าของร้านตั้งได้ต่อเดือน (ร้านเดียวต้องใช้โควตาฟรีของทุกร้านหมดไม่ได้) */
  TRANSLATE_SHOP_MAX_CHARS: z.coerce.number().int().min(0).max(100_000_000).default(200_000),
  /**
   * กันบอทหน้าจองออนไลน์ด้วย Cloudflare Turnstile (ฟรี) · ตั้งครบทั้ง 2 ค่า = เปิด · ไม่ตั้ง = ปิด (ยังมีกับดัก/เพดานเดิม)
   * site key เป็นค่าสาธารณะ (หน้าจองดึงจาก API ไม่ต้อง build เว็บใหม่) · secret key ห้ามออกนอก API
   */
  TURNSTILE_SITE_KEY: z.string().trim().regex(/^[0-9A-Za-z_-]{10,100}$/).optional(),
  TURNSTILE_SECRET_KEY: z.string().trim().regex(/^[0-9A-Za-z_-]{10,200}$/).optional(),
  /** ที่ตรวจ token · เปลี่ยนได้เพื่อเทสต์เท่านั้น (production ต้องเป็น https) */
  TURNSTILE_VERIFY_URL: z.string().url().default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
  /** เจ้าของร้านต้องเปิดยืนยันตัวตน 2 ชั้นก่อนเข้าจากเครื่องใหม่ */
  OWNER_TOTP_REQUIRED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // ค่าว่าง = ไม่ได้ตั้ง (compose ส่ง "" ให้ตัวแปรที่ไม่มีใน .env เช่น S3_ENDPOINT)
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    throw new Error(`invalid environment: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    const key = parsed.data.TOTP_ENC_KEY ? Buffer.from(parsed.data.TOTP_ENC_KEY, 'base64') : null;
    if (!key || key.length !== 32) throw new Error('invalid environment: TOTP_ENC_KEY (base64, 32 bytes) is required in production');
    const ck = parsed.data.CHANNEL_ENC_KEY ? Buffer.from(parsed.data.CHANNEL_ENC_KEY, 'base64') : null;
    if (!ck || ck.length !== 32) throw new Error('invalid environment: CHANNEL_ENC_KEY (base64, 32 bytes) is required in production');
    if (ck.equals(key)) throw new Error('invalid environment: CHANNEL_ENC_KEY must differ from TOTP_ENC_KEY');
    if (!!parsed.data.TURNSTILE_SITE_KEY !== !!parsed.data.TURNSTILE_SECRET_KEY) {
      throw new Error('invalid environment: TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together');
    }
    for (const k of ['LINE_API_BASE', 'LINE_DATA_BASE', 'META_GRAPH_BASE', 'TRANSLATOR_ENDPOINT', 'TURNSTILE_VERIFY_URL'] as const) {
      if (!parsed.data[k].startsWith('https://')) throw new Error(`invalid environment: ${k} must be https in production`);
    }
  }
  return parsed.data;
}

/** กุญแจของ TOTP · เครื่องพัฒนาไม่ตั้งได้ (ใช้กุญแจคงที่สำหรับพัฒนาเท่านั้น) */
export function totpKey(config: Config): Buffer {
  if (config.TOTP_ENC_KEY) {
    const key = Buffer.from(config.TOTP_ENC_KEY, 'base64');
    if (key.length !== 32) throw new Error('TOTP_ENC_KEY must be 32 bytes (base64)');
    return key;
  }
  if (config.NODE_ENV === 'production') throw new Error('TOTP_ENC_KEY is required in production');
  return createHash('sha256').update('rental-dev-only-totp-key').digest();
}

/** กุญแจของ token/secret ช่องทางแชต · เครื่องพัฒนาไม่ตั้งได้ */
export function channelKey(config: Config): Buffer {
  if (config.CHANNEL_ENC_KEY) {
    const key = Buffer.from(config.CHANNEL_ENC_KEY, 'base64');
    if (key.length !== 32) throw new Error('CHANNEL_ENC_KEY must be 32 bytes (base64)');
    return key;
  }
  if (config.NODE_ENV === 'production') throw new Error('CHANNEL_ENC_KEY is required in production');
  return createHash('sha256').update('rental-dev-only-channel-key').digest();
}

export const CONFIG = Symbol('CONFIG');
