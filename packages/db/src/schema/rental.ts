import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, boolean, check, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { vehicleBrands, vehicleModels } from './platform.ts';
import { branches, orgs, users } from './tenancy.ts';

const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const orgId = () =>
  uuid()
    .notNull()
    .references(() => orgs.id, { onDelete: 'cascade' });
/** เงินเป็นจำนวนเต็มหน่วยย่อย (สตางค์) */
const money = () => bigint({ mode: 'number' });

/**
 * ประเภทของให้เช่า · ร้านกำหนดเอง ไม่ผูกกับ "รถ"
 * - unit: รายชิ้น มีรหัส/ทะเบียน (Click C-01, ATV A-01) → ตาราง assets
 * - quantity: นับจำนวน แยกไซส์ (ตีนกบ S/M/L) → ตาราง asset_variants
 */
export const assetTypes = pgTable(
  'asset_types',
  {
    id: id(),
    orgId: orgId(),
    name: text().notNull(),
    /** ชื่อที่ลูกค้าเห็น (หน้าจอง หน้าเซ็นสัญญา Marketplace) · null = ใช้ name */
    publicName: text(),
    tracking: text().notNull(),
    codePrefix: text(),
    pricePerDay: money().notNull(),
    deposit: money(),
    listedOnMarketplace: boolean().notNull().default(false),
    /** เปลี่ยนน้ำมันเครื่องทุกกี่ กม. · null = ไม่ติดตาม */
    serviceIntervalKm: integer(),
    /** รูปหน้าปกของประเภท (ใช้กับทุกคันที่ไม่มีรูปของตัวเอง + หน้าจอง) · FK → media เพิ่มใน migration 0013 (media อยู่ใน ops.ts) */
    coverMediaId: uuid(),
    /**
     * รุ่นรถของประเภทนี้ (ข้อมูลหลัก ADR 0004) · null = ตั้งชื่อเอง (หลายรุ่นราคาเดียว / ไม่ใช่รถ) หรือประเภทเดิมที่ยังไม่เลือก
     * ใช้เติมรุ่นตอนเพิ่มรถของประเภทนี้ · ชื่อประเภท (name) ร้านตั้งเอง ไม่เปลี่ยนตามชื่อรุ่น · เปลี่ยนรุ่นของประเภทไม่แตะรถที่มีอยู่
     */
    modelId: uuid().references(() => vehicleModels.id),
    /** ไม่เจอรุ่น → ขอเพิ่มรุ่น (แบบเดียวกับ assets) · ทีมงานอนุมัติ/จับคู่แล้ว ระบบตั้ง model_id ให้และล้างค่านี้ */
    modelRequestId: uuid().references((): AnyPgColumn => vehicleModelRequests.id, { onDelete: 'set null' }),
    sortOrder: integer().notNull().default(0),
    archivedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('asset_types_org_idx').on(t.orgId),
    check('asset_types_model_unit_check', sql`${t.tracking} = 'unit' or (${t.modelId} is null and ${t.modelRequestId} is null)`),
    check('asset_types_tracking_check', sql`${t.tracking} in ('unit', 'quantity')`),
    check('asset_types_public_name_check', sql`${t.publicName} is null or char_length(${t.publicName}) between 1 and 60`),
    check('asset_types_price_check', sql`${t.pricePerDay} >= 0 and coalesce(${t.deposit}, 0) >= 0`),
  ],
);

/** ของรายชิ้น 1 ชิ้น (รถ 1 คัน) */
export const assets = pgTable(
  'assets',
  {
    id: id(),
    orgId: orgId(),
    assetTypeId: uuid()
      .notNull()
      .references(() => assetTypes.id),
    branchId: uuid().references(() => branches.id),
    code: text().notNull(),
    /** ชื่อรุ่นที่แสดง · มาจากข้อมูลหลัก (model_id) หรือชื่อที่ร้านขอเพิ่ม · รถเก่าก่อนมีข้อมูลหลัก = ข้อความที่พิมพ์ไว้ */
    model: text(),
    /** รุ่นจากข้อมูลหลัก (ADR 0004) */
    modelId: uuid().references(() => vehicleModels.id),
    /** คำขอเพิ่มรุ่นที่รอทีมงานตรวจ · อนุมัติ/จับคู่แล้วระบบใส่ model_id ให้ */
    modelRequestId: uuid().references((): AnyPgColumn => vehicleModelRequests.id, { onDelete: 'set null' }),
    /** ปีรุ่นของคันนี้ (ไม่บังคับ) */
    modelYear: integer(),
    /** ชื่อรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (ระบบย้ายใน migration 0091 · เก็บไว้ดูย้อนหลัง ไม่ใช้คำนวณ) */
    legacyModel: text(),
    plate: text(),
    color: text(),
    odometer: integer(),
    /** สถานะที่คนตั้ง · "ถูกเช่า" ไม่เก็บตรงนี้ แต่ดูจาก rental_items ที่ยังไม่คืน (ไม่มีทางไม่ตรงกัน) */
    status: text().notNull().default('available'),
    /** ราคาเฉพาะคัน · null = ใช้ราคาของประเภท */
    pricePerDay: money(),
    notes: text(),
    /** จุดสังเกตของคัน (ช่วง 2c) เช่น "สติกเกอร์ฉลามข้างซ้าย · เบาะดำขาด" · แสดงในป้าย/popup รถ หน้าปล่อยเช่า หน้าเซ็น · เจ้าของ/ผู้จัดการแก้ */
    marks: text(),
    insuranceExpiresOn: date({ mode: 'string' }),
    taxExpiresOn: date({ mode: 'string' }),
    nextServiceOdometer: integer(),
    /** รูปหน้าปกเฉพาะคัน (ทับรูปของประเภท) · FK → media เพิ่มใน migration 0013 */
    coverMediaId: uuid(),
    /** token ในสติกเกอร์ QR บนตัวรถ · สุ่ม ไม่ซ้ำทั้งระบบ (token บอกได้เองว่าเป็นของร้านไหน) · หมุนใหม่ได้ */
    qrToken: text()
      .notNull()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    /** สั่งพิมพ์สติกเกอร์ QR ของ token ปัจจุบันแล้วเมื่อไร · null = ยังไม่เคยพิมพ์ (ออก QR ใหม่แล้วกลับเป็น null) · ติ๊กขั้นเตรียมร้าน */
    qrPrintedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('assets_qr_token_key').on(t.qrToken),
    uniqueIndex('assets_org_code_key').on(t.orgId, sql`upper(${t.code})`),
    index('assets_type_idx').on(t.assetTypeId),
    check('assets_status_check', sql`${t.status} in ('available', 'maintenance', 'retired')`),
    check('assets_model_year_check', sql`${t.modelYear} is null or ${t.modelYear} between 1980 and 2100`),
    index('assets_model_idx').on(t.modelId),
  ],
);

/**
 * ร้านขอเพิ่มรุ่นที่ไม่มีในข้อมูลหลัก (ADR 0004) · org_id + RLS
 * ร้านบันทึกรถได้ทันที (assets.model_request_id) · ทีมงานตรวจผ่าน platform.model_request_* :
 *   approved = เพิ่มเป็นรุ่นใหม่ · matched = จับคู่กับรุ่นที่มีอยู่ · rejected = ไม่เพิ่ม (ร้านเลือกรุ่นใหม่เอง)
 */
export const vehicleModelRequests = pgTable(
  'vehicle_model_requests',
  {
    id: id(),
    orgId: orgId(),
    /** แบรนด์ในรายการ หรือพิมพ์ชื่อแบรนด์ใหม่ (brandName) */
    brandId: uuid().references(() => vehicleBrands.id),
    brandName: text(),
    modelName: text().notNull(),
    note: text(),
    /** ระบบย้ายมาจากรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (migration 0088) · อาจไม่รู้แบรนด์ ทีมงานเลือกแบรนด์ตอนเพิ่ม */
    fromLegacy: boolean().notNull().default(false),
    status: text().notNull().default('pending'),
    resolvedModelId: uuid().references(() => vehicleModels.id),
    resolvedBy: uuid(),
    resolvedAt: timestamp({ withTimezone: true }),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('vehicle_model_requests_org_idx').on(t.orgId, t.status),
    // ร้านเดียวกันขอแบรนด์+รุ่นเดิมซ้ำระหว่างรอตรวจไม่ได้ (กดบันทึกพร้อมกัน 2 เครื่อง = คำขอเดียว)
    uniqueIndex('vehicle_model_requests_pending_uniq')
      .on(t.orgId, sql`coalesce(${t.brandId}::text, lower(btrim(${t.brandName})), '')`, sql`lower(btrim(${t.modelName}))`)
      .where(sql`${t.status} = 'pending'`),
    check('vehicle_model_requests_status_check', sql`${t.status} in ('pending', 'approved', 'matched', 'rejected')`),
    check('vehicle_model_requests_brand_check', sql`${t.brandId} is not null or (${t.fromLegacy} and ${t.brandName} is null) or char_length(btrim(coalesce(${t.brandName}, ''))) between 1 and 40`),
    check('vehicle_model_requests_name_len', sql`char_length(btrim(${t.modelName})) between 1 and 60`),
    check('vehicle_model_requests_note_len', sql`${t.note} is null or char_length(${t.note}) <= 300`),
    check('vehicle_model_requests_resolved_check', sql`(${t.status} = 'pending') = (${t.resolvedAt} is null)`),
  ],
);

/** ของนับจำนวน แยกไซส์ (ตีนกบ L × 10) */
export const assetVariants = pgTable(
  'asset_variants',
  {
    id: id(),
    orgId: orgId(),
    assetTypeId: uuid()
      .notNull()
      .references(() => assetTypes.id),
    label: text().notNull(),
    quantity: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('asset_variants_type_label_key').on(t.assetTypeId, t.label),
    check('asset_variants_quantity_check', sql`${t.quantity} >= 0`),
  ],
);

export const customers = pgTable(
  'customers',
  {
    id: id(),
    orgId: orgId(),
    fullName: text().notNull(),
    nationality: text(),
    phone: text(),
    email: text(),
    /** เดิม: ห้องโรงแรม/วันเช็คเอาท์อยู่ที่ลูกค้า · ใหม่ (ช่วง 2a) อยู่ที่สัญญา (rentals.stay_*) · เก็บไว้จนเลิกใช้ครบทุกจุด */
    hotelRoom: text(),
    /** วันเช็คเอาท์โรงแรม · ใช้เตือน "เช็คเอาท์วันนี้แต่ยังค้างจ่าย" (เดิม · ดู rentals.stay_checkout_date) */
    checkoutDate: date({ mode: 'string' }),
    notes: text(),
    doNotRent: boolean().notNull().default(false),
    doNotRentReason: text(),
    /**
     * กลุ่มลูกค้า (ช่วง 2a): thai = เลขบัตร เบอร์ LINE จังหวัด · foreign = พาสปอร์ต WhatsApp อีเมล
     * ลูกค้าเดิมเป็น foreign + kind_confirmed = false (ป้าย "ยังไม่ระบุ") · พนักงานยืนยัน/แก้ตอนมาเช่าครั้งถัดไป
     */
    kind: text().notNull().default('foreign'),
    kindConfirmed: boolean().notNull().default(false),
    /** เลขพาสปอร์ต (ต่างชาติ) หรือเลขบัตรประชาชน (ไทย) · บนจอแสดงแค่ 4 ตัวท้าย */
    docNo: text(),
    /** ค่าเทียบหาลูกค้าซ้ำ (core normalizeDocNo / normalizePhone) · API เขียนพร้อมช่องจริง */
    docNoNorm: text(),
    phoneNorm: text(),
    lineId: text(),
    province: text(),
    createdBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('customers_org_idx').on(t.orgId),
    index('customers_room_idx').on(t.orgId, t.hotelRoom),
    index('customers_doc_norm_idx').on(t.orgId, t.docNoNorm),
    index('customers_phone_norm_idx').on(t.orgId, t.phoneNorm),
    check('customers_dnr_reason', sql`not ${t.doNotRent} or ${t.doNotRentReason} is not null`),
    check('customers_kind_check', sql`${t.kind} in ('thai', 'foreign')`),
  ],
);

/**
 * ที่พักที่ลูกค้าพักบ่อย (ช่วง 2a) · ร้านตั้งเอง · เจ้าของเท่านั้นที่แก้
 * คู่ค้า = ติ๊ก "จ่ายภายหลังได้" และ/หรือ "ไม่ต้องมัดจำ" → ค่าเริ่มต้นตอนปล่อยเช่า + กฎรายการเสี่ยง
 */
export const accommodations = pgTable(
  'accommodations',
  {
    id: id(),
    orgId: orgId(),
    name: text().notNull(),
    payLater: boolean().notNull().default(false),
    noDeposit: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    /** ที่พักที่ระบบสร้างจากข้อมูลเดิม (เลขห้องของลูกค้า) · ใช้กับคำขอจากเครื่องรุ่นเก่า · แอปตั้ง/แก้ช่องนี้ไม่ได้ (สิทธิ์รายคอลัมน์) */
    isLegacy: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('accommodations_one_legacy').on(t.orgId).where(sql`${t.isLegacy}`),
    uniqueIndex('accommodations_org_name_key').on(t.orgId, sql`lower(btrim(${t.name}))`),
    check('accommodations_name_len', sql`char_length(btrim(${t.name})) between 1 and 80`),
  ],
);

/**
 * เหตุผลจ่ายภายหลัง (ช่วง 2b · แทนคำ "จ่ายตอนเช็คเอาท์" บนจอ · ค่าในฐานข้อมูล at_checkout คงเดิม)
 * รายการของร้าน เรียงได้ ซ่อนได้ · "อื่นๆ" ไม่อยู่ในตาราง (กรอกเอง → rentals.pay_later_reason_text)
 * partner_default = เลือกให้เองเมื่อพักที่พักคู่ค้าที่จ่ายภายหลังได้
 */
export const payLaterReasons = pgTable(
  'pay_later_reasons',
  {
    id: id(),
    orgId: orgId(),
    label: text().notNull(),
    sortOrder: integer().notNull().default(0),
    hidden: boolean().notNull().default(false),
    partnerDefault: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('pay_later_reasons_org_label_key').on(t.orgId, sql`lower(btrim(${t.label}))`),
    uniqueIndex('pay_later_reasons_one_partner_default').on(t.orgId).where(sql`${t.partnerDefault}`),
    check('pay_later_reasons_label_len', sql`char_length(btrim(${t.label})) between 1 and 80`),
  ],
);

/**
 * เหตุผลแบบรายการ 8 ชนิด (ADR 0004 ขั้น 4 · mock "ReasonsSlots") · ร้านละชุด (ชุดตั้งต้นจากระบบ · เจ้าของเพิ่ม/ซ่อน · ไม่มีลบ)
 * จุดที่ใช้ส่ง reasonId (+ รายละเอียด) · ข้อความที่เก็บในตารางเดิมยังเป็นข้อความ · ประวัติเก็บ reasonId ไว้นับว่าอะไรเกิดบ่อย
 */
export const REASON_KINDS = ['rental_cancel', 'bill_void', 'refund', 'late_fee', 'discount', 'stock_adjust', 'shift_mismatch', 'shift_reopen'] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];
export const reasonOptions = pgTable(
  'reason_options',
  {
    id: id(),
    orgId: orgId(),
    kind: text().notNull(),
    label: text().notNull(),
    sortOrder: integer().notNull().default(0),
    hidden: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('reason_options_org_kind_label_key').on(t.orgId, t.kind, sql`lower(btrim(${t.label}))`),
    check('reason_options_kind_check', sql`${t.kind} in ('rental_cancel', 'bill_void', 'refund', 'late_fee', 'discount', 'stock_adjust', 'shift_mismatch', 'shift_reopen')`),
    check('reason_options_label_len', sql`char_length(btrim(${t.label})) between 1 and 80`),
  ],
);

/** ช่องลิ้นชักเก็บพาสปอร์ต (ADR 0004 ขั้น 4) · เจ้าของตั้ง · ตอนปล่อยเช่าเลือกจากช่องที่ว่าง · ร้านที่ยังไม่ตั้ง = พิมพ์เหมือนเดิม */
export const drawerSlots = pgTable(
  'drawer_slots',
  {
    id: id(),
    orgId: orgId(),
    label: text().notNull(),
    sortOrder: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('drawer_slots_org_label_key').on(t.orgId, sql`upper(${t.label})`),
    check('drawer_slots_label_format', sql`${t.label} ~ '^[A-Z0-9-]{1,12}$'`),
  ],
);

/** สัญญาเช่า 1 ใบ · id สร้างจากเครื่องได้ (uuidv7) เพื่อให้ส่งซ้ำตอนเน็ตหลุดแล้วไม่เกิดสัญญาซ้อน */
export const rentals = pgTable(
  'rentals',
  {
    id: uuid().primaryKey(),
    orgId: orgId(),
    branchId: uuid().references(() => branches.id),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    status: text().notNull().default('active'),
    channel: text().notNull().default('walk_in'),
    startAt: timestamp({ withTimezone: true }).notNull(),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    returnedAt: timestamp({ withTimezone: true }),
    paymentMode: text().notNull().default('at_checkout'),
    deposit: money(),
    notes: text(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    returnedBy: uuid().references(() => users.id),
    signedAt: timestamp({ withTimezone: true }),
    signerName: text(),
    bookingId: uuid(),
    /**
     * มัดจำ (ADR 0002): passport = ร้านยึดพาสปอร์ต (เลข ชื่อ ช่องลิ้นชัก) · cash = เงินสด (ยอดอยู่ใน deposit) · none
     * คืนมัดจำ/พาสปอร์ตแล้ว = deposit_returned_at · ใครคืน = deposit_returned_by
     */
    depositMethod: text().notNull().default('none'),
    passportNo: text(),
    passportName: text(),
    drawerSlot: text(),
    depositReturnedAt: timestamp({ withTimezone: true }),
    depositReturnedBy: uuid().references(() => users.id),
    /** กดปล่อยรถออกจริง (รูปครบทุกมุมแล้ว) · นับค่าบริการระบบที่จุดนี้ · null = ยังไม่ออกจากร้าน */
    releasedAt: timestamp({ withTimezone: true }),
    releasedBy: uuid().references(() => users.id),
    /**
     * ที่พักของสัญญานี้ (ช่วง 2a) · เก็บติดสัญญา ไม่เปลี่ยนตามทีหลัง
     * stay_accommodation_id = เลือกจากรายการของร้าน · stay_name = ชื่อ ณ ตอนปล่อย (จากรายการ หรือพิมพ์เอง)
     * stay_partner = สิทธิ์คู่ค้า ณ ตอนปล่อย ({payLater,noDeposit}) · null = ไม่ใช่คู่ค้า
     */
    stayAccommodationId: uuid().references((): AnyPgColumn => accommodations.id),
    stayName: text(),
    stayRoom: text(),
    stayCheckoutDate: date({ mode: 'string' }),
    stayPayLater: boolean(),
    stayNoDeposit: boolean(),
    /** สัญญานี้บันทึกที่พักแล้ว (ระบุหรือไม่ระบุก็ตาม) · false = สัญญาก่อนช่วง 2a ใช้ห้อง/เช็คเอาท์ของลูกค้าแบบเดิม */
    stayRecorded: boolean().notNull().default(false),
    /** เหตุผลจ่ายภายหลัง (ช่วง 2b) · จากรายการ หรือ "อื่นๆ" กรอกเอง */
    payLaterReasonId: uuid().references((): AnyPgColumn => payLaterReasons.id),
    payLaterReasonText: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('rentals_org_status_idx').on(t.orgId, t.status, t.dueAt),
    index('rentals_stay_checkout_idx').on(t.orgId, t.stayCheckoutDate),
    check('rentals_stay_partner_check', sql`(${t.stayPayLater} is null) = (${t.stayNoDeposit} is null) and (${t.stayPayLater} is null or ${t.stayAccommodationId} is not null)`),
    check('rentals_pay_later_reason_check', sql`(${t.payLaterReasonId} is null or ${t.payLaterReasonText} is null) and (${t.paymentMode} = 'at_checkout' or (${t.payLaterReasonId} is null and ${t.payLaterReasonText} is null))`),
    index('rentals_customer_idx').on(t.customerId),
    // ช่องลิ้นชัก 1 ช่องเก็บพาสปอร์ตที่ยังไม่คืนได้ 1 เล่ม
    uniqueIndex('rentals_drawer_slot_held')
      .on(t.orgId, sql`upper(${t.drawerSlot})`)
      .where(sql`${t.depositMethod} = 'passport' and ${t.depositReturnedAt} is null`),
    check('rentals_deposit_method_check', sql`${t.depositMethod} in ('passport', 'cash', 'none')`),
    check(
      'rentals_deposit_detail_check',
      sql`(${t.depositMethod} <> 'passport' or (${t.passportNo} is not null and ${t.passportName} is not null and ${t.drawerSlot} is not null))
        and (${t.depositMethod} <> 'cash' or coalesce(${t.deposit}, 0) > 0)`,
    ),
    check('rentals_deposit_returned_check', sql`(${t.depositReturnedAt} is null) = (${t.depositReturnedBy} is null)`),
    check('rentals_released_check', sql`(${t.releasedAt} is null) = (${t.releasedBy} is null)`),
    check('rentals_status_check', sql`${t.status} in ('active', 'returned', 'cancelled')`),
    check('rentals_channel_check', sql`${t.channel} in ('walk_in', 'hotel', 'booking_page', 'marketplace')`),
    check('rentals_payment_check', sql`${t.paymentMode} in ('at_checkout', 'pay_now')`),
    check('rentals_dates_check', sql`${t.dueAt} > ${t.startAt}`),
  ],
);

/**
 * การต่อเวลาแต่ละครั้ง · request_id มาจากเครื่อง (สร้างครั้งเดียวต่อการกด)
 * ส่งซ้ำเพราะคำตอบหาย = เจอแถวเดิม → ตอบผลเดิม ไม่ต่อซ้ำ (FIX-DAY-05a) · เพิ่มได้อย่างเดียว แก้/ลบไม่ได้
 */
export const rentalExtensions = pgTable(
  'rental_extensions',
  {
    id: id(),
    orgId: orgId(),
    rentalId: uuid()
      .notNull()
      .references(() => rentals.id),
    requestId: uuid().notNull(),
    days: integer().notNull(),
    dueBefore: timestamp({ withTimezone: true }).notNull(),
    dueAfter: timestamp({ withTimezone: true }).notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('rental_extensions_request_key').on(t.orgId, t.requestId),
    index('rental_extensions_rental_idx').on(t.rentalId),
    check('rental_extensions_days_check', sql`${t.days} > 0`),
    check('rental_extensions_due_check', sql`${t.dueAfter} > ${t.dueBefore}`),
  ],
);

/**
 * รหัสคำขอที่ถูกปิด (B1 หลัง Codex review) · เครื่องที่ไม่รู้ผลกด "ไม่รับรายการนี้แล้ว" / "ยกเลิกคำขอนี้"
 * → คำขอเดิม (รับเงิน clientId / ต่อเวลา requestId) ไปถึงทีหลังจะถูกปฏิเสธ request_voided
 * kind 'payment' → target_id = บิล · 'extension' → target_id = สัญญา · เพิ่มอย่างเดียว แก้/ลบไม่ได้
 */
export const requestVoids = pgTable(
  'request_voids',
  {
    id: id(),
    orgId: orgId(),
    kind: text().notNull(),
    requestId: uuid().notNull(),
    targetId: uuid().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('request_voids_request_key').on(t.orgId, t.kind, t.requestId),
    index('request_voids_target_idx').on(t.targetId),
    check('request_voids_kind_check', sql`${t.kind} in ('payment', 'extension')`),
  ],
);

/**
 * ของในสัญญา · ของรายชิ้นอ้าง asset_id · ของนับจำนวนอ้าง variant_id + quantity
 * released_at = เวลาที่ของกลับเข้าร้าน (คืน/ยกเลิก)
 * unique index บังคับว่าของรายชิ้นอยู่ในสัญญาที่ยังไม่คืนได้แค่ใบเดียว · กันปล่อยรถคันเดียวซ้อนกันแม้มีหลายเซิร์ฟเวอร์
 */
export const rentalItems = pgTable(
  'rental_items',
  {
    id: id(),
    orgId: orgId(),
    rentalId: uuid()
      .notNull()
      .references(() => rentals.id, { onDelete: 'cascade' }),
    assetTypeId: uuid()
      .notNull()
      .references(() => assetTypes.id),
    assetId: uuid().references(() => assets.id),
    variantId: uuid().references(() => assetVariants.id),
    quantity: integer().notNull().default(1),
    pricePerDay: money().notNull(),
    releasedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('rental_items_one_active_per_asset').on(t.assetId).where(sql`${t.assetId} is not null and ${t.releasedAt} is null`),
    index('rental_items_rental_idx').on(t.rentalId),
    index('rental_items_asset_idx').on(t.assetId, t.releasedAt),
    index('rental_items_variant_active_idx').on(t.variantId).where(sql`${t.releasedAt} is null`),
    check('rental_items_target_check', sql`(${t.assetId} is not null and ${t.variantId} is null and ${t.quantity} = 1) or (${t.assetId} is null and ${t.variantId} is not null and ${t.quantity} > 0)`),
  ],
);

/**
 * บิล = บัญชีของลูกค้า 1 คนช่วงที่พัก · รวมทุกสัญญาและค่าเพิ่ม (mock 1.07 "หนึ่งบิลต่อหนึ่งห้อง")
 * ลูกค้า 1 คนมีบิลเปิดได้ใบเดียว
 */
export const bills = pgTable(
  'bills',
  {
    id: id(),
    orgId: orgId(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    status: text().notNull().default('open'),
    /** เลขใบเสร็จ ออกตอนจ่ายครบ (รันต่อเนื่องต่อร้าน) */
    receiptNo: text(),
    paidAt: timestamp({ withTimezone: true }),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('bills_one_open_per_customer').on(t.customerId).where(sql`${t.status} = 'open'`),
    uniqueIndex('bills_receipt_key').on(t.orgId, t.receiptNo),
    index('bills_org_status_idx').on(t.orgId, t.status),
    check('bills_status_check', sql`${t.status} in ('open', 'paid', 'void')`),
  ],
);

/** รายการในบิล · เพิ่มได้อย่างเดียว แก้ยอดด้วยการเพิ่มรายการปรับ (ส่วนลดเป็นยอดติดลบ) */
export const billLines = pgTable(
  'bill_lines',
  {
    id: id(),
    orgId: orgId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id, { onDelete: 'cascade' }),
    rentalId: uuid().references(() => rentals.id),
    kind: text().notNull(),
    description: text().notNull(),
    amount: money().notNull(),
    reason: text(),
    /** B10 · รายการยกเลิก (cancel) ที่คืนจากบิลที่จ่ายปิดแล้ว: บิลต้นทางของเงิน (กันคืนเกินเงินที่บิลนั้นรับจริงเมื่อยกเลิกหลายสัญญา) */
    sourceBillId: uuid().references((): AnyPgColumn => bills.id),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('bill_lines_bill_idx').on(t.billId),
    index('bill_lines_rental_idx').on(t.rentalId),
    index('bill_lines_source_bill_idx').on(t.sourceBillId),
    // B10 · หารายการยกเลิกแบบเดิม (ไม่รู้บิลต้นทาง) ของสัญญาเร็ว ๆ (app.bill_credit_used)
    index('bill_lines_legacy_cancel_idx').on(t.rentalId).where(sql`${t.kind} = 'cancel' and ${t.sourceBillId} is null`),
    check('bill_lines_source_check', sql`${t.sourceBillId} is null or (${t.kind} = 'cancel' and ${t.sourceBillId} <> ${t.billId})`),
    // cancel = หักยอดของสัญญาที่ยกเลิก (ไม่ใช่ส่วนลด ไม่นับเพดานส่วนลด · ฐานข้อมูลรับเฉพาะสัญญาที่ยกเลิกแล้ว)
    check('bill_lines_kind_check', sql`${t.kind} in ('rental', 'extension', 'late_fee', 'fuel', 'damage', 'gear', 'discount', 'cancel', 'other')`),
    check('bill_lines_discount_check', sql`(${t.kind} in ('discount', 'cancel')) = (${t.amount} < 0)`),
    check('bill_lines_reason_check', sql`${t.kind} not in ('discount', 'cancel', 'other') or ${t.reason} is not null`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    orgId: orgId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    method: text().notNull(),
    amount: money().notNull(),
    receivedBy: uuid()
      .notNull()
      .references(() => users.id),
    /** id จากเครื่อง · ส่งซ้ำ (โหมดออฟไลน์) แล้วไม่รับเงินซ้ำ */
    clientId: uuid(),
    /** เลขอ้างอิงจากสลิป (โอน/PromptPay) · รหัสอนุมัติ (บัตร) · เงินสด = null · รายการก่อน ADR 0004 ขั้น 5 = null */
    reference: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('payments_bill_idx').on(t.billId),
    index('payments_reference_idx').on(t.orgId, t.method, t.reference).where(sql`${t.reference} is not null`),
    check('payments_reference_format', sql`${t.reference} is null or (${t.method} <> 'cash' and ${t.reference} ~ '^[A-Z0-9]{4,40}$')`),
    uniqueIndex('payments_client_key').on(t.orgId, t.clientId),
    index('payments_org_time_idx').on(t.orgId, t.createdAt),
    check('payments_method_check', sql`${t.method} in ('cash', 'promptpay', 'transfer', 'card')`),
    check('payments_amount_check', sql`${t.amount} > 0`),
  ],
);

/**
 * คืนเงินลูกค้า (Q9) · บิลที่ลูกค้าจ่ายเกิน (เช่น ยกเลิกสัญญาหลังจ่าย) · เพิ่มได้อย่างเดียว
 * เงินสดที่คืนหักจากกะของคนคืน · จำนวนไม่เกินยอดที่ต้องคืน (ตรวจตอนบันทึกหลังล็อกบิล)
 */
export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    orgId: orgId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    method: text().notNull(),
    amount: money().notNull(),
    reason: text().notNull(),
    refundedBy: uuid()
      .notNull()
      .references(() => users.id),
    /** id จากเครื่อง · ส่งซ้ำแล้วไม่คืนซ้ำ */
    clientId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('refunds_bill_idx').on(t.billId),
    uniqueIndex('refunds_client_key').on(t.orgId, t.clientId),
    index('refunds_org_time_idx').on(t.orgId, t.createdAt),
    check('refunds_method_check', sql`${t.method} in ('cash', 'promptpay', 'transfer')`),
    check('refunds_amount_check', sql`${t.amount} > 0`),
    check('refunds_reason_check', sql`char_length(btrim(${t.reason})) between 1 and 500`),
  ],
);

/** ตัวนับเลขเอกสารต่อร้าน (เลขใบเสร็จ) · เพิ่มแบบ atomic ด้วย UPDATE ... RETURNING */
export const orgCounters = pgTable(
  'org_counters',
  {
    orgId: orgId(),
    name: text().notNull(),
    value: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [uniqueIndex('org_counters_key').on(t.orgId, t.name)],
);
