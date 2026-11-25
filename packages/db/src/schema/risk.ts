import { sql } from 'drizzle-orm';
import { boolean, check, date, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orgs, users } from './tenancy.ts';

/**
 * รายงานความเสี่ยง (หน้าตาใหม่ ช่วง 2d) · เจ้าของเท่านั้น (มีข้อมูลรายพนักงาน · ไม่เพิ่มสิทธิ์ผู้จัดการ)
 * - risk_settings: เกณฑ์ที่เจ้าของแก้ + เปิด/ปิดเรื่อง · ไม่มีแถว = ใช้ค่าตั้งต้นใน core (RISK_RULES)
 * - risk_reviews: "ตรวจแล้ว" ต่อเรื่องต่อเดือน (ใคร เมื่อไร) · รายการใหม่หลังเวลานี้ = ยังไม่ได้ตรวจ
 */
export const riskSettings = pgTable(
  'risk_settings',
  {
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    ruleId: text().notNull(),
    enabled: boolean().notNull().default(true),
    params: jsonb().notNull().default(sql`'{}'::jsonb`),
    updatedBy: uuid().references(() => users.id),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.ruleId] }), check('risk_settings_params_object', sql`jsonb_typeof(${t.params}) = 'object'`)],
);

export const riskReviews = pgTable(
  'risk_reviews',
  {
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: 'cascade' }),
    ruleId: text().notNull(),
    /** วันแรกของเดือน (ตามเวลาร้าน) */
    month: date({ mode: 'string' }).notNull(),
    reviewedBy: uuid()
      .notNull()
      .references(() => users.id),
    reviewedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** รายการที่เห็นตอนกดตรวจ { คีย์รายการ: ยอด } · มีคีย์ใหม่หรือยอดเพิ่ม = ต้องดูอีกครั้ง (null = แถวเก่า ใช้เทียบเวลา) */
    seen: jsonb().$type<Record<string, number>>(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.ruleId, t.month] }), check('risk_reviews_month_first', sql`extract(day from ${t.month}) = 1`)],
);
