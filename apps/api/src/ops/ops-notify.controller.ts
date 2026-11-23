import { Controller, Get, HttpStatus, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { AppError, parse } from '../common/http.js';
import { PLATFORM_DB, VALKEY } from '../infra.js';
import { LAST_TICK_KEY } from '../notify/notify.service.js';
import { opsAudit } from './audit.js';
import { Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const listQ = z.object({ status: z.enum(['pending', 'retrying', 'sent', 'failed']).optional() });

/**
 * PLT-11 · สถานะการส่งแจ้งเตือน (B7) · ไม่แสดงเนื้อความ · ทีมงานแก้ผู้รับ/ช่องทางแทนร้านไม่ได้
 * ลองส่งใหม่ = รายการเดิม (กันซ้ำด้วย event + ผู้รับ + เครื่อง)
 */
@Controller('v1/ops')
@UseGuards(OperatorGuard)
export class OpsNotifyController {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  @Get('notifications')
  async list(@Ops() o: OpsCtx, @Query() query: unknown) {
    const db = requirePlatformDb(this.pdb);
    const { status } = parse(listQ, query);
    const rows = (
      await db.execute<{ id: string; created_at: Date; org_id: string; shop: string; kind: string; recipient: string; recipient_role: string | null; channel: string; attempts: number; status: string; last_error: string | null; sent_at: Date | null }>(
        sql`select * from platform.notify_deliveries(${status ?? null}, 200)`,
      )
    ).rows;
    const [h] = (await db.execute<{ pending: number; oldest: Date | null; sent_24h: number; retrying: number; failed: number }>(sql`select * from platform.notify_health()`)).rows;
    const lastTick = await this.valkey.get(LAST_TICK_KEY).catch(() => null);
    await opsAudit(db, o, { action: 'notifications.view', detail: { status: status ?? null } });
    return {
      health: { pending: h?.pending ?? 0, oldestPendingAt: h?.oldest ?? null, sent24h: h?.sent_24h ?? 0, retrying: h?.retrying ?? 0, failed: h?.failed ?? 0, lastTickAt: lastTick },
      rows: rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        orgId: r.org_id,
        shop: r.shop,
        kind: r.kind,
        recipient: r.recipient,
        recipientRole: r.recipient_role,
        channel: r.channel,
        attempts: r.attempts,
        status: r.status,
        lastError: r.last_error,
        sentAt: r.sent_at,
      })),
    };
  }

  @Post('notifications/:id/retry')
  @OpsRoles('admin', 'support')
  async retry(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = requirePlatformDb(this.pdb);
    const id = uuidParam(rawId);
    const r = (await db.execute<{ notify_retry: boolean | null }>(sql`select platform.notify_retry(${id})`)).rows[0];
    if (!r?.notify_retry) throw new AppError(HttpStatus.CONFLICT, 'not_failed');
    await opsAudit(db, o, { action: 'notifications.retry', entityType: 'notification_delivery', entityId: id });
    return { status: 'retrying' };
  }
}
