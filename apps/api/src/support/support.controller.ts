import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { supportCases, supportMessages, withTenant, type Db } from '@rental/db';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse, pgError } from '../common/http.js';
import { RateLimiter } from '../common/rate-limit.js';
import { CONFIG, type Config } from '../config.js';
import { DB } from '../infra.js';

const caseBody = z.discriminatedUnion('topic', [
  z.object({ topic: z.enum(['usage', 'billing', 'account', 'other']), body: z.string().trim().min(10).max(2000) }),
  z.object({
    topic: z.literal('billing_dispute'),
    body: z.string().trim().min(10).max(1000),
    invoiceId: z.string().uuid(),
    amount: z.number().int().positive().max(100_000_000),
  }),
]);
const msgBody = z.object({ body: z.string().trim().min(1).max(2000) });

/** Q10 · ช่องทางติดต่อ (หน้าเข้าไม่ได้ / ขอความช่วยเหลือ) · ไม่ต้องเข้าระบบ */
@Controller('v1/support')
export class SupportContactController {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  @Get('contact')
  contact() {
    return { line: this.config.SUPPORT_LINE_ID ?? null, hours: this.config.SUPPORT_HOURS };
  }
}

/**
 * SUP-01 · ขอความช่วยเหลือ (ทุกบทบาท) · BIL-04 โต้แย้งยอดบิลค่าบริการ (เจ้าของ/ผู้จัดการ)
 * พนักงานเห็นเรื่องที่ตัวเองเปิด · เจ้าของ/ผู้จัดการเห็นทั้งร้าน (RLS)
 */
@Controller('v1/support/cases')
@UseGuards(SessionGuard)
export class SupportController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly limiter: RateLimiter,
  ) {}

  @Get()
  async list(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = (
        await tx.execute<{ id: string; number: string; topic: string; status: string; created_at: Date; updated_at: Date; opened_by: string; invoice_id: string | null; disputed_amount: string | null; resolution: string | null; last_from: string | null }>(sql`
          select c.id, c.number, c.topic, c.status, c.created_at, c.updated_at, u.display_name as opened_by, c.invoice_id, c.disputed_amount, c.resolution,
                 (select m.author_kind from support_messages m where m.case_id = c.id order by m.created_at desc limit 1) as last_from
            from support_cases c join users u on u.id = c.opened_by order by c.updated_at desc limit 100`)
      ).rows;
      return {
        rows: rows.map((r) => ({
          id: r.id,
          number: r.number,
          topic: r.topic,
          status: r.status,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          openedBy: r.opened_by,
          invoiceId: r.invoice_id,
          disputedAmount: r.disputed_amount === null ? null : Number(r.disputed_amount),
          resolution: r.resolution,
          lastFrom: r.last_from,
        })),
      };
    });
  }

  @Post()
  async create(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(caseBody, body);
    // โต้แย้งยอดบิลค่าบริการ = เจ้าของเท่านั้น (ผู้จัดการดูบิลได้อย่างเดียว) · ฐานข้อมูลตรวจซ้ำ
    if (input.topic === 'billing_dispute' && a.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
    await this.limiter.hit('support-case', a.userId, 10, 3600);
    try {
      return await withTenant(this.db, a, async (tx) => {
        const [c] = await tx
          .insert(supportCases)
          .values({
            orgId: a.orgId,
            topic: input.topic,
            body: input.body,
            openedBy: a.userId,
            ...(input.topic === 'billing_dispute' ? { invoiceId: input.invoiceId, disputedAmount: input.amount } : {}),
          })
          .returning({ id: supportCases.id, number: supportCases.number });
        await audit(tx, a, { action: input.topic === 'billing_dispute' ? 'support.dispute_opened' : 'support.case_opened', entityType: 'support_case', entityId: c!.id, after: { number: c!.number, topic: input.topic } });
        return { id: c!.id, number: c!.number };
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      const pe = pgError(e);
      if (pe.code === '42501' || (pe.message ?? '').includes('row-level security')) throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
      if ((pe.message ?? '').includes('dispute_over_total')) throw new AppError(HttpStatus.BAD_REQUEST, 'dispute_over_total');
      if ((pe.message ?? '').includes('cross_org_reference')) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      throw e;
    }
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [c] = await tx.select().from(supportCases).where(eq(supportCases.id, id));
      if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const msgs = await tx
        .select({ id: supportMessages.id, authorKind: supportMessages.authorKind, body: supportMessages.body, createdAt: supportMessages.createdAt, authorUserId: supportMessages.authorUserId })
        .from(supportMessages)
        .where(eq(supportMessages.caseId, id))
        .orderBy(asc(supportMessages.createdAt));
      const names = new Map(
        (await tx.execute<{ id: string; display_name: string }>(sql`select id, display_name from users where id in (select author_user_id from support_messages where case_id = ${id} union select ${c.openedBy}::uuid)`)).rows.map((u) => [u.id, u.display_name]),
      );
      return {
        id: c.id,
        number: c.number,
        topic: c.topic,
        status: c.status,
        body: c.body,
        openedBy: names.get(c.openedBy) ?? null,
        invoiceId: c.invoiceId,
        disputedAmount: c.disputedAmount,
        resolution: c.resolution,
        createdAt: c.createdAt,
        closedAt: c.closedAt,
        messages: msgs.map((m) => ({ id: m.id, from: m.authorKind, author: m.authorKind === 'shop' ? (names.get(m.authorUserId ?? '') ?? null) : 'ทีมผู้ให้บริการ', body: m.body, createdAt: m.createdAt })),
      };
    });
  }

  @Post(':id/messages')
  async reply(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { body: text } = parse(msgBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        // ไม่ใช้ FOR UPDATE: นโยบายแก้ไขไม่ครอบเรื่องที่ปิดแล้ว (จะได้ 404 แทน 409) · ข้อความใหม่ของเรื่องที่ปิดถูกกันที่ RLS อีกชั้น
        const [c] = await tx.select({ status: supportCases.status, topic: supportCases.topic }).from(supportCases).where(eq(supportCases.id, id));
        if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (c.status === 'closed') throw new AppError(HttpStatus.CONFLICT, 'case_closed');
        // เรื่องโต้แย้งยอดบิล = ของเจ้าของ (ผู้จัดการดูได้ ตอบ/ปิดแทนไม่ได้) · ฐานข้อมูลตรวจซ้ำ
        if (c.topic === 'billing_dispute' && a.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
        await tx.insert(supportMessages).values({ orgId: a.orgId, caseId: id, authorKind: 'shop', authorUserId: a.userId, body: text });
        await tx.update(supportCases).set({ status: 'in_progress', updatedAt: new Date() }).where(eq(supportCases.id, id));
        return { status: 'in_progress' };
      }),
    );
  }

  @Post(':id/close')
  @HttpCode(200)
  async close(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [c] = await tx.select({ topic: supportCases.topic }).from(supportCases).where(eq(supportCases.id, id));
        if (c?.topic === 'billing_dispute' && a.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
        const r = await tx.update(supportCases).set({ status: 'closed', closedAt: new Date(), updatedAt: new Date() }).where(eq(supportCases.id, id)).returning({ id: supportCases.id });
        if (!r.length) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        await audit(tx, a, { action: 'support.case_closed', entityType: 'support_case', entityId: id });
        return { status: 'closed' };
      }),
    );
  }
}
