import { Body, Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { REASON_KINDS, drawerSlots, reasonOptions, rentals, customers, withTenant, type Db } from '@rental/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';

const kind = z.enum(REASON_KINDS);
const label = z.string().trim().min(1).max(80);
const addReason = z.object({ kind, label });
const patchReason = z.object({ label: label.optional(), hidden: z.boolean().optional(), sortOrder: z.number().int().min(0).max(1000).optional() });
const slotLabel = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]{1,12}$/));
const addSlots = z.union([
  z.object({ label: slotLabel }),
  /** เพิ่มเป็นชุด เช่น A1–A20 */
  z.object({ prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{0,3}$/), from: z.number().int().min(0).max(999), to: z.number().int().min(0).max(999) }),
]);
const patchSlot = z.object({ active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(10000).optional() });

/**
 * ADR 0004 ขั้น 4 (mock "ReasonsSlots")
 * - เหตุผลแบบรายการ 8 ชนิด: ทุกคนในร้านอ่าน · เจ้าของเพิ่ม/แก้/ซ่อน (ไม่มีลบ) · เจ้าของ/ผู้จัดการเห็นจำนวนครั้งที่ใช้ 30 วัน
 * - ช่องลิ้นชักพาสปอร์ต: ทุกคนอ่าน (พร้อมช่องที่มีพาสปอร์ตอยู่) · เจ้าของเพิ่ม (ทีละช่อง/เป็นชุด) · ปิดช่องที่มีพาสปอร์ตอยู่ไม่ได้
 */
@Controller('v1')
@UseGuards(SessionGuard)
export class ReasonsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('reasons')
  async reasons(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = await tx.select().from(reasonOptions).orderBy(asc(reasonOptions.kind), asc(reasonOptions.sortOrder), asc(reasonOptions.createdAt));
      const usage =
        a.role === 'owner' || a.role === 'manager'
          ? new Map((await tx.execute<{ reason_id: string; uses: number }>(sql`select * from app.reason_usage(30)`)).rows.map((u) => [u.reason_id, u.uses]))
          : null;
      return rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label, sortOrder: r.sortOrder, hidden: r.hidden, uses30d: usage ? (usage.get(r.id) ?? 0) : null }));
    });
  }

  @Post('reasons')
  @Roles('owner')
  async addReason(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(addReason, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from reason_options where kind = ${input.kind}`)).rows as [{ next: number }];
        const [row] = await tx.insert(reasonOptions).values({ orgId: a.orgId, kind: input.kind, label: input.label, sortOrder: next }).returning();
        await audit(tx, a, { action: 'reason_option.created', entityType: 'reason_option', entityId: row!.id, after: { kind: input.kind, label: input.label } });
        return row;
      }),
    );
  }

  @Patch('reasons/:id')
  @Roles('owner')
  async patchReason(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(patchReason, body);
    if (!Object.keys(input).length) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(reasonOptions).where(eq(reasonOptions.id, id)).for('update');
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const [row] = await tx.update(reasonOptions).set(input).where(eq(reasonOptions.id, id)).returning();
        await audit(tx, a, {
          action: 'reason_option.updated',
          entityType: 'reason_option',
          entityId: id,
          before: Object.fromEntries(Object.keys(input).map((k) => [k, (before as Record<string, unknown>)[k]])),
          after: input,
        });
        return row;
      }),
    );
  }

  @Get('drawer-slots')
  async slots(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const slots = await tx.select().from(drawerSlots).orderBy(asc(drawerSlots.sortOrder), asc(drawerSlots.label));
      // พาสปอร์ตที่ร้านถืออยู่ (ยังไม่คืน) · ช่องที่พิมพ์ไว้ก่อนมีรายการก็ขึ้น (ไม่ตรงช่องใด = legacy)
      const held = await tx
        .select({ slot: sql<string>`upper(${rentals.drawerSlot})`, rentalId: rentals.id, customerName: customers.fullName })
        .from(rentals)
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(and(eq(rentals.depositMethod, 'passport'), isNull(rentals.depositReturnedAt)));
      return { slots: slots.map((s) => ({ id: s.id, label: s.label, active: s.active, sortOrder: s.sortOrder })), held };
    });
  }

  @Post('drawer-slots')
  @Roles('owner')
  async addSlots(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(addSlots, body);
    let labels: string[];
    if ('label' in input) labels = [input.label];
    else {
      if (input.to < input.from || input.to - input.from >= 100) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
      labels = Array.from({ length: input.to - input.from + 1 }, (_, i) => `${input.prefix}${input.from + i}`);
    }
    return withTenant(this.db, a, async (tx) => {
      const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from drawer_slots`)).rows as [{ next: number }];
      const rows = await tx
        .insert(drawerSlots)
        .values(labels.map((l, i) => ({ orgId: a.orgId, label: l, sortOrder: next + i })))
        .onConflictDoNothing()
        .returning();
      if (rows.length) await audit(tx, a, { action: 'drawer_slot.created', entityType: 'drawer_slot', entityId: rows[0]!.id, after: { labels: rows.map((r) => r.label) } });
      return { added: rows.map((r) => r.label), skipped: labels.length - rows.length };
    });
  }

  @Patch('drawer-slots/:id')
  @Roles('owner')
  async patchSlot(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(patchSlot, body);
    if (!Object.keys(input).length) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return withTenant(this.db, a, async (tx) => {
      const [before] = await tx.select().from(drawerSlots).where(eq(drawerSlots.id, id)).for('update');
      if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      if (input.active === false) {
        // ล็อกเดียวกับตอนปล่อยเช่าใส่พาสปอร์ตลงช่องนี้ (rentals.controller)
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`drawer-slot:${a.orgId}:${before.label}`}, 0))`);
        const [held] = await tx
          .select({ id: rentals.id })
          .from(rentals)
          .where(and(eq(rentals.depositMethod, 'passport'), isNull(rentals.depositReturnedAt), sql`upper(${rentals.drawerSlot}) = ${before.label}`))
          .limit(1);
        if (held) throw new AppError(HttpStatus.CONFLICT, 'slot_in_use');
      }
      const [row] = await tx.update(drawerSlots).set(input).where(eq(drawerSlots.id, id)).returning();
      await audit(tx, a, { action: 'drawer_slot.updated', entityType: 'drawer_slot', entityId: id, before: { active: before.active, sortOrder: before.sortOrder }, after: input });
      return row;
    });
  }
}
