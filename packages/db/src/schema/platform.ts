import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { orgs } from './tenancy.ts';

/**
 * ฝั่งทีมแพลตฟอร์ม (ผู้ให้บริการระบบ · B4 · Q4-A)
 * - อยู่ใน schema `platform` แยกจากข้อมูลร้าน · role แอปร้าน (rental_app) ไม่มีสิทธิ์ใช้ schema นี้เลย
 * - API ฝั่งทีมงานต่อฐานข้อมูลด้วย role `rental_platform` ซึ่งไม่มีสิทธิ์อ่านตารางร้านตรง ๆ
 *   อ่านข้อมูลร้านได้เฉพาะผ่านฟังก์ชัน `platform.shop_*` (SECURITY DEFINER) ที่คืนคอลัมน์ระดับร้านเท่านั้น
 *   (ไม่มีลูกค้า สัญญา บิลค่าเช่า รูป หรือพาสปอร์ต)
 * - ไม่มีการเข้าระบบแทนผู้ใช้ร้าน และไม่มีปุ่มระงับร้าน
 */
export const platform = pgSchema('platform');

const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const OPERATOR_ROLES = ['admin', 'support', 'billing', 'payments'] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

/** บัญชีทีมงาน · แยกจาก users ของร้าน · ต้องเปิด 2 ชั้นก่อนใช้งานทุกบัญชี */
export const operators = platform.table(
  'operators',
  {
    id: id(),
    username: text().notNull(),
    displayName: text().notNull(),
    roles: text().array().notNull(),
    passwordHash: text().notNull(),
    /** secret ของ 2 ชั้นที่เข้ารหัสแล้ว (sealSecret) · null = ยังไม่ตั้ง → ใช้งานไม่ได้ */
    totpSecret: text(),
    /** secret ที่กำลังตั้ง (ยังไม่ยืนยันรหัสแรก) */
    totpPendingSecret: text(),
    totpEnabledAt: timestamp({ withTimezone: true }),
    /** ช่วงเวลาของรหัสล่าสุดที่ใช้แล้ว · กันใช้รหัสเดิมซ้ำ */
    totpLastStep: bigint({ mode: 'number' }),
    failedLogins: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    lastLoginAt: timestamp({ withTimezone: true }),
    createdBy: uuid(),
    createdAt: createdAt(),
    disabledAt: timestamp({ withTimezone: true }),
    disabledBy: uuid(),
  },
  (t) => [
    uniqueIndex('operators_username_key').on(sql`lower(${t.username})`),
    check('operators_username_format', sql`${t.username} ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$'`),
    check(
      'operators_roles_check',
      sql`cardinality(${t.roles}) >= 1 and ${t.roles} <@ array['admin','support','billing','payments']::text[]`,
    ),
  ],
);

/**
 * session ของทีมงาน (cookie `os` แยกจาก cookie ร้าน)
 * stage: totp = ผ่านรหัสผ่านแล้วรอรหัส 6 หลัก · enroll = ยังไม่ตั้ง 2 ชั้น ทำได้แค่ตั้ง · full = ใช้งานได้
 */
export const operatorSessions = platform.table(
  'operator_sessions',
  {
    id: id(),
    operatorId: uuid()
      .notNull()
      .references(() => operators.id),
    tokenHash: text().notNull(),
    stage: text().notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    ip: text(),
  },
  (t) => [
    uniqueIndex('operator_sessions_token_key').on(t.tokenHash),
    index('operator_sessions_operator_idx').on(t.operatorId),
    check('operator_sessions_stage_check', sql`${t.stage} in ('totp', 'enroll', 'full')`),
  ],
);

/** ลิงก์เชิญทีมงาน (ผู้ดูแลเท่านั้น) · เก็บ hash · ใช้ครั้งเดียว */
export const operatorInvitations = platform.table(
  'operator_invitations',
  {
    id: id(),
    tokenHash: text().notNull(),
    username: text().notNull(),
    displayName: text().notNull(),
    roles: text().array().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => operators.id),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedOperatorId: uuid(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('operator_invitations_token_key').on(t.tokenHash),
    check(
      'operator_invitations_roles_check',
      sql`cardinality(${t.roles}) >= 1 and ${t.roles} <@ array['admin','support','billing','payments']::text[]`,
    ),
  ],
);

/** ประวัติการกระทำของทีมงาน (รวมการเปิดดูร้าน) · เพิ่มได้อย่างเดียว แก้/ลบไม่ได้ */
export const platformAuditLog = platform.table(
  'audit_log',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    operatorId: uuid().references(() => operators.id),
    action: text().notNull(),
    orgId: uuid().references(() => orgs.id),
    entityType: text(),
    entityId: text(),
    detail: jsonb(),
    ip: text(),
  },
  (t) => [
    index('platform_audit_at_idx').on(t.at),
    index('platform_audit_operator_idx').on(t.operatorId, t.at),
    index('platform_audit_org_idx').on(t.orgId, t.at),
  ],
);

/** โน้ตภายในของทีมงานต่อร้าน (ร้านไม่เห็น) · เพิ่มได้อย่างเดียว */
export const shopNotes = platform.table(
  'shop_notes',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    operatorId: uuid()
      .notNull()
      .references(() => operators.id),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('shop_notes_org_idx').on(t.orgId, t.createdAt),
    check('shop_notes_body_len', sql`char_length(${t.body}) between 1 and 2000`),
  ],
);
