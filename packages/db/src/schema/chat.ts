import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers, rentals } from './rental.ts';
import { orgs, users } from './tenancy.ts';

/**
 * ADR 0003 · แชตรวม LINE OA + Messenger (ร้านเชื่อมบัญชีของตัวเอง) + แปลภาษา
 * - token/secret ของร้านเข้ารหัสที่ API (CHANNEL_ENC_KEY) ฐานข้อมูลเห็นแค่ข้อความเข้ารหัส + 4 ตัวท้าย
 * - webhook ไม่มี session: หาการเชื่อมต่อจาก webhook_key (สุ่ม 32 ไบต์) ผ่าน auth.chat_* แล้วตรวจลายเซ็นที่ API
 * - เก็บข้อความ 90 วัน · ผูกสัญญาที่ยังเปิด/มีข้อพิพาท เก็บจนปิดแล้วนับ 90 วัน (app.chat_purge)
 */
const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const orgId = () =>
  uuid()
    .notNull()
    .references(() => orgs.id, { onDelete: 'cascade' });

export const CHAT_PROVIDERS = ['line', 'messenger'] as const;
export type ChatProvider = (typeof CHAT_PROVIDERS)[number];

/** การเชื่อมบัญชีของร้าน · หนึ่งร้านมี LINE ได้ 1 + Messenger ได้ 1 */
export const chatConnections = pgTable(
  'chat_connections',
  {
    id: id(),
    orgId: orgId(),
    provider: text().notNull(),
    status: text().notNull().default('active'),
    /** ชื่อ OA / ชื่อเพจ (จากผู้ให้บริการตอนทดสอบ หรือที่ร้านตั้ง) */
    displayName: text(),
    /** LINE: bot user id (ตรงกับ destination) · Messenger: page id */
    externalId: text(),
    /** LINE: basic ID ของ OA (@xxxx) · ใช้ทำลิงก์/QR เปิดแชตร้านพร้อมข้อความ (ADR 0004 ขั้น 3) */
    basicId: text(),
    /** LINE channel secret / Meta app secret (ตรวจลายเซ็น) */
    secretEnc: text().notNull(),
    /** LINE channel access token / Page access token (ส่งข้อความ) */
    tokenEnc: text().notNull(),
    /** Messenger: verify token สำหรับตอนกด "ยืนยัน" webhook ใน Meta */
    verifyTokenEnc: text(),
    secretLast4: text().notNull(),
    tokenLast4: text().notNull(),
    /** ส่วนท้าย URL ของ webhook · สุ่ม ไม่เดาได้ · ไม่ใช่ id ของแถว */
    webhookKey: text().notNull(),
    lastEventAt: timestamp({ withTimezone: true }),
    lastError: text(),
    createdBy: uuid().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chat_connections_org_provider_key').on(t.orgId, t.provider),
    uniqueIndex('chat_connections_webhook_key').on(t.webhookKey),
    check('chat_connections_provider_check', sql`${t.provider} in ('line', 'messenger')`),
    check('chat_connections_status_check', sql`${t.status} in ('active', 'disabled')`),
    check('chat_connections_webhook_key_format', sql`${t.webhookKey} ~ '^[A-Za-z0-9_-]{40,64}$'`),
    check('chat_connections_basic_id_format', sql`${t.basicId} is null or ${t.basicId} ~ '^@[A-Za-z0-9._-]{2,40}$'`),
  ],
);

/** ค่าตั้งแชตของร้าน · ไม่มีแถว = ค่าเริ่มต้น */
export const chatSettings = pgTable(
  'chat_settings',
  {
    orgId: uuid()
      .primaryKey()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    translateEnabled: boolean().notNull().default(true),
    /** แปลข้อความลูกค้าต่างชาติเป็นไทยทันทีที่เข้า (ไม่ต้องกดปุ่ม "แปล") */
    autoTranslateIncoming: boolean().notNull().default(false),
    translateMonthlyCap: integer().notNull().default(100_000),
    /** โควตาข้อความ push ของ LINE ต่อเดือน (แพ็กเกจฟรี 300) · ร้านที่ซื้อแพ็กเกจแก้เองได้ */
    lineMonthlyQuota: integer().notNull().default(300),
    lineQuotaWarn: boolean().notNull().default(true),
    /** ตอบรับอัตโนมัติทาง LINE (ใช้ reply token = ฟรี ไม่นับโควตา) */
    autoReplyEnabled: boolean().notNull().default(true),
    autoReplyText: text(),
    updatedBy: uuid().references(() => users.id),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chat_settings_cap_check', sql`${t.translateMonthlyCap} between 0 and 2000000`),
    check('chat_settings_quota_check', sql`${t.lineMonthlyQuota} between 0 and 1000000`),
    check('chat_settings_auto_reply_len', sql`${t.autoReplyText} is null or length(${t.autoReplyText}) <= 500`),
  ],
);

/** หนึ่งลูกค้าต่อหนึ่งช่องทาง */
export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: id(),
    orgId: orgId(),
    connectionId: uuid()
      .notNull()
      .references(() => chatConnections.id, { onDelete: 'cascade' }),
    provider: text().notNull(),
    /** LINE userId / Messenger PSID (เฉพาะของบัญชีร้านนี้) */
    externalUserId: text().notNull(),
    displayName: text(),
    customerId: uuid().references(() => customers.id, { onDelete: 'set null' }),
    rentalId: uuid().references(() => rentals.id, { onDelete: 'set null' }),
    /** พนักงานตั้งเอง: thai / foreign · null = ระบบดูจากข้อความ */
    langOverride: text(),
    status: text().notNull().default('open'),
    assignedTo: uuid().references(() => users.id, { onDelete: 'set null' }),
    unreadCount: integer().notNull().default(0),
    lastMessageAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastInboundAt: timestamp({ withTimezone: true }),
    lastPreview: text(),
    /** LINE reply token ล่าสุด (เข้ารหัส · ใช้ได้ครั้งเดียวภายในเวลาสั้น ๆ) */
    replyTokenEnc: text(),
    replyTokenExpiresAt: timestamp({ withTimezone: true }),
    /** ข้อพิพาท: เก็บข้อความต่อจนปิด แล้วนับ 90 วันจากวันที่ปิด */
    disputeOpen: boolean().notNull().default(false),
    disputeClosedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('chat_conversations_user_key').on(t.connectionId, t.externalUserId),
    index('chat_conversations_org_last_idx').on(t.orgId, t.lastMessageAt),
    index('chat_conversations_rental_idx').on(t.rentalId),
    index('chat_conversations_customer_idx').on(t.customerId),
    check('chat_conversations_provider_check', sql`${t.provider} in ('line', 'messenger')`),
    check('chat_conversations_status_check', sql`${t.status} in ('open', 'done')`),
    check('chat_conversations_lang_check', sql`${t.langOverride} is null or ${t.langOverride} in ('thai', 'foreign')`),
    check('chat_conversations_unread_check', sql`${t.unreadCount} >= 0`),
  ],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: id(),
    orgId: orgId(),
    conversationId: uuid()
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    /** in = ลูกค้า · out = ร้าน · auto = ตอบรับอัตโนมัติ */
    direction: text().notNull(),
    kind: text().notNull().default('text'),
    body: text().notNull(),
    /** ภาษาที่ส่งจริง (out) */
    lang: text(),
    /** out: ข้อความไทยที่พนักงานพิมพ์ก่อนแปล */
    originalText: text(),
    /** in: คำแปลไทย (แปลครั้งเดียว เก็บคู่ข้อความ ลบพร้อมกัน) */
    translatedText: text(),
    /** id ของข้อความฝั่งผู้ให้บริการ (กันข้อความซ้ำจาก webhook ที่ส่งซ้ำ) */
    externalId: text(),
    /** id ที่เครื่องสร้างตอนกดส่ง (กดซ้ำ/เน็ตหลุด = ไม่ส่งซ้ำ) */
    clientId: uuid(),
    sentBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** reply = ฟรี (LINE) · push = นับโควตา (LINE) · send = Messenger */
    via: text(),
    status: text().notNull().default('received'),
    errorCode: text(),
    /** out รูป: ไฟล์ใน media (kind chat_image) + hash ของ token ลิงก์สาธารณะที่ LINE/Meta ดึงรูป (migration 0081) */
    mediaId: uuid(),
    mediaTokenHash: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('chat_messages_conv_idx').on(t.conversationId, t.createdAt),
    index('chat_messages_org_created_idx').on(t.orgId, t.createdAt),
    uniqueIndex('chat_messages_external_key').on(t.conversationId, t.externalId).where(sql`${t.externalId} is not null`),
    uniqueIndex('chat_messages_client_key').on(t.conversationId, t.clientId).where(sql`${t.clientId} is not null`),
    check('chat_messages_direction_check', sql`${t.direction} in ('in', 'out', 'auto')`),
    check('chat_messages_kind_check', sql`${t.kind} in ('text', 'image', 'sticker', 'other')`),
    check('chat_messages_status_check', sql`${t.status} in ('received', 'sending', 'sent', 'failed')`),
    check('chat_messages_lang_check', sql`${t.lang} is null or ${t.lang} in ('th', 'en')`),
    check('chat_messages_via_check', sql`${t.via} is null or ${t.via} in ('reply', 'push', 'send')`),
    check('chat_messages_body_len', sql`length(${t.body}) <= 5000`),
  ],
);

/** ยอดใช้ต่อเดือน (เวลาร้าน) · เพิ่ม/คืนผ่าน app.chat_usage_* เท่านั้น */
export const chatUsage = pgTable(
  'chat_usage',
  {
    orgId: orgId(),
    /** YYYY-MM ตามเวลาร้าน */
    month: text().notNull(),
    linePush: integer().notNull().default(0),
    translateChars: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.month] }),
    check('chat_usage_month_format', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check('chat_usage_nonneg', sql`${t.linePush} >= 0 and ${t.translateChars} >= 0`),
  ],
);
