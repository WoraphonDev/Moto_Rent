import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { orgs, users } from './tenancy.ts';

/**
 * B9 · AUTH-08c · หลักฐานการยินยอม (Q8): เลขฉบับ · เวลา · ผู้ใช้
 * บันทึกในธุรกรรมเดียวกับการสร้างร้าน (auth.create_org 9 ช่อง) · แอปอ่านได้เฉพาะเจ้าของร้านตัวเอง แก้/ลบไม่ได้
 */
export const consents = pgTable(
  'consents',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    document: text().notNull(),
    version: text().notNull(),
    acceptedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('consents_document_check', sql`${t.document} in ('terms', 'privacy')`),
    check('consents_version_check', sql`length(${t.version}) between 1 and 40`),
    uniqueIndex('consents_user_doc_version').on(t.userId, t.document, t.version),
    index('consents_org').on(t.orgId),
  ],
);
