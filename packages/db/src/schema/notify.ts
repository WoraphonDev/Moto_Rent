import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { orgs, outboxEvents, users } from './tenancy.ts';

/**
 * B7 · แจ้งเตือนเจ้าของ (Q3-A อนุมัติ 2026-11-23): กล่องแจ้งเตือนในแอป + Web Push ของ PWA
 * ผู้รับ = เจ้าของเสมอ + ผู้จัดการที่เจ้าของเลือก · พนักงานไม่รับ
 * แจ้งหนึ่งเรื่อง = หนึ่งรายการต่อผู้รับ (unique event+user) · ส่งต่อเครื่องครั้งเดียว (unique notification+subscription)
 * ข้อความไม่มีข้อมูลพาสปอร์ต/ลิงก์ที่มี token
 */
const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const orgId = () =>
  uuid()
    .notNull()
    .references(() => orgs.id, { onDelete: 'cascade' });

/** เรื่องที่จะแจ้ง (เปิด/ปิดได้ต่อร้าน) · ไม่มีแถว = เปิดทุกเรื่อง */
export const NOTIFY_KINDS = ['cancel_after_release', 'cash_mismatch', 'fleet_missing', 'morning_count_overdue', 'platform_invoice'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

export const notificationSettings = pgTable('notification_settings', {
  orgId: uuid()
    .primaryKey()
    .references(() => orgs.id, { onDelete: 'cascade' }),
  /** เรื่องที่ปิดไว้ */
  disabledKinds: text().array().notNull().default(sql`'{}'::text[]`),
  updatedBy: uuid().references(() => users.id),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** ผู้จัดการที่เจ้าของเลือกให้รับแจ้งเตือน (เจ้าของรับเสมอ ไม่ต้องมีแถว) */
export const notificationRecipients = pgTable(
  'notification_recipients',
  {
    orgId: orgId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('notification_recipients_key').on(t.orgId, t.userId)],
);

/** เครื่องที่เปิดแจ้งเตือน (Web Push) · ของผู้ใช้คนนั้นในร้านนั้น */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: id(),
    orgId: orgId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    label: text(),
    createdAt: createdAt(),
    disabledAt: timestamp({ withTimezone: true }),
    lastError: text(),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_key').on(t.orgId, t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
    check('push_subscriptions_endpoint_https', sql`${t.endpoint} ~ '^https://'`),
  ],
);

/** กล่องแจ้งเตือนในแอป (NTF-02) · หนึ่งเหตุการณ์ต่อผู้รับ */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    orgId: orgId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventId: uuid()
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    href: text(),
    createdAt: createdAt(),
    readAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('notifications_event_user_key').on(t.eventId, t.userId),
    index('notifications_user_idx').on(t.userId, t.createdAt),
    check('notifications_href_internal', sql`${t.href} is null or ${t.href} ~ '^/[A-Za-z0-9/_?=&.-]*$'`),
  ],
);

/** การส่งออกนอกระบบ (Web Push) ต่อเครื่อง · retry ถอยเวลา 1 → 5 → 30 นาที แล้วหยุด */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: id(),
    orgId: orgId(),
    notificationId: uuid()
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    subscriptionId: uuid()
      .notNull()
      .references(() => pushSubscriptions.id, { onDelete: 'cascade' }),
    channel: text().notNull().default('push'),
    status: text().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastError: text(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    /** ทีมงานกด "ลองส่งใหม่" (PLT-11) */
    retriedManually: boolean().notNull().default(false),
  },
  (t) => [
    uniqueIndex('notification_deliveries_key').on(t.notificationId, t.subscriptionId),
    index('notification_deliveries_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('pending', 'retrying')`),
    check('notification_deliveries_status_check', sql`${t.status} in ('pending', 'retrying', 'sent', 'failed')`),
  ],
);
