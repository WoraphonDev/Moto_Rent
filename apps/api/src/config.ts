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

export const CONFIG = Symbol('CONFIG');
