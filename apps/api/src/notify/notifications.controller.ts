import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Post, Put, Req, UseGuards } from '@nestjs/common';
import { NOTIFY_KINDS, notificationRecipients, notificationSettings, notifications, outboxEvents, pushSubscriptions, withTenant, type Db } from '@rental/db';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { audit } from '../common/audit.js';
import { AppError, parse, pgError } from '../common/http.js';
import { RateLimiter } from '../common/rate-limit.js';
import { CONFIG, type Config } from '../config.js';
import { DB } from '../infra.js';
import { NotifyService } from './notify.service.js';
import { isPushServiceEndpoint } from './push-endpoint.js';

const settingsBody = z.object({
  disabledKinds: z.array(z.enum(NOTIFY_KINDS)).max(NOTIFY_KINDS.length),
  managerIds: z.array(z.string().uuid()).max(50),
});
const subBody = z.object({
  endpoint: z.string().url().max(1000).refine(isPushServiceEndpoint, 'push_endpoint_not_allowed'),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
  label: z.string().trim().max(60).optional(),
});
const readBody = z.object({ ids: z.array(z.string().uuid()).max(200).optional(), all: z.boolean().optional() });

/**
 * NTF-01 ตั้งค่าการแจ้งเตือน · NTF-02 กล่องแจ้งเตือนในแอป (B7 · Q3-A)
 * ผู้รับ = เจ้าของเสมอ + ผู้จัดการที่เจ้าของเลือก · พนักงานไม่รับ
 */
@Controller('v1/notifications')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly notify: NotifyService,
    private readonly limiter: RateLimiter,
  ) {}

  /** กล่องแจ้งเตือนของฉัน (50 รายการล่าสุด) */
  @Get()
  async inbox(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = await tx
        .select({ id: notifications.id, kind: notifications.kind, title: notifications.title, body: notifications.body, href: notifications.href, createdAt: notifications.createdAt, readAt: notifications.readAt })
        .from(notifications)
        .where(eq(notifications.userId, a.userId))
        .orderBy(desc(notifications.createdAt))
        .limit(50);
      const [u] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from notifications where user_id = ${a.userId} and read_at is null`)).rows;
      return { unread: u?.n ?? 0, rows };
    });
  }

  @Post('read')
  @HttpCode(204)
  async markRead(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(readBody, body);
    await withTenant(this.db, a, async (tx) => {
      const where = input.all ? and(eq(notifications.userId, a.userId), isNull(notifications.readAt)) : and(eq(notifications.userId, a.userId), inArray(notifications.id, input.ids ?? []));
      if (input.all || input.ids?.length) await tx.update(notifications).set({ readAt: new Date() }).where(where);
    });
  }

  @Get('settings')
  @Roles('owner', 'manager')
  async settings(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const [s] = await tx.select().from(notificationSettings).where(eq(notificationSettings.orgId, a.orgId));
      const recips = await tx.select({ userId: notificationRecipients.userId }).from(notificationRecipients);
      const members = (
        await tx.execute<{ user_id: string; display_name: string; role: string; devices: number }>(sql`
          select m.user_id, u.display_name, m.role,
                 (select count(*)::int from push_subscriptions p where p.user_id = m.user_id and p.disabled_at is null) as devices
            from memberships m join users u on u.id = m.user_id
           where m.status = 'active' and m.role in ('owner', 'manager') order by m.role desc, u.display_name`)
      ).rows;
      const mine = await tx
        .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, label: pushSubscriptions.label, disabledAt: pushSubscriptions.disabledAt, lastError: pushSubscriptions.lastError, createdAt: pushSubscriptions.createdAt })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, a.userId));
      const selected = new Set(recips.map((r) => r.userId));
      return {
        disabledKinds: s?.disabledKinds ?? [],
        kinds: NOTIFY_KINDS,
        recipients: members.map((m) => ({
          userId: m.user_id,
          displayName: m.display_name,
          role: m.role,
          receives: m.role === 'owner' || selected.has(m.user_id),
          // เจ้าของเห็นจำนวนเครื่องของทุกคน · ผู้จัดการเห็นของตัวเอง (RLS)
          devices: m.devices,
        })),
        push: { enabled: this.notify.pushEnabled, publicKey: this.notify.pushEnabled ? this.config.WEB_PUSH_PUBLIC_KEY : null },
        myDevices: mine.map((d) => ({ id: d.id, endpointHash: d.endpoint.slice(-12), label: d.label, disabled: !!d.disabledAt, lastError: d.lastError, createdAt: d.createdAt })),
      };
    });
  }

  @Put('settings')
  @Roles('owner')
  async saveSettings(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(settingsBody, body);
    await withTenant(this.db, a, async (tx) => {
      const before = await tx.select().from(notificationSettings).where(eq(notificationSettings.orgId, a.orgId));
      await tx
        .insert(notificationSettings)
        .values({ orgId: a.orgId, disabledKinds: input.disabledKinds, updatedBy: a.userId, updatedAt: new Date() })
        .onConflictDoUpdate({ target: notificationSettings.orgId, set: { disabledKinds: input.disabledKinds, updatedBy: a.userId, updatedAt: new Date() } });
      await tx.delete(notificationRecipients).where(eq(notificationRecipients.orgId, a.orgId));
      const managers = (
        await tx.execute<{ user_id: string }>(sql`select user_id from memberships where status = 'active' and role = 'manager' and user_id in (${sql.join(input.managerIds.length ? input.managerIds.map((x) => sql`${x}::uuid`) : [sql`null::uuid`], sql`, `)})`)
      ).rows;
      if (managers.length) await tx.insert(notificationRecipients).values(managers.map((m) => ({ orgId: a.orgId, userId: m.user_id, createdBy: a.userId })));
      await audit(tx, a, { action: 'notify.settings_changed', entityType: 'org', entityId: a.orgId, before: before[0]?.disabledKinds ?? [], after: { disabledKinds: input.disabledKinds, managers: managers.length } });
    });
    return this.settings(a);
  }

  /** เปิดแจ้งเตือนบนเครื่องนี้ (เจ้าของ/ผู้จัดการ) · endpoint เดิม = อัปเดตกุญแจและเปิดใหม่ */
  @Post('subscriptions')
  @Roles('owner', 'manager')
  async subscribe(@Auth() a: AuthCtx, @Body() body: unknown) {
    if (!this.notify.pushEnabled) throw new AppError(HttpStatus.CONFLICT, 'push_not_configured');
    const input = parse(subBody, body);
    return withTenant(this.db, a, async (tx) => {
      const [own] = await tx.select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, input.endpoint));
      if (own && own.userId !== a.userId) {
        // เครื่องเดียวกันเคยเปิดให้คนอื่นในร้าน (มองเห็นได้เฉพาะเจ้าของ) → ไม่ทับของคนอื่น
        throw new AppError(HttpStatus.CONFLICT, 'device_used_by_other');
      }
      if (own) {
        await tx.update(pushSubscriptions).set({ p256dh: input.keys.p256dh, auth: input.keys.auth, label: input.label ?? null, disabledAt: null, lastError: null }).where(eq(pushSubscriptions.id, own.id));
        return { id: own.id };
      }
      // ผู้จัดการมองไม่เห็นเครื่องของคนอื่น (RLS) · endpoint ซ้ำในร้าน = เครื่องนี้เปิดให้คนอื่นแล้ว
      const [row] = await tx
        .insert(pushSubscriptions)
        .values({ orgId: a.orgId, userId: a.userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, label: input.label ?? null })
        .onConflictDoNothing()
        .returning({ id: pushSubscriptions.id });
      if (!row) throw new AppError(HttpStatus.CONFLICT, 'device_used_by_other');
      await audit(tx, a, { action: 'notify.device_added', entityType: 'push_subscription', entityId: row!.id, after: { label: input.label ?? null } });
      return { id: row!.id };
    });
  }

  @Delete('subscriptions')
  @HttpCode(204)
  async unsubscribe(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { endpoint } = parse(z.object({ endpoint: z.string().url().max(1000) }), body);
    await withTenant(this.db, a, (tx) => tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, a.userId))));
  }

  /** ส่งทดสอบถึงตัวเอง (กล่องในแอป + ทุกเครื่องที่เปิดไว้) */
  @Post('test')
  @Roles('owner', 'manager')
  async test(@Auth() a: AuthCtx, @Req() _req: Request) {
    await this.limiter.hit('notify-test', a.userId, 5, 600);
    await withTenant(this.db, a, (tx) => tx.insert(outboxEvents).values({ orgId: a.orgId, type: 'notify.test', payload: { userId: a.userId } }));
    return { queued: true };
  }

  /** ประวัติการส่ง 30 วัน (ไม่มีเนื้อความเกินหัวเรื่อง) */
  @Get('deliveries')
  @Roles('owner', 'manager')
  async deliveries(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = (
        await tx.execute<{ id: string; created_at: Date; title: string; kind: string; recipient: string; status: string; attempts: number; last_error: string | null; sent_at: Date | null }>(sql`
          select d.id, d.created_at, n.title, n.kind, u.display_name as recipient, d.status, d.attempts, d.last_error, d.sent_at
            from notification_deliveries d join notifications n on n.id = d.notification_id join users u on u.id = n.user_id
           where d.created_at > now() - interval '30 days' order by d.created_at desc limit 200`)
      ).rows;
      return { rows: rows.map((r) => ({ id: r.id, at: r.created_at, title: r.title, kind: r.kind, recipient: r.recipient, channel: 'push', status: r.status, attempts: r.attempts, lastError: r.last_error, sentAt: r.sent_at })) };
    });
  }
}
