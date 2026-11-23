import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, parse } from '../common/http.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { hasRole, Ops, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const listQ = z.object({ status: z.enum(['open', 'new', 'in_progress', 'waiting_shop', 'answered', 'closed']).optional() });
const updateBody = z.object({
  body: z.string().trim().max(2000).optional(),
  status: z.enum(['in_progress', 'waiting_shop', 'answered', 'closed']).optional(),
  assignSelf: z.boolean().optional(),
  resolution: z.enum(['accepted', 'rejected']).optional(),
});
const BILLING_TOPICS = ['billing', 'billing_dispute'];

/**
 * PLT-05 · เรื่องช่วยเหลือ (B8) · ผู้ดูแล/ซัพพอร์ตทุกเรื่อง · ออกบิล/ตรวจรับชำระเฉพาะเรื่องบิล
 * ไม่มีเรื่องกู้บัญชี (Q1-B ร้านกู้เองทางอีเมล) · ยอมรับข้อโต้แย้ง = ไปปรับยอดที่หน้าบิล (บรรทัดแยก)
 */
@Controller('v1/ops/support')
@UseGuards(OperatorGuard)
export class OpsSupportController {
  constructor(@Inject(PLATFORM_DB) private readonly pdb: Db | null) {}

  private canSee(o: OpsCtx, topic: string) {
    return hasRole(o, 'admin', 'support') || BILLING_TOPICS.includes(topic);
  }

  @Get()
  async list(@Ops() o: OpsCtx, @Query() query: unknown) {
    const db = requirePlatformDb(this.pdb);
    const { status } = parse(listQ, query);
    const rows = (
      await db.execute<{ id: string; number: string; org_id: string; shop: string; topic: string; status: string; opened_by: string; invoice_id: string | null; disputed_amount: string | null; resolution: string | null; assignee: string | null; created_at: Date; updated_at: Date; messages: number; last_from: string | null }>(
        sql`select * from platform.support_list(${status ?? 'open'}, 300)`,
      )
    ).rows.filter((r) => this.canSee(o, r.topic));
    await opsAudit(db, o, { action: 'support.list', detail: { status: status ?? 'open', count: rows.length } });
    return {
      rows: rows.map((r) => ({
        id: r.id,
        number: r.number,
        orgId: r.org_id,
        shop: r.shop,
        topic: r.topic,
        status: r.status,
        openedBy: r.opened_by,
        invoiceId: r.invoice_id,
        disputedAmount: r.disputed_amount === null ? null : Number(r.disputed_amount),
        resolution: r.resolution,
        assignedToMe: r.assignee === o.operatorId,
        assigned: !!r.assignee,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        messages: r.messages,
        lastFrom: r.last_from,
      })),
    };
  }

  @Get(':id')
  async detail(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = requirePlatformDb(this.pdb);
    const id = uuidParam(rawId);
    const [c] = (
      await db.execute<{ id: string; number: string; org_id: string; shop: string; topic: string; status: string; body: string; opened_by: string; opened_role: string | null; invoice_id: string | null; disputed_amount: string | null; resolution: string | null; assignee: string | null; created_at: Date; closed_at: Date | null }>(
        sql`select * from platform.support_case(${id})`,
      )
    ).rows;
    if (!c || !this.canSee(o, c.topic)) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const msgs = (await db.execute<{ id: string; author_kind: string; author: string | null; author_operator: string | null; body: string; created_at: Date }>(sql`select * from platform.support_messages(${id})`)).rows;
    const ops = new Map((await db.execute<{ id: string; display_name: string }>(sql`select id, display_name from platform.operators`)).rows.map((x) => [x.id, x.display_name]));
    await opsAudit(db, o, { action: 'support.view', orgId: c.org_id, entityType: 'support_case', entityId: id });
    return {
      id: c.id,
      number: c.number,
      orgId: c.org_id,
      shop: c.shop,
      topic: c.topic,
      status: c.status,
      body: c.body,
      openedBy: c.opened_by,
      openedRole: c.opened_role,
      invoiceId: c.invoice_id,
      disputedAmount: c.disputed_amount === null ? null : Number(c.disputed_amount),
      resolution: c.resolution,
      assignee: c.assignee ? (ops.get(c.assignee) ?? null) : null,
      createdAt: c.created_at,
      closedAt: c.closed_at,
      messages: msgs.map((m) => ({ id: m.id, from: m.author_kind, author: m.author_kind === 'operator' ? (ops.get(m.author_operator ?? '') ?? 'ทีมงาน') : m.author, body: m.body, createdAt: m.created_at })),
    };
  }

  @Post(':id')
  async update(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = requirePlatformDb(this.pdb);
    const id = uuidParam(rawId);
    const input = parse(updateBody, body);
    const [c] = (await db.execute<{ topic: string; org_id: string; status: string }>(sql`select topic, org_id, status from platform.support_case(${id})`)).rows;
    if (!c || !this.canSee(o, c.topic)) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    if (c.status === 'closed') throw new AppError(HttpStatus.CONFLICT, 'case_closed');
    if (input.resolution && c.topic !== 'billing_dispute') throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    if (input.resolution && !input.body?.trim()) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_required');
    // ตัดสินข้อโต้แย้ง = งานฝั่งบิล (ผู้ดูแล/ออกบิล) · ตรวจรับชำระ/ซัพพอร์ตตอบได้แต่ตัดสินไม่ได้
    if (input.resolution && !hasRole(o, 'admin', 'billing')) throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
    if (!input.body?.trim() && !input.status && !input.assignSelf) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    await db.transaction(async (tx) => {
      await tx.execute(sql`select platform.support_update(${id}, ${o.operatorId}, ${input.body?.trim() || null}, ${input.status ?? null}, ${!!input.assignSelf}, ${input.resolution ?? null})`);
      await opsAudit(tx, o, {
        action: input.resolution ? `support.dispute_${input.resolution}` : input.body ? 'support.replied' : 'support.updated',
        orgId: c.org_id,
        entityType: 'support_case',
        entityId: id,
        detail: { status: input.status ?? null, assignSelf: !!input.assignSelf },
      });
    });
    return this.detail(o, rawId);
  }
}
