import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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

// ---------------- B5 · บิลค่าระบบ (Q5/Q6 อนุมัติ 2026-11-23) ----------------
// ออกบิลวันที่ 3 ของเดือนถัดไป (รอรายการออฟไลน์ 48 ชม.) · เดือนตามเขตเวลาร้าน ตรึงไว้ในบิล
// รายการ usage แต่ละตัวอยู่ในบิลเดียวเท่านั้น · บิลที่ออกแล้วไม่ถูกแก้ ปรับยอดเป็นบรรทัดแยก
// ร้านอ่านบิลของตัวเองผ่าน app.platform_invoice* (SECURITY DEFINER · ผูก app.org_id) เท่านั้น

/** บิลค่าระบบต่อร้านต่อเดือน · status: issued = รอชำระ · paid = ชำระแล้ว (B6) · zero = ยอด 0 ไม่ต้องจ่าย */
export const platformInvoices = platform.table(
  'invoices',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    /** เดือนของบิล YYYY-MM ตามเขตเวลาร้าน ณ วันออกบิล */
    period: text().notNull(),
    number: text().notNull(),
    timezone: text().notNull(),
    status: text().notNull(),
    total: bigint({ mode: 'number' }).notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    issuedBy: uuid()
      .notNull()
      .references(() => operators.id),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    paidAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('platform_invoices_org_period_key').on(t.orgId, t.period),
    uniqueIndex('platform_invoices_number_key').on(t.number),
    index('platform_invoices_period_idx').on(t.period),
    check('platform_invoices_status_check', sql`${t.status} in ('issued', 'paid', 'zero')`),
    check('platform_invoices_period_format', sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/** บรรทัดของบิล (ตรึงตอนออก) · adjustment = ปรับยอดด้วยมือ (มีเหตุผล + ผู้ปรับ) */
export const platformInvoiceLines = platform.table(
  'invoice_lines',
  {
    id: id(),
    invoiceId: uuid()
      .notNull()
      .references(() => platformInvoices.id),
    kind: text().notNull(),
    description: text().notNull(),
    quantity: integer().notNull().default(0),
    amount: bigint({ mode: 'number' }).notNull(),
    reason: text(),
    reference: text(),
    createdBy: uuid()
      .notNull()
      .references(() => operators.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('platform_invoice_lines_invoice_idx').on(t.invoiceId),
    check('platform_invoice_lines_kind_check', sql`${t.kind} in ('release', 'reversal', 'late', 'adjustment')`),
    check('platform_invoice_lines_reason_check', sql`${t.kind} <> 'adjustment' or (${t.reason} is not null and char_length(btrim(${t.reason})) between 3 and 500)`),
  ],
);

/** usage event ที่รวมในบิล (สำเนาที่ตรึงไว้ · ไม่มีข้อมูลลูกค้า) · event หนึ่งตัวอยู่ในบิลเดียว */
export const platformInvoiceUsage = platform.table(
  'invoice_usage',
  {
    usageEventId: uuid().primaryKey(),
    invoiceId: uuid()
      .notNull()
      .references(() => platformInvoices.id),
    kind: text().notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    assetCode: text(),
    /** true = เกิดก่อนเดือนของบิลนี้ (มาช้า/ย้อนหลัง) */
    late: boolean().notNull().default(false),
  },
  (t) => [index('platform_invoice_usage_invoice_idx').on(t.invoiceId)],
);

/**
 * ปรับยอดที่ยังไม่ได้ลงบิล (บิลต้นทางชำระแล้ว → ลงบิลถัดไปของร้าน)
 * appliedInvoiceId = บิลที่ลงแล้ว · null = รอบิลถัดไป
 */
export const platformPendingAdjustments = platform.table(
  'pending_adjustments',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    sourceInvoiceId: uuid()
      .notNull()
      .references(() => platformInvoices.id),
    amount: bigint({ mode: 'number' }).notNull(),
    reason: text().notNull(),
    reference: text(),
    createdBy: uuid()
      .notNull()
      .references(() => operators.id),
    createdAt: createdAt(),
    appliedInvoiceId: uuid().references(() => platformInvoices.id),
  },
  (t) => [
    index('platform_pending_adjustments_org_idx').on(t.orgId),
    check('platform_pending_adjustments_amount_check', sql`${t.amount} <> 0`),
  ],
);

// ---------------- B6 · รับชำระค่าบริการ (Q5/Q7 อนุมัติ 2026-11-23) ----------------
// การแจ้งโอน/สลิป = ข้อมูลประกอบ · บิลเป็น "ชำระแล้ว" เมื่อทีมงานจับคู่กับรายการเงินเข้าจาก statement ธนาคารเท่านั้น
// รับชำระบางส่วนได้ · ผู้ปรับยอดบิลยืนยันเงินบิลเดียวกันไม่ได้ · รายการธนาคารหนึ่งรายการจับคู่ได้ครั้งเดียว

/** ร้านแจ้งว่าโอนแล้ว · status: pending = รอตรวจ · rejected = ไม่พบเงิน (มีเหตุผล) · matched = ตรวจแล้ว */
export const platformPaymentReports = platform.table(
  'payment_reports',
  {
    id: id(),
    invoiceId: uuid()
      .notNull()
      .references(() => platformInvoices.id),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    /** id จากเครื่อง · ส่งซ้ำได้ผลเดิม */
    clientId: uuid().notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    transferredAt: timestamp({ withTimezone: true }).notNull(),
    bankRef: text(),
    slipKey: text(),
    slipType: text(),
    reportedBy: uuid().notNull(),
    status: text().notNull().default('pending'),
    rejectReason: text(),
    decidedBy: uuid().references(() => operators.id),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payment_reports_client_key').on(t.orgId, t.clientId),
    uniqueIndex('payment_reports_one_pending').on(t.invoiceId).where(sql`${t.status} = 'pending'`),
    index('payment_reports_invoice_idx').on(t.invoiceId),
    check('payment_reports_status_check', sql`${t.status} in ('pending', 'rejected', 'matched')`),
    check('payment_reports_amount_check', sql`${t.amount} > 0`),
  ],
);

/** รายการเงินเข้าจริงที่ทีมงานกรอกจาก statement ธนาคาร */
export const platformBankEntries = platform.table(
  'bank_entries',
  {
    id: id(),
    receivedAt: timestamp({ withTimezone: true }).notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    reference: text(),
    account: text().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => operators.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('bank_entries_unique').on(t.account, sql`coalesce(${t.reference}, '')`, t.receivedAt, t.amount),
    check('bank_entries_amount_check', sql`${t.amount} > 0`),
  ],
);

/** จับคู่เงินเข้ากับบิล · ยกเลิกการยืนยันได้ (มีเหตุผล · ไม่ลบประวัติ) */
export const platformPaymentMatches = platform.table(
  'payment_matches',
  {
    id: id(),
    bankEntryId: uuid()
      .notNull()
      .references(() => platformBankEntries.id),
    invoiceId: uuid()
      .notNull()
      .references(() => platformInvoices.id),
    reportId: uuid().references(() => platformPaymentReports.id),
    amount: bigint({ mode: 'number' }).notNull(),
    matchedBy: uuid()
      .notNull()
      .references(() => operators.id),
    matchedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    reversedAt: timestamp({ withTimezone: true }),
    reversedBy: uuid().references(() => operators.id),
    reverseReason: text(),
  },
  (t) => [
    uniqueIndex('payment_matches_entry_active').on(t.bankEntryId).where(sql`${t.reversedAt} is null`),
    index('payment_matches_invoice_idx').on(t.invoiceId),
    check('payment_matches_amount_check', sql`${t.amount} > 0`),
    check('payment_matches_reverse_check', sql`(${t.reversedAt} is null) = (${t.reversedBy} is null) and (${t.reversedAt} is null or char_length(btrim(coalesce(${t.reverseReason}, ''))) >= 3)`),
  ],
);

/**
 * ข้อมูลหลักรุ่นรถ (ADR 0004 · 2 ธ.ค. 2569) · ทุกร้านใช้ชุดเดียวกัน · ทีมงาน (ops: admin/support) ดูแล
 * - ร้านอ่านได้ผ่าน app.vehicle_catalog() เท่านั้น (role แอปร้านไม่มีสิทธิ์ใน schema platform)
 * - ชื่อที่เปลี่ยนตามปี (Click125i / Click 125) = รุ่นเดียว · ปีรุ่นเก็บที่รถแต่ละคัน (assets.model_year)
 * - ซีซีเป็นรุ่นซีซี (160 ไม่ใช่ 156.9) · Vespa และแบรนด์ที่แยกรุ่นย่อยละเอียด = ตระกูลรุ่น
 * - ปิดใช้ได้ (active=false) ลบไม่ได้เมื่อมีรถใช้อยู่ (FK จาก assets)
 */
export const VEHICLE_CATEGORIES = ['scooter', 'moped', 'big_scooter', 'motorcycle', 'atv', 'electric'] as const;

export const vehicleBrands = platform.table(
  'vehicle_brands',
  {
    id: id(),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(100),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('vehicle_brands_name_key').on(sql`lower(${t.name})`),
    check('vehicle_brands_name_len', sql`char_length(btrim(${t.name})) between 1 and 40`),
  ],
);

export const vehicleModels = platform.table(
  'vehicle_models',
  {
    id: id(),
    brandId: uuid()
      .notNull()
      .references(() => vehicleBrands.id),
    name: text().notNull(),
    category: text().notNull(),
    /** รุ่นซีซี (เช่น 125 160) · ไฟฟ้า = null */
    ccClass: integer(),
    /** ยังขายอยู่ในไทยไหม (ข้อมูลจากผู้ผลิต) · ไม่เกี่ยวกับการปิดใช้ */
    discontinued: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    /** แหล่งที่มา (เว็บผู้ผลิต) · คำขอจากร้านที่ทีมงานอนุมัติไม่มี */
    sourceUrl: text(),
    createdBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('vehicle_models_brand_name_key').on(t.brandId, sql`lower(${t.name})`),
    index('vehicle_models_brand_idx').on(t.brandId),
    check('vehicle_models_name_len', sql`char_length(btrim(${t.name})) between 1 and 60`),
    check('vehicle_models_category_check', sql`${t.category} in ('scooter', 'moped', 'big_scooter', 'motorcycle', 'atv', 'electric')`),
    check('vehicle_models_cc_check', sql`${t.ccClass} is null or ${t.ccClass} between 30 and 2500`),
  ],
);

/**
 * อีเมลระบบ (ops › ตั้งค่า · admin) · แถวเดียวทั้งแพลตฟอร์ม (id = true)
 * - ยังไม่ตั้งบัญชี (host … null ทั้งชุด) = ใช้ SMTP_URL ใน .env ถ้ามี · enabled = false = ปิดการส่งทั้งระบบ (ทุกแหล่ง)
 * - รหัสผ่านเก็บแบบเข้ารหัส (sealSecret · กุญแจแยกจาก CHANNEL_ENC_KEY) · ไม่ส่งกลับหน้าเว็บ · ไม่ลงประวัติ
 * - การเข้ารหัสตามพอร์ต: 465/2465 = TLS ตั้งแต่ต้น · อื่น ๆ = STARTTLS บังคับ
 * - API ร้าน/ก่อนเข้าระบบ (rental_app) อ่านผ่าน auth.mail_settings() เท่านั้น
 */
export const mailSettings = platform.table(
  'mail_settings',
  {
    id: boolean().primaryKey().default(true),
    enabled: boolean().notNull().default(true),
    host: text(),
    port: integer(),
    username: text(),
    passwordSealed: text(),
    fromName: text(),
    fromEmail: text(),
    lastTestAt: timestamp({ withTimezone: true }),
    lastTestOk: boolean(),
    updatedBy: uuid().references(() => operators.id),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('mail_settings_single_row', sql`${t.id}`),
    check(
      'mail_settings_account_complete',
      sql`(${t.host} is null and ${t.port} is null and ${t.username} is null and ${t.passwordSealed} is null and ${t.fromName} is null and ${t.fromEmail} is null)
        or (${t.host} is not null and ${t.port} is not null and ${t.username} is not null and ${t.passwordSealed} is not null and ${t.fromName} is not null and ${t.fromEmail} is not null)`,
    ),
    check('mail_settings_port_check', sql`${t.port} is null or ${t.port} between 1 and 65535`),
    check('mail_settings_host_len', sql`${t.host} is null or char_length(${t.host}) between 3 and 253`),
    check('mail_settings_from_name_len', sql`${t.fromName} is null or char_length(${t.fromName}) between 1 and 80`),
    check('mail_settings_test_pair', sql`(${t.lastTestAt} is null) = (${t.lastTestOk} is null)`),
  ],
);
