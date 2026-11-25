import { Body, Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { accommodations, payLaterReasons, withTenant, type Db, type Tx } from '@rental/db';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';

const name = z.string().trim().min(1).max(80);
const accBody = z.object({ name, payLater: z.boolean().default(false), noDeposit: z.boolean().default(false), sortOrder: z.number().int().min(0).max(9999).optional() });
const accPatch = z.object({ name: name.optional(), payLater: z.boolean().optional(), noDeposit: z.boolean().optional(), active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(9999).optional() });
const reasonBody = z.object({ label: name, sortOrder: z.number().int().min(0).max(9999).optional(), partnerDefault: z.boolean().optional() });
const reasonPatch = z.object({ label: name.optional(), sortOrder: z.number().int().min(0).max(9999).optional(), hidden: z.boolean().optional(), partnerDefault: z.boolean().optional() });

const pickAcc = (r: typeof accommodations.$inferSelect) => ({ name: r.name, payLater: r.payLater, noDeposit: r.noDeposit, active: r.active, sortOrder: r.sortOrder });
const pickReason = (r: typeof payLaterReasons.$inferSelect) => ({ label: r.label, sortOrder: r.sortOrder, hidden: r.hidden, partnerDefault: r.partnerDefault });

/**
 * ที่พักคู่ค้า + เหตุผลจ่ายภายหลัง (หน้าตาใหม่ ช่วง 2a/2b)
 * ทุกคนในร้านอ่านได้ (เลือกตอนปล่อยเช่า) · เพิ่ม/แก้ = เจ้าของเท่านั้น (RLS บังคับซ้ำ) · ไม่มีลบ ใช้ปิด/ซ่อน · ทุกการแก้เข้าประวัติ
 */
@Controller('v1')
@UseGuards(SessionGuard)
export class StayController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('accommodations')
  async listAcc(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, (tx) => tx.select().from(accommodations).orderBy(asc(accommodations.sortOrder), asc(accommodations.name)));
  }

  @Post('accommodations')
  @Roles('owner')
  async createAcc(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(accBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [row] = await tx.insert(accommodations).values({ orgId: a.orgId, ...input }).returning();
        await audit(tx, a, { action: 'accommodation.created', entityType: 'accommodation', entityId: row!.id, after: pickAcc(row!) });
        return row;
      }),
    );
  }

  @Patch('accommodations/:id')
  @Roles('owner')
  async patchAcc(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(accPatch, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(accommodations).where(eq(accommodations.id, id)).for('update');
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const [row] = await tx.update(accommodations).set(input).where(eq(accommodations.id, id)).returning();
        // สิทธิ์คู่ค้าเปลี่ยน = เงื่อนไขเงินของสัญญาใหม่เปลี่ยน (สัญญาเดิมไม่เปลี่ยน) · เจ้าของควรเห็น
        const termsChanged = before.payLater !== row!.payLater || before.noDeposit !== row!.noDeposit;
        await audit(tx, a, { action: 'accommodation.updated', entityType: 'accommodation', entityId: id, before: pickAcc(before), after: pickAcc(row!), risk: termsChanged ? 'risky' : 'normal' });
        return row;
      }),
    );
  }

  /** ค่าตั้งต้นของคู่ค้ามีได้ข้อเดียว · ข้อเดิมที่ถูกเอาออกก็เข้าประวัติด้วย */
  private async clearPartnerDefault(tx: Tx, a: AuthCtx, keepId: string | null) {
    const cleared = await tx
      .update(payLaterReasons)
      .set({ partnerDefault: false })
      .where(keepId ? sql`${payLaterReasons.partnerDefault} and ${payLaterReasons.id} <> ${keepId}` : sql`${payLaterReasons.partnerDefault}`)
      .returning();
    for (const r of cleared) {
      await audit(tx, a, { action: 'pay_later_reason.updated', entityType: 'pay_later_reason', entityId: r.id, before: { ...pickReason(r), partnerDefault: true }, after: pickReason(r) });
    }
  }

  @Get('pay-later-reasons')
  async listReasons(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, (tx) => tx.select().from(payLaterReasons).orderBy(asc(payLaterReasons.sortOrder), asc(payLaterReasons.label)));
  }

  @Post('pay-later-reasons')
  @Roles('owner')
  async createReason(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(reasonBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        if (input.partnerDefault) await this.clearPartnerDefault(tx, a, null);
        const sortOrder = input.sortOrder ?? (await tx.execute<{ n: number }>(sql`select coalesce(max(sort_order), 0) + 1 as n from pay_later_reasons`)).rows[0]!.n;
        const [row] = await tx.insert(payLaterReasons).values({ orgId: a.orgId, label: input.label, sortOrder, partnerDefault: input.partnerDefault ?? false }).returning();
        await audit(tx, a, { action: 'pay_later_reason.created', entityType: 'pay_later_reason', entityId: row!.id, after: pickReason(row!) });
        return row;
      }),
    );
  }

  @Patch('pay-later-reasons/:id')
  @Roles('owner')
  async patchReason(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(reasonPatch, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(payLaterReasons).where(eq(payLaterReasons.id, id)).for('update');
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        // เหตุผลที่ซ่อนเป็นค่าเริ่มต้นของคู่ค้าไม่ได้ · ซ่อนข้อที่เป็นค่าเริ่มต้น = เอาค่าเริ่มต้นออกด้วย (ช่วง 5)
        if (input.partnerDefault && (input.hidden ?? before.hidden)) throw new AppError(HttpStatus.BAD_REQUEST, 'pay_later_reason_hidden');
        const patch = input.hidden ? { ...input, partnerDefault: false } : input;
        if (input.partnerDefault) await this.clearPartnerDefault(tx, a, id);
        const [row] = await tx.update(payLaterReasons).set(patch).where(eq(payLaterReasons.id, id)).returning();
        await audit(tx, a, { action: 'pay_later_reason.updated', entityType: 'pay_later_reason', entityId: id, before: pickReason(before), after: pickReason(row!) });
        return row;
      }),
    );
  }
}
