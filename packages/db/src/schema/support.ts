import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { orgs, users } from './tenancy.ts';

/**
 * B8 · ขอความช่วยเหลือ (SUP-01 · PLT-05) + โต้แย้งยอดบิลค่าบริการ (BIL-04 · Q7)
 * org_id + RLS: พนักงานเห็นเรื่องที่ตัวเองเปิด · เจ้าของ/ผู้จัดการเห็นทั้งร้าน
 * ทีมงานอ่าน/ตอบผ่าน platform.support_* เท่านั้น · ไม่มีเรื่องกู้บัญชี (Q1-B ใช้อีเมล ทีมงานไม่อนุมัติแทน)
 */
const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const SUPPORT_TOPICS = ['usage', 'billing', 'account', 'other', 'billing_dispute'] as const;
export const SUPPORT_STATUSES = ['new', 'in_progress', 'waiting_shop', 'answered', 'closed'] as const;

export const supportCases = pgTable(
  'support_cases',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    number: text().notNull().default(sql`'SR-' || lpad(nextval('support_case_seq')::text, 4, '0')`),
    topic: text().notNull(),
    body: text().notNull(),
    status: text().notNull().default('new'),
    openedBy: uuid()
      .notNull()
      .references(() => users.id),
    /** โต้แย้งยอด: บิลค่าบริการ + ยอดที่โต้แย้ง (ไม่นับเป็นค้างจนตัดสิน · Q7) */
    invoiceId: uuid(),
    disputedAmount: bigint({ mode: 'number' }),
    /** ผลการโต้แย้ง: accepted (ปรับยอด) / rejected */
    resolution: text(),
    assigneeOperatorId: uuid(),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('support_cases_number_key').on(t.number),
    index('support_cases_org_idx').on(t.orgId, t.createdAt),
    check('support_cases_topic_check', sql`${t.topic} in ('usage', 'billing', 'account', 'other', 'billing_dispute')`),
    check('support_cases_status_check', sql`${t.status} in ('new', 'in_progress', 'waiting_shop', 'answered', 'closed')`),
    check('support_cases_body_len', sql`char_length(btrim(${t.body})) between 10 and 2000`),
    check(
      'support_cases_dispute_check',
      sql`(${t.topic} = 'billing_dispute') = (${t.invoiceId} is not null and ${t.disputedAmount} is not null and ${t.disputedAmount} > 0)`,
    ),
    check('support_cases_resolution_check', sql`${t.resolution} is null or ${t.resolution} in ('accepted', 'rejected')`),
  ],
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    caseId: uuid()
      .notNull()
      .references(() => supportCases.id, { onDelete: 'cascade' }),
    authorKind: text().notNull(),
    authorUserId: uuid().references(() => users.id),
    authorOperatorId: uuid(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_messages_case_idx').on(t.caseId, t.createdAt),
    check('support_messages_author_check', sql`(${t.authorKind} = 'shop' and ${t.authorUserId} is not null) or (${t.authorKind} = 'operator' and ${t.authorOperatorId} is not null)`),
    check('support_messages_body_len', sql`char_length(btrim(${t.body})) between 1 and 2000`),
  ],
);
