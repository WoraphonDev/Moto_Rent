import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { assets, assetTypes, assetVariants, customers, rentals } from './rental.ts';
import { branches, orgs, users } from './tenancy.ts';

const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const orgId = () =>
  uuid()
    .notNull()
    .references(() => orgs.id, { onDelete: 'cascade' });
const money = () => bigint({ mode: 'number' });

// ---------------------------------------------------------------- เฟส 1 (ส่วนที่เหลือ)

/**
 * รูปและไฟล์ (เก็บตัวไฟล์บน S3/R2 · ตารางนี้เก็บแค่ที่อยู่)
 * - vehicle_photo: รูปรถ 6 มุมตอนปล่อย/รับคืน (slot = front/back/left/right/odometer/fuel/damage)
 * - document: พาสปอร์ต/ใบขับขี่ · ลบอัตโนมัติตาม delete_after (PDPA) · การเปิดดูทุกครั้งบันทึกใน audit_log
 * - signature: ลายเซ็นลูกค้าบนสัญญา
 * - maintenance_receipt: ใบเสร็จค่าซ่อม
 * - cover: รูปหน้าปกของประเภท (asset_type_id) หรือของคัน (asset_id) · ไม่มีกำหนดลบ · ถูกแทนที่แล้วตั้งกำหนดลบไฟล์เก่า
 */
export const media = pgTable(
  'media',
  {
    id: id(),
    orgId: orgId(),
    kind: text().notNull(),
    slot: text(),
    stage: text(),
    rentalId: uuid().references(() => rentals.id),
    customerId: uuid().references(() => customers.id),
    assetId: uuid().references(() => assets.id),
    assetTypeId: uuid().references(() => assetTypes.id),
    maintenanceId: uuid(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    deleteAfter: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('media_rental_idx').on(t.rentalId),
    index('media_customer_idx').on(t.customerId),
    index('media_purge_idx').on(t.deleteAfter).where(sql`${t.deletedAt} is null and ${t.deleteAfter} is not null`),
    uniqueIndex('media_storage_key').on(t.storageKey),
    check('media_kind_check', sql`${t.kind} in ('vehicle_photo', 'document', 'signature', 'maintenance_receipt', 'cover', 'chat_image')`),
    check('media_stage_check', sql`${t.stage} is null or ${t.stage} in ('checkout', 'return')`),
    check('media_size_check', sql`${t.sizeBytes} > 0 and ${t.sizeBytes} <= 15728640`),
  ],
);

/** ปิดยอดสิ้นวัน: นับเงินสดในลิ้นชักเทียบกับที่ระบบคาด · ปิดแล้วแก้ไม่ได้ */
export const dayCloses = pgTable(
  'day_closes',
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid().references(() => branches.id),
    businessDate: date({ mode: 'string' }).notNull(),
    expectedCash: money().notNull(),
    countedCash: money().notNull(),
    expectedOther: money().notNull().default(0),
    note: text(),
    closedBy: uuid()
      .notNull()
      .references(() => users.id),
    closedAt: createdAt(),
  },
  (t) => [uniqueIndex('day_closes_org_date_key').on(t.orgId, t.businessDate)],
);

// ---------------------------------------------------------------- เฟส 2

/** ประวัติซ่อมบำรุงต่อคัน · ใช้คำนวณกำไรต่อคันในรายงาน */
export const maintenanceRecords = pgTable(
  'maintenance_records',
  {
    id: id(),
    orgId: orgId(),
    assetId: uuid()
      .notNull()
      .references(() => assets.id),
    kind: text().notNull(),
    description: text().notNull(),
    cost: money().notNull().default(0),
    odometer: integer(),
    performedOn: date({ mode: 'string' }).notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('maintenance_asset_idx').on(t.assetId, t.performedOn),
    check('maintenance_kind_check', sql`${t.kind} in ('oil', 'tire', 'brake', 'repair', 'insurance', 'tax', 'other')`),
    check('maintenance_cost_check', sql`${t.cost} >= 0`),
  ],
);

/** ปรับสต็อกของนับจำนวน (ซื้อเพิ่ม / ชำรุด / หาย) · ทุกครั้งต้องมีเหตุผล */
export const stockAdjustments = pgTable(
  'stock_adjustments',
  {
    id: id(),
    orgId: orgId(),
    variantId: uuid()
      .notNull()
      .references(() => assetVariants.id),
    delta: integer().notNull(),
    reason: text().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('stock_adjustments_variant_idx').on(t.variantId), check('stock_adjustments_delta_check', sql`${t.delta} <> 0`)],
);

// ---------------------------------------------------------------- เฟส 3

/** เทมเพลตข้อความ WhatsApp ของร้าน (ยืนยันจอง · ปฏิเสธ · เตือนก่อนคืน · ใบเสร็จ · ขอบคุณ) */
export const messageTemplates = pgTable(
  'message_templates',
  {
    orgId: orgId(),
    key: text().notNull(),
    /** ภาษาอังกฤษ (ลูกค้าต่างชาติ) */
    body: text().notNull(),
    /** ภาษาไทย (ลูกค้าไทย) · null = ใช้ข้อความเริ่มต้นภาษาไทย (ADR 0004 ขั้น 3) */
    bodyTh: text(),
    updatedBy: uuid().references(() => users.id),
    updatedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] }), check('message_templates_key_check', sql`${t.key} in ('booking_confirmed', 'booking_rejected', 'return_reminder', 'receipt', 'thank_you')`),
    check('message_templates_body_th_len', sql`${t.bodyTh} is null or char_length(${t.bodyTh}) between 5 and 1000`),
  ],
);

/**
 * คำขอจองจากลูกค้า (หน้าจองสาธารณะ / Marketplace ในอนาคต)
 * ลูกค้าไม่มีบัญชี · ดู/ยกเลิกผ่านลิงก์ส่วนตัว (เก็บเฉพาะ hash ของ token)
 */
export const bookings = pgTable(
  'bookings',
  {
    id: id(),
    orgId: orgId(),
    code: text().notNull(),
    status: text().notNull().default('requested'),
    channel: text().notNull().default('booking_page'),
    fullName: text().notNull(),
    whatsapp: text().notNull(),
    email: text(),
    hotelRoom: text(),
    checkoutDate: date({ mode: 'string' }),
    hasLicense: boolean().notNull().default(false),
    pickupAt: timestamp({ withTimezone: true }).notNull(),
    days: integer().notNull(),
    notes: text(),
    source: text(),
    manageTokenHash: text().notNull(),
    customerId: uuid().references(() => customers.id),
    rentalId: uuid().references(() => rentals.id),
    rejectReason: text(),
    decidedBy: uuid().references(() => users.id),
    decidedAt: timestamp({ withTimezone: true }),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('bookings_org_code_key').on(t.orgId, t.code),
    uniqueIndex('bookings_token_key').on(t.manageTokenHash),
    index('bookings_org_status_idx').on(t.orgId, t.status, t.pickupAt),
    check('bookings_status_check', sql`${t.status} in ('requested', 'confirmed', 'rejected', 'cancelled', 'picked_up', 'no_show')`),
    check('bookings_channel_check', sql`${t.channel} in ('booking_page', 'marketplace', 'phone')`),
    check('bookings_days_check', sql`${t.days} between 1 and 60`),
  ],
);

/**
 * ของในคำขอจอง · ยืนยันแล้วกำหนดคันได้ (asset_id) · คอลัมน์ during (tstzrange) และกฎกันจองซ้อน
 * อยู่ใน migration แบบ SQL (drizzle ยังไม่รองรับ range type)
 * active = ยังกันของอยู่ (คำขอที่ยืนยันแล้วและยังไม่รับรถ/ยกเลิก)
 */
export const bookingItems = pgTable(
  'booking_items',
  {
    id: id(),
    orgId: orgId(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    assetTypeId: uuid()
      .notNull()
      .references(() => assetTypes.id),
    variantId: uuid().references(() => assetVariants.id),
    assetId: uuid().references(() => assets.id),
    quantity: integer().notNull().default(1),
    pricePerDay: money().notNull(),
    active: boolean().notNull().default(false),
  },
  (t) => [index('booking_items_booking_idx').on(t.bookingId), check('booking_items_quantity_check', sql`${t.quantity} > 0`)],
);

// ---------------------------------------------------------------- ภาพรวมร้าน (ADR 0002)

/**
 * กะเงินสดของพนักงาน 1 คน: เปิดกะ (เงินทอนตั้งต้น) → รับ/จ่ายเงินสด → ปิดกะ (นับเงิน)
 * เงินที่ควรมีคิดที่เซิร์ฟเวอร์จากเงินสดที่คนนี้รับ/จ่ายในช่วงกะ · ปิดแล้วพนักงานแก้ไม่ได้ เจ้าของเปิดใหม่ได้
 * พนักงาน 1 คนมีกะเปิดได้ครั้งละ 1 กะ
 */
export const cashShifts = pgTable(
  'cash_shifts',
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid().references(() => branches.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    openingFloat: money().notNull(),
    closedAt: timestamp({ withTimezone: true }),
    expectedCash: money(),
    countedCash: money(),
    /** นับตามแบงก์ { "1000": 2, "500": 3, ..., "coins": 1000 } (ยอดเป็นสตางค์สำหรับเหรียญ) */
    countedDetail: jsonb(),
    note: text(),
    /** เงินทอนที่ทิ้งไว้ให้กะถัดไป */
    floatLeft: money(),
    reopenedAt: timestamp({ withTimezone: true }),
    reopenedBy: uuid().references(() => users.id),
    reopenReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('cash_shifts_one_open_per_user').on(t.orgId, t.userId).where(sql`${t.closedAt} is null`),
    index('cash_shifts_org_time_idx').on(t.orgId, t.openedAt),
    check('cash_shifts_money_check', sql`${t.openingFloat} >= 0 and coalesce(${t.countedCash}, 0) >= 0 and coalesce(${t.floatLeft}, 0) >= 0`),
    check(
      'cash_shifts_closed_check',
      sql`(${t.closedAt} is null and ${t.countedCash} is null and ${t.expectedCash} is null)
        or (${t.closedAt} is not null and ${t.countedCash} is not null and ${t.expectedCash} is not null and ${t.floatLeft} is not null)`,
    ),
    check('cash_shifts_reason_check', sql`${t.closedAt} is null or ${t.countedCash} = ${t.expectedCash} or ${t.note} is not null`),
  ],
);

/** นับรถเช้า/เย็น · 1 รอบต่อสาขาต่อวันต่อช่วง · ผลสรุปเก็บใน result ตอนกดจบ */
export const fleetCounts = pgTable(
  'fleet_counts',
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid().references(() => branches.id),
    businessDate: date({ mode: 'string' }).notNull(),
    kind: text().notNull(),
    startedBy: uuid()
      .notNull()
      .references(() => users.id),
    startedAt: createdAt(),
    completedAt: timestamp({ withTimezone: true }),
    completedBy: uuid().references(() => users.id),
    missingCount: integer(),
    /** { missing: [{assetId, code}], seenButRented: [...], counts: {...} } */
    result: jsonb(),
  },
  (t) => [
    uniqueIndex('fleet_counts_slot_key').on(t.orgId, sql`coalesce(${t.branchId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.businessDate, t.kind),
    check('fleet_counts_kind_check', sql`${t.kind} in ('morning', 'evening')`),
    check('fleet_counts_done_check', sql`(${t.completedAt} is null) = (${t.completedBy} is null) and (${t.completedAt} is null) = (${t.result} is null)`),
  ],
);

export const fleetCountScans = pgTable(
  'fleet_count_scans',
  {
    id: id(),
    orgId: orgId(),
    countId: uuid()
      .notNull()
      .references(() => fleetCounts.id, { onDelete: 'cascade' }),
    assetId: uuid()
      .notNull()
      .references(() => assets.id),
    scannedBy: uuid()
      .notNull()
      .references(() => users.id),
    scannedAt: createdAt(),
  },
  (t) => [uniqueIndex('fleet_count_scans_key').on(t.countId, t.assetId), index('fleet_count_scans_asset_idx').on(t.assetId, t.scannedAt)],
);

/**
 * ตัวนับค่าบริการระบบ (6 บาท/คันที่ปล่อยออก) · เพิ่มได้อย่างเดียว ร้านแก้/ลบไม่ได้
 * release = +ค่าบริการ ตอนกดปล่อย · reversal = −ค่าบริการ เมื่อยกเลิกภายใน 15 นาที
 * ฝั่งแพลตฟอร์มรวมเป็นบิลต่อร้านต่อเดือน
 */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: id(),
    orgId: orgId(),
    rentalId: uuid()
      .notNull()
      .references(() => rentals.id),
    assetId: uuid()
      .notNull()
      .references(() => assets.id),
    kind: text().notNull(),
    amount: money().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('usage_events_once').on(t.rentalId, t.assetId, t.kind),
    index('usage_events_org_time_idx').on(t.orgId, t.occurredAt),
    check('usage_events_kind_check', sql`(${t.kind} = 'release' and ${t.amount} > 0) or (${t.kind} = 'reversal' and ${t.amount} < 0)`),
  ],
);
