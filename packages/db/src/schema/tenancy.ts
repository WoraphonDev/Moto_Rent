import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** ร้าน (tenant) · ทุกตารางข้อมูลร้านมี org_id และถูกกั้นด้วย RLS */
export const orgs = pgTable(
  'orgs',
  {
    id: id(),
    slug: text().notNull(),
    name: text().notNull(),
    timezone: text().notNull().default('Asia/Bangkok'),
    currency: text().notNull().default('THB'),
    locale: text().notNull().default('th'),
    status: text().notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('orgs_slug_key').on(sql`lower(${t.slug})`),
    check('orgs_status_check', sql`${t.status} in ('active', 'suspended', 'closed')`),
    check('orgs_slug_format', sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{1,40}$'`),
  ],
);

/** ค่ากฎของร้าน · ร้านแก้เองได้ทุกค่า (ค่าเริ่มต้น = ร้านต้นแบบเกาะเต่า) */
export const orgSettings = pgTable(
  'org_settings',
  {
    orgId: uuid()
      .primaryKey()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    lateGraceMinutes: integer().notNull().default(60),
    lateHalfDayUntilMinutes: integer().notNull().default(240),
    maxRentalDays: integer().default(15),
    /** มัดจำลูกค้านอกโรงแรม (หน่วยย่อย) · null = ยังไม่ตั้ง */
    depositNonGuest: bigint({ mode: 'number' }),
    /** ส่วนลดเกินนี้ต้องให้เจ้าของอนุมัติ (หน่วยย่อย) */
    staffDiscountCap: bigint({ mode: 'number' }).notNull().default(10_000),
    docRetentionDays: integer().notNull().default(90),
    idleLockMinutes: integer().notNull().default(15),
    /** เปิดหน้าจองสาธารณะ (ร้านใหม่ปิดไว้ก่อน) */
    publicBookingEnabled: boolean().notNull().default(false),
    /** ช่องทางติดต่อร้านที่แสดงบนหน้า QR/หน้าจอง · เก็บเป็นตัวเลขล้วน (มี + นำหน้าได้) */
    contactWhatsapp: text(),
    contactPhone: text(),
    /**
     * ช่วง 2c (mock settings · ข้อมูลร้าน/กฎเช่าและเงิน) · ค่าว่าง = ไม่ใช้
     * - เวลาเปิด–ปิดร้าน 'HH:MM' (ใช้กับรายงานความเสี่ยง "ทำรายการนอกเวลา")
     * - เพดานเงินสดในลิ้นชัก (หน่วยย่อย) · เตือน พ.ร.บ./ภาษีล่วงหน้ากี่วัน (ค่าเดิมของระบบ 30)
     * - LINE (OA "@..." หรือ ID ส่วนตัว) · Facebook Messenger (ชื่อเพจ) · Instagram (ชื่อบัญชี) แสดงบนหน้า QR/หน้าเซ็นสัญญา
     */
    openTime: text(),
    closeTime: text(),
    cashDrawerCap: bigint({ mode: 'number' }),
    expiryWarnDays: integer().notNull().default(30),
    contactLine: text(),
    contactMessenger: text(),
    contactInstagram: text(),
    /** ปุ่มด่วนในแชต "ตำแหน่งร้าน" · ที่อยู่ + ลิงก์แผนที่ (Google/Apple Maps https) · ว่าง = ไม่มีปุ่ม */
    shopAddress: text(),
    mapUrl: text(),
    updatedAt: createdAt(),
  },
  (t) => [
    check('org_settings_hours_check', sql`(${t.openTime} is null) = (${t.closeTime} is null) and (${t.openTime} is null or (${t.openTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.closeTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))`),
    check('org_settings_cash_cap_check', sql`${t.cashDrawerCap} is null or ${t.cashDrawerCap} > 0`),
    check('org_settings_expiry_warn_check', sql`${t.expiryWarnDays} between 0 and 365`),
    check('org_settings_location_check', sql`(${t.shopAddress} is null or char_length(${t.shopAddress}) between 3 and 200) and (${t.mapUrl} is null or (char_length(${t.mapUrl}) <= 300 and ${t.mapUrl} ~ '^https://(maps\\.app\\.goo\\.gl/|goo\\.gl/maps/|(www\\.)?google\\.[a-z.]{2,6}/maps|maps\\.google\\.[a-z.]{2,6}/|maps\\.apple\\.com/)[^\\s<>"]*$'))`),
    check('org_settings_social_check', sql`(${t.contactLine} is null or ${t.contactLine} ~ '^@?[A-Za-z0-9._-]{2,40}$') and (${t.contactMessenger} is null or ${t.contactMessenger} ~ '^[A-Za-z0-9.]{3,60}$') and (${t.contactInstagram} is null or ${t.contactInstagram} ~ '^[A-Za-z0-9._]{1,30}$')`),
    check('org_settings_contact_check', sql`(${t.contactWhatsapp} is null or ${t.contactWhatsapp} ~ '^[+]?[0-9]{8,15}$') and (${t.contactPhone} is null or ${t.contactPhone} ~ '^[+]?[0-9]{8,15}$')`),
    check('org_settings_late_check', sql`${t.lateGraceMinutes} >= 0 and ${t.lateHalfDayUntilMinutes} >= ${t.lateGraceMinutes}`),
    check('org_settings_positive', sql`${t.docRetentionDays} > 0 and ${t.idleLockMinutes} > 0 and ${t.staffDiscountCap} >= 0`),
  ],
);

/** สาขา · ร้านต้นแบบมี 1 สาขา แต่ SaaS ต้องรองรับหลายสาขาตั้งแต่ต้น */
export const branches = pgTable(
  'branches',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    address: text(),
    createdAt: createdAt(),
    archivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index('branches_org_idx').on(t.orgId)],
);

/**
 * ผู้ใช้ระดับแพลตฟอร์ม · คนเดียวเป็นสมาชิกได้หลายร้าน
 * username / phone ไม่ซ้ำทั้งระบบ เพราะหน้าเข้าระบบไม่ถามว่าเป็นร้านไหน
 */
export const users = pgTable(
  'users',
  {
    id: id(),
    username: text().notNull(),
    displayName: text().notNull(),
    phone: text(),
    email: text(),
    /** B8 · Q1-B ยืนยันอีเมลแล้ว (กู้บัญชีเจ้าของด้วยอีเมลได้) */
    emailVerifiedAt: timestamp({ withTimezone: true }),
    /** เปลี่ยนอีเมลล่าสุด · 72 ชม. หลังเปลี่ยนขอกู้บัญชีไม่ได้ (กันแอบเปลี่ยนแล้วกู้ไปอีเมลตัวเอง) */
    emailChangedAt: timestamp({ withTimezone: true }),
    passwordHash: text(),
    failedLogins: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    passwordChangedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    disabledAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('users_username_key').on(sql`lower(${t.username})`),
    uniqueIndex('users_phone_key').on(t.phone),
    uniqueIndex('users_email_key').on(sql`lower(${t.email})`),
    check('users_username_format', sql`${t.username} ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$'`),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text().notNull(),
    status: text().notNull().default('active'),
    /** ส่วนลดสูงสุดที่ให้เองได้ (หน่วยย่อย) · null = ตามค่าของร้าน */
    discountLimit: bigint({ mode: 'number' }),
    createdAt: createdAt(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    index('memberships_user_idx').on(t.userId),
    check('memberships_role_check', sql`${t.role} in ('owner', 'manager', 'staff')`),
    check('memberships_status_check', sql`${t.status} in ('active', 'closed')`),
  ],
);

/** ลิงก์เชิญ · เก็บเฉพาะ hash ของ token · ใช้ได้ครั้งเดียว */
export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull(),
    kind: text().notNull().default('invite'),
    userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    username: text().notNull(),
    displayName: text().notNull(),
    phone: text(),
    role: text().notNull(),
    invitedBy: uuid()
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_token_key').on(t.tokenHash),
    index('invitations_org_idx').on(t.orgId),
    check('invitations_kind_check', sql`${t.kind} in ('invite', 'reset')`),
    check('invitations_role_check', sql`${t.role} in ('owner', 'manager', 'staff')`),
  ],
);

/**
 * เครื่องที่ใช้เข้าระบบ · ผูกกับร้าน (เครื่องหน้าร้านใช้ร่วมกันหลายคน)
 * เครื่องเก็บ secret แบบสุ่มไว้ในตัว ฐานข้อมูลเก็บเฉพาะ hash
 */
export const devices = pgTable(
  'devices',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    secretHash: text().notNull(),
    name: text().notNull(),
    userAgent: text(),
    status: text().notNull().default('pending'),
    approvalCode: text().notNull(),
    /** รหัสอนุมัติที่เจ้าของใส่ผิดของคำขอนี้ · ครบเพดาน = cancelled · อยู่ตลอดอายุคำขอ (เดิมนับใน Valkey 1 ชั่วโมง) */
    approvalAttempts: integer().notNull().default(0),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    approvedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    lastSeenAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('devices_secret_key').on(t.orgId, t.secretHash),
    index('devices_org_idx').on(t.orgId),
    // cancelled = คำขอที่ถูกยกเลิกเพราะเจ้าของใส่รหัสอนุมัติผิดครบเพดาน · ไม่แสดงในรายการ · เครื่องนั้นเข้าระบบใหม่ได้คำขอใหม่
    check('devices_status_check', sql`${t.status} in ('pending', 'approved', 'revoked', 'cancelled')`),
  ],
);

/** session แบบ token ทึบ · เก็บ hash · หมดอายุตามเวลาว่างและอายุสูงสุด */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tokenHash: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    deviceId: uuid().references(() => devices.id, { onDelete: 'cascade' }),
    ip: text(),
    createdAt: createdAt(),
    lastSeenAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    /** โหมดลูกค้า (ยื่นเครื่องให้ลูกค้าเซ็น) · FK ไป rentals อยู่ใน migration 0009 */
    customerModeRentalId: uuid(),
    /** ยืนยันรหัส 6 หลักล่าสุดใน session นี้ (งานสำคัญไม่ถามซ้ำ 15 นาที) · ตั้งผ่าน auth.totp_* เท่านั้น */
    totpVerifiedAt: timestamp({ withTimezone: true }),
  },
  (t) => [uniqueIndex('sessions_token_key').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

/**
 * คำขอสมัครร้าน (รหัสสุ่มจากหน้าสมัคร · เก็บแค่ sha256) · วงจร:
 * - created: auth.create_org จองรหัสเป็นคำสั่งแรกของธุรกรรมสร้างร้าน (คำขอซ้ำ/resolve ที่มาทีหลังต้องรอธุรกรรมนี้จบ)
 * - abandoned: auth.signup_attempt_resolve ปักว่า "ไม่ได้สร้าง" · หลังจากนี้คำขอเดิมสร้างร้านไม่ได้อีก (ชนรหัส)
 * ตารางระดับ auth: แอปไม่มีสิทธิ์ตรง (เปิด RLS ไม่มี policy) · ใช้ผ่านฟังก์ชัน auth.* เท่านั้น
 */
export const signupAttempts = pgTable(
  'signup_attempts',
  {
    attemptHash: text().primaryKey(),
    state: text().notNull(),
    orgId: uuid().references(() => orgs.id, { onDelete: 'cascade' }),
    ownerUserId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('signup_attempts_state_check', sql`${t.state} in ('created', 'abandoned')`),
    check('signup_attempts_hash_format', sql`${t.attemptHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * ยืนยันตัวตน 2 ชั้น (TOTP) ของผู้ใช้ · ข้อมูลระดับบุคคล ไม่ใช่ของร้าน จึงไม่มี org_id
 * API อ่าน/เขียนตรงไม่ได้ (ไม่มีสิทธิ์ตาราง) · ใช้ฟังก์ชัน auth.totp_* เท่านั้น
 * secret เข้ารหัสด้วยกุญแจของ API (AES-256-GCM) ก่อนเก็บ
 */
export const userTotp = pgTable('user_totp', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretEnc: text().notNull(),
  /** null = ตั้งค่าอยู่ ยังไม่ยืนยันรหัสแรก */
  enabledAt: timestamp({ withTimezone: true }),
  /** ช่วงเวลา 30 วินาทีล่าสุดที่ใช้ไปแล้ว · กันใช้รหัสเดิมซ้ำ */
  lastStep: bigint({ mode: 'number' }),
  failedCount: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

/** รหัสสำรอง 8 ชุด (เก็บเฉพาะ hash) · ใช้ได้รหัสละครั้ง */
export const userBackupCodes = pgTable(
  'user_backup_codes',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text().notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('user_backup_codes_key').on(t.userId, t.codeHash)],
);

/** ประวัติการใช้งาน · เพิ่มได้อย่างเดียว ลบหรือแก้ไม่ได้ (บังคับที่ฐานข้อมูล) */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    actorUserId: uuid().references(() => users.id),
    deviceId: uuid().references(() => devices.id),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    risk: text().notNull().default('normal'),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_org_time_idx').on(t.orgId, t.createdAt),
    // รายงานความเสี่ยง (ช่วง 2d): หาเหตุการณ์ของรายการหนึ่ง / ของชนิดหนึ่งในช่วงเวลา
    index('audit_log_entity_idx').on(t.orgId, t.entityType, t.entityId),
    index('audit_log_action_time_idx').on(t.orgId, t.action, t.createdAt),
    check('audit_log_risk_check', sql`${t.risk} in ('normal', 'risky')`),
  ],
);

/**
 * outbox: เหตุการณ์ที่ต้องส่งออกนอกระบบ (Marketplace, WhatsApp, webhook ของพาร์ทเนอร์)
 * เขียนในธุรกรรมเดียวกับข้อมูลจริง แล้ว worker ส่งออกทีหลัง จึงไม่มีเหตุการณ์หายหรือส่งก่อนข้อมูลบันทึกสำเร็จ
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    type: text().notNull(),
    payload: jsonb().notNull(),
    createdAt: createdAt(),
    publishedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
  },
  (t) => [index('outbox_unpublished_idx').on(t.createdAt).where(sql`${t.publishedAt} is null`)],
);
