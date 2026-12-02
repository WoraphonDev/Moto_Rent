import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { closeNeedsReason } from '@rental/core';
import { cashShifts, orgs, users, withTenant, type Db, type Tx } from '@rental/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { reasonFields, resolveReason } from '../common/reasons.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { emit } from '../rental/billing.js';
import { shiftLedger } from './cash.js';

const money = z.number().int().min(0).max(1_000_000_000);
const openBody = z.object({ openingFloat: money });
const closeBody = z.object({
  countedCash: money,
  /** นับตามแบงก์ (ไม่บังคับ) · เก็บไว้ดูย้อนหลัง */
  countedDetail: z.record(z.string().regex(/^(1000|500|100|50|20|coins)$/), z.number().int().min(0).max(100_000_000)).optional(),
  /** ยอดไม่ตรง: เหตุผลจากรายการ (ADR 0004 ขั้น 4) · note = รายละเอียด / เหตุผลที่พิมพ์เอง */
  reasonId: z.string().uuid().optional(),
  /** รายละเอียด (เลือกเหตุผลแล้ว ≥ 1 ตัว) หรือเหตุผลที่พิมพ์เอง (≥ 2 ตัว · ตรวจใน resolveReason) */
  note: z.string().trim().min(1).max(500).optional(),
  floatLeft: money,
});
const reopenBody = z.object(reasonFields);

/**
 * ปิดยอดเงินสดแยกตามพนักงาน/กะ (ADR 0002 ขั้น 4 · canvas "ปิดยอด")
 * เงินที่ควรมี = เงินทอนตั้งต้น + เงินสดที่รับ + มัดจำเงินสดที่รับ − มัดจำเงินสดที่คืน (ของคนนี้ ในช่วงกะ)
 */
@Controller('v1/shifts')
@UseGuards(SessionGuard)
export class ShiftsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** กะที่เปิดอยู่ของฉัน + รายการเงินเข้า–ออก */
  @Get('current')
  async current(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const [s] = await tx
        .select()
        .from(cashShifts)
        .where(and(eq(cashShifts.orgId, a.orgId), eq(cashShifts.userId, a.userId), isNull(cashShifts.closedAt)));
      if (!s) {
        // เงินทอนที่กะก่อนหน้าทิ้งไว้ (ของร้าน) ใช้เป็นค่าตั้งต้นที่แนะนำ
        const [last] = await tx.select({ floatLeft: cashShifts.floatLeft }).from(cashShifts).where(sql`${cashShifts.closedAt} is not null`).orderBy(desc(cashShifts.closedAt)).limit(1);
        return { shift: null, suggestedFloat: last?.floatLeft ?? 0 };
      }
      return { shift: await this.view(tx, s), suggestedFloat: null };
    });
  }

  @Post()
  async open(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { openingFloat } = parse(openBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [s] = await tx.insert(cashShifts).values({ orgId: a.orgId, userId: a.userId, openingFloat }).returning();
        await audit(tx, a, { action: 'shift.opened', entityType: 'cash_shift', entityId: s!.id, after: { openingFloat } });
        return this.view(tx, s!);
      }),
    );
  }

  /** กะของวันนั้น (เจ้าของ/ผู้จัดการเห็นทุกคน · พนักงานเห็นของตัวเอง) */
  @Get()
  async list(@Auth() a: AuthCtx, @Query('date') date?: string) {
    if (date !== undefined) parse(z.string().date(), date);
    return withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const day = date ? sql`${date}::date` : sql`(now() at time zone ${tz})::date`;
      const rows = await tx
        .select()
        .from(cashShifts)
        .where(
          sql`${cashShifts.openedAt} < ((${day} + 1)::timestamp at time zone ${tz})
            and coalesce(${cashShifts.closedAt}, now()) >= (${day}::timestamp at time zone ${tz})`,
        )
        .orderBy(cashShifts.openedAt);
      return Promise.all(rows.map((s) => this.view(tx, s)));
    });
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => this.view(tx, await this.load(tx, id)));
  }

  /** ส่งปิดยอด · ยอดไม่ตรงต้องมีเหตุผล · ส่งแล้วแก้ไม่ได้ ต้องให้เจ้าของเปิดใหม่ */
  @Post(':id/close')
  @HttpCode(200)
  async close(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(closeBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const s = await this.load(tx, id, true);
        if (s.closedAt) throw new AppError(HttpStatus.CONFLICT, 'shift_closed');
        // ปิดกะของคนอื่นได้เฉพาะเจ้าของ/ผู้จัดการ (RLS ซ่อนกะของคนอื่นจากพนักงานอยู่แล้ว)
        if (s.userId !== a.userId && a.role !== 'owner' && a.role !== 'manager') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
        // ล็อกช่วงเวลาไว้ที่ now() ของธุรกรรมนี้ แล้วคิดยอดถึงเวลานั้น
        const [{ now }] = (await tx.execute<{ now: Date }>(sql`select now() as now`)).rows as [{ now: Date }];
        const { lines, expected } = await shiftLedger(tx, { ...s, closedAt: new Date(now) });
        const needs = closeNeedsReason(expected, input.countedCash);
        if (needs && !input.note && !input.reasonId) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_required', { expected, counted: input.countedCash });
        const why =
          needs || input.reasonId
            ? await resolveReason(tx, 'shift_mismatch', { reasonId: input.reasonId, reason: input.note }, { required: needs, max: 500 })
            : { text: input.note && input.note.length >= 2 ? input.note : null, reasonId: null };
        const [row] = await tx
          .update(cashShifts)
          .set({
            closedAt: sql`now()`,
            expectedCash: expected,
            countedCash: input.countedCash,
            countedDetail: input.countedDetail ?? null,
            note: why.text,
            floatLeft: input.floatLeft,
          })
          .where(eq(cashShifts.id, id))
          .returning();
        const difference = input.countedCash - expected;
        await audit(tx, a, {
          action: 'shift.closed',
          entityType: 'cash_shift',
          entityId: id,
          after: { expected, counted: input.countedCash, difference, lines: lines.length, floatLeft: input.floatLeft, ...(why.reasonId ? { reasonId: why.reasonId } : {}) },
          reason: why.text,
          risk: difference !== 0 ? 'risky' : 'normal',
        });
        if (difference !== 0) await emit(tx, a, 'owner.alert', { type: 'cash_mismatch', shiftId: id, difference, by: s.userId });
        return this.view(tx, row!);
      }),
    );
  }

  /** เจ้าของเปิดกะที่ปิดแล้วให้นับใหม่ (ยอดเดิมอยู่ในประวัติการใช้งาน) */
  @Post(':id/reopen')
  @HttpCode(200)
  @Roles('owner')
  async reopen(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(reopenBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const s = await this.load(tx, id, true);
        if (!s.closedAt) throw new AppError(HttpStatus.CONFLICT, 'shift_open');
        const { text: reason, reasonId } = await resolveReason(tx, 'shift_reopen', input);
        const [row] = await tx
          .update(cashShifts)
          .set({ closedAt: null, expectedCash: null, countedCash: null, countedDetail: null, floatLeft: null, reopenedAt: sql`now()`, reopenedBy: a.userId, reopenReason: reason })
          .where(eq(cashShifts.id, id))
          .returning();
        await audit(tx, a, {
          action: 'shift.reopened',
          entityType: 'cash_shift',
          entityId: id,
          reason,
          risk: 'risky',
          before: { closedAt: s.closedAt, expected: s.expectedCash, counted: s.countedCash, note: s.note },
          ...(reasonId ? { after: { reasonId } } : {}),
        });
        return this.view(tx, row!);
      }),
    );
  }

  private async load(tx: Tx, id: string, lock = false) {
    const q = tx.select().from(cashShifts).where(eq(cashShifts.id, id));
    const [s] = lock ? await q.for('update') : await q;
    if (!s) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return s;
  }

  private async view(tx: Tx, s: typeof cashShifts.$inferSelect) {
    const { lines, expected } = await shiftLedger(tx, s);
    const [u] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, s.userId));
    // ปิดแล้วใช้ยอดที่บันทึกตอนปิด (ไม่คิดใหม่) · เปิดอยู่คิดถึงตอนนี้
    const exp = s.closedAt ? s.expectedCash! : expected;
    return {
      id: s.id,
      userId: s.userId,
      userName: u?.name ?? '',
      openedAt: s.openedAt,
      openingFloat: s.openingFloat,
      closedAt: s.closedAt,
      expectedCash: exp,
      countedCash: s.countedCash,
      difference: s.countedCash === null ? null : s.countedCash - exp,
      countedDetail: s.countedDetail,
      note: s.note,
      floatLeft: s.floatLeft,
      reopenedAt: s.reopenedAt,
      reopenReason: s.reopenReason,
      lines,
    };
  }
}

export async function tzOf(tx: Tx, orgId: string): Promise<string> {
  const [o] = await tx.select({ tz: orgs.timezone }).from(orgs).where(eq(orgs.id, orgId));
  return o?.tz ?? 'Asia/Bangkok';
}
