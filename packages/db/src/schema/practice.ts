import { sql } from 'drizzle-orm';
import { check, pgTable, timestamp, uniqueIndex, uuid, text } from 'drizzle-orm/pg-core';
import { orgs, users } from './tenancy.ts';

/**
 * โหมดฝึกปล่อยรถ: ใครฝึกขั้นไหนเสร็จ (ครั้งล่าสุด) · ไม่มีข้อมูลสัญญา/เงิน/รูปใดๆ
 * RLS: ทุกคนบันทึกได้เฉพาะของตัวเอง · เห็นของตัวเอง · เจ้าของ/ผู้จัดการเห็นทั้งร้าน
 */
export const practiceSteps = pgTable(
  'practice_steps',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    step: text().notNull(),
    firstDoneAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastDoneAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('practice_steps_user_step_key').on(t.orgId, t.userId, t.step),
    check('practice_steps_step_check', sql`${t.step} in ('scan', 'photos', 'deposit', 'return', 'shift')`),
  ],
);
