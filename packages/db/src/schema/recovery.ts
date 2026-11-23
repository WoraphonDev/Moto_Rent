import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/**
 * B8 · อีเมลเจ้าของ + กู้บัญชีด้วยอีเมล (Q1-B อนุมัติ 2026-11-23)
 * ข้อมูลระดับบุคคล ไม่มี org_id · แอปไม่มีสิทธิ์ตาราง (RLS เปิด ไม่มี policy) ใช้ผ่าน auth.* เท่านั้น
 * token เก็บเป็น hash · ใช้ครั้งเดียว · มีวันหมดอายุ
 */
const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * กู้บัญชีเจ้าของ · status: open (รอเลือกกรณี) · waiting (มือถือหาย รอ 72 ชม.) · ready (ครบเวลา ส่งลิงก์ตั้งใหม่แล้ว)
 * · completed · cancelled · expired
 */
export const recoveryRequests = pgTable(
  'recovery_requests',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mode: text(),
    status: text().notNull().default('open'),
    waitUntil: timestamp({ withTimezone: true }),
    /** secret 2 ชั้นใหม่ที่กำลังตั้ง (เข้ารหัส) */
    pendingSecretEnc: text(),
    ip: text(),
    createdAt: createdAt(),
    completedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledVia: text(),
    /** B10 · ลิงก์ตั้งใหม่ (ครบ 72 ชม.) ออกล่าสุดเมื่อ / ส่งอีเมลสำเร็จเมื่อ · ออกแล้วไม่ได้ส่งนานเกิน 5 นาที = ออกใหม่ส่งใหม่ */
    linkIssuedAt: timestamp({ withTimezone: true }),
    linkSentAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('recovery_requests_user_idx').on(t.userId),
    check('recovery_requests_status_check', sql`${t.status} in ('open', 'waiting', 'ready', 'completed', 'cancelled', 'expired')`),
    check('recovery_requests_mode_check', sql`${t.mode} is null or ${t.mode} in ('password', 'reset_2fa')`),
  ],
);

/** ลิงก์ทางอีเมล (verify / เปลี่ยนอีเมล / กู้บัญชี / ยกเลิก) */
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text().notNull(),
    email: text().notNull(),
    tokenHash: text().notNull(),
    requestId: uuid().references(() => recoveryRequests.id, { onDelete: 'cascade' }),
    /** เปลี่ยนอีเมล: อีเมลเดิม (ใช้คืนค่าเมื่อยกเลิก) */
    previousEmail: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('email_tokens_hash_key').on(t.tokenHash),
    index('email_tokens_user_idx').on(t.userId),
    check(
      'email_tokens_purpose_check',
      sql`${t.purpose} in ('verify', 'change_confirm', 'change_cancel', 'recovery', 'recovery_ready', 'recovery_cancel')`,
    ),
  ],
);
