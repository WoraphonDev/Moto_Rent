import { Body, Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import { memberships, orgs, orgSettings, users, withTenant, type Db } from '@rental/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { normalizePhone } from '../p3/public.controller.js';

const money = z.number().int().min(0).max(100_000_000);
/** เบอร์ติดต่อร้าน: ตัวเลข 8–15 หลัก (มี + ช่องว่าง ขีด วงเล็บได้) → เก็บเป็นตัวเลขล้วน · ว่าง/null = ลบ */
const contactPhone = z
  .string()
  .trim()
  .max(25)
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    if (!/^\+?[0-9 ()-]+$/.test(v)) {
      ctx.addIssue({ code: 'custom', message: 'phone_format' });
      return z.NEVER;
    }
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'phone_format' });
      return z.NEVER;
    }
    return n.phone;
  });
/** ลิงก์แผนที่ที่ส่งให้ลูกค้าได้: Google Maps / Apple Maps แบบ https เท่านั้น (กันลิงก์แปลกปลอมในข้อความถึงลูกค้า) · ตรงกับ check ในฐานข้อมูล */
export const MAP_URL_RE = /^https:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}\/|maps\.apple\.com\/)[^\s<>"]*$/;
/** เวลา 'HH:MM' · ว่าง = ไม่ใช้ */
const hhmm = z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'time_format').nullable());
/** ชื่อบัญชี/ID ช่องทางติดต่อ · ว่าง = ไม่แสดง */
const handle = (re: RegExp) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().regex(re, 'handle_format').nullable());
const settingsBody = z
  .object({
    lateGraceMinutes: z.number().int().min(0).max(1440),
    lateHalfDayUntilMinutes: z.number().int().min(0).max(1440),
    maxRentalDays: z.number().int().min(1).max(365).nullable(),
    depositNonGuest: money.nullable(),
    staffDiscountCap: money,
    docRetentionDays: z.number().int().min(1).max(3650),
    idleLockMinutes: z.number().int().min(1).max(240),
    /** เปิดหน้าจองออนไลน์ของร้าน (ร้านใหม่ปิดไว้ก่อน) */
    publicBookingEnabled: z.boolean(),
    /** ช่องทางติดต่อที่ลูกค้าเห็นบนหน้า QR */
    contactWhatsapp: contactPhone,
    contactPhone: contactPhone,
    /** ช่วง 2c · ค่าว่าง/null = ไม่ใช้ */
    openTime: hhmm,
    closeTime: hhmm,
    cashDrawerCap: money.min(1).nullable(),
    expiryWarnDays: z.number().int().min(0).max(365),
    contactLine: handle(/^@?[A-Za-z0-9._-]{2,40}$/),
    contactMessenger: handle(/^[A-Za-z0-9.]{3,60}$/),
    contactInstagram: z.preprocess((v) => (typeof v === 'string' ? v.trim().replace(/^@/, '') : v), handle(/^[A-Za-z0-9._]{1,30}$/)),
    /** ปุ่มด่วนในแชต "ตำแหน่งร้าน" · ว่าง = ไม่มีปุ่ม */
    shopAddress: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().min(3).max(200).nullable()),
    mapUrl: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(300).regex(MAP_URL_RE, 'map_url_format').nullable()),
  })
  .partial();
const orgBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  timezone: z
    .string()
    .trim()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'timezone_invalid')
    .optional(),
});
const limitBody = z.object({ limit: money.nullable() });

/** ตั้งค่าร้าน: กฎ · ข้อมูลร้าน · เพดานส่วนลดรายคน (mock 2.03 / 2.W4) */
@Controller('v1')
@UseGuards(SessionGuard)
export class SettingsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('settings')
  async get(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const [base] = await tx.select().from(orgSettings).where(eq(orgSettings.orgId, a.orgId));
      const s = base ? { ...base, publicBookingEnabled: await bookingEnabled(tx, a.orgId) } : base;
      const [o] = await tx.select({ id: orgs.id, name: orgs.name, slug: orgs.slug, timezone: orgs.timezone, currency: orgs.currency }).from(orgs).where(eq(orgs.id, a.orgId));
      const staff =
        a.role === 'owner' || a.role === 'manager'
          ? await tx
              .select({ userId: users.id, displayName: users.displayName, username: users.username, role: memberships.role, discountLimit: memberships.discountLimit })
              .from(memberships)
              .innerJoin(users, eq(users.id, memberships.userId))
              .where(and(eq(memberships.orgId, a.orgId), eq(memberships.status, 'active')))
              .orderBy(memberships.createdAt)
          : [];
      return { settings: s, org: o, staff };
    });
  }

  @Patch('settings')
  @Roles('owner')
  async patch(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(settingsBody, body);
    if (!Object.keys(input).length) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(orgSettings).where(eq(orgSettings.orgId, a.orgId));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const grace = input.lateGraceMinutes ?? before.lateGraceMinutes;
        const half = input.lateHalfDayUntilMinutes ?? before.lateHalfDayUntilMinutes;
        if (half < grace) throw new AppError(HttpStatus.BAD_REQUEST, 'half_day_before_grace');
        // เวลาเปิด–ปิดต้องมีคู่กัน (ตั้งทั้งคู่ หรือว่างทั้งคู่)
        const open = input.openTime !== undefined ? input.openTime : before.openTime;
        const close = input.closeTime !== undefined ? input.closeTime : before.closeTime;
        if ((open === null) !== (close === null)) throw new AppError(HttpStatus.BAD_REQUEST, 'hours_pair_required');
        if (open !== null && open === close) throw new AppError(HttpStatus.BAD_REQUEST, 'hours_same');
        // คอลัมน์ public_booking_enabled เพิ่มด้วย SQL (migration 0009) จึงอัปเดตแยก
        const { publicBookingEnabled, ...cols } = input;
        const bookingBefore = await bookingEnabled(tx, a.orgId);
        const [updated] = await tx.update(orgSettings).set({ ...cols, updatedAt: new Date() }).where(eq(orgSettings.orgId, a.orgId)).returning();
        if (publicBookingEnabled !== undefined) {
          await tx.execute(sql`update org_settings set public_booking_enabled = ${publicBookingEnabled} where org_id = ${a.orgId}`);
        }
        const row = { ...updated!, publicBookingEnabled: await bookingEnabled(tx, a.orgId) };
        const changed = Object.fromEntries(
          Object.keys(input).map((k) => [k, k === 'publicBookingEnabled' ? bookingBefore : (before as Record<string, unknown>)[k]]),
        );
        await audit(tx, a, {
          action: 'settings.updated',
          entityType: 'org_settings',
          entityId: a.orgId,
          before: changed,
          after: input,
          // เพิ่มเพดานส่วนลด = ให้พนักงานลดได้มากขึ้น · เจ้าของควรเห็นชัดในประวัติ
          risk: input.staffDiscountCap !== undefined && input.staffDiscountCap > before.staffDiscountCap ? 'risky' : 'normal',
        });
        return row;
      }),
    );
  }

  @Patch('orgs/current')
  @Roles('owner')
  async org(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(orgBody, body);
    if (!Object.keys(input).length) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select({ name: orgs.name, timezone: orgs.timezone }).from(orgs).where(eq(orgs.id, a.orgId));
        const [row] = await tx.update(orgs).set(input).where(eq(orgs.id, a.orgId)).returning({ id: orgs.id, name: orgs.name, timezone: orgs.timezone, slug: orgs.slug });
        await audit(tx, a, { action: 'org.updated', entityType: 'org', entityId: a.orgId, before, after: input });
        return row;
      }),
    );
  }

  @Patch('members/:userId/discount-limit')
  @Roles('owner')
  async discountLimit(@Auth() a: AuthCtx, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) {
    const { limit } = parse(limitBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [m] = await tx
          .select({ limit: memberships.discountLimit, role: memberships.role })
          .from(memberships)
          .where(and(eq(memberships.orgId, a.orgId), eq(memberships.userId, userId), eq(memberships.status, 'active')));
        if (!m) throw new AppError(HttpStatus.NOT_FOUND, 'member_not_found');
        await tx
          .update(memberships)
          .set({ discountLimit: limit })
          .where(and(eq(memberships.orgId, a.orgId), eq(memberships.userId, userId)));
        await audit(tx, a, {
          action: 'member.discount_limit_changed',
          entityType: 'user',
          entityId: userId,
          before: { discountLimit: m.limit },
          after: { discountLimit: limit },
          risk: limit !== null && (m.limit === null || limit > m.limit) ? 'risky' : 'normal',
        });
        return { userId, discountLimit: limit };
      }),
    );
  }
}

/** สถานะหน้าจองออนไลน์ของร้าน (อ่านใต้ RLS ของร้านนี้) */
async function bookingEnabled(tx: Parameters<Parameters<typeof withTenant>[2]>[0], orgId: string): Promise<boolean> {
  const r = await tx.execute<{ v: boolean }>(sql`select public_booking_enabled as v from org_settings where org_id = ${orgId}`);
  return !!r.rows[0]?.v;
}
