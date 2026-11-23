import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { notifyMessage } from '@rental/core';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import webpush from 'web-push';
import { CONFIG, type Config } from '../config.js';
import { newToken, tokenHash } from '../auth/crypto.js';
import { Mailer } from '../mail/mailer.js';
import { DB, VALKEY } from '../infra.js';

const LOCK_KEY = 'lock:notify';
export const LAST_TICK_KEY = 'notify:last_tick';

/**
 * B7 · ตัวส่งแจ้งเตือน (Q3-A) · ทุกเครื่องตั้งเวลาไว้ แต่มีเครื่องเดียวที่ได้ล็อกใน Valkey ในแต่ละรอบ
 * 1) เหตุการณ์ตามเวลา: เลย 9:00 ยังไม่นับรถเช้า · บิลครบกำหนด/เลย 7 วัน
 * 2) outbox → กล่องแจ้งเตือนของผู้รับ (เจ้าของ + ผู้จัดการที่เลือก) + รายการส่งต่อเครื่อง · ทำซ้ำได้ไม่เกิดซ้ำ
 * 3) ส่ง Web Push · ล้มลองใหม่ 1 → 5 → 30 นาที · ผู้รับปิดแจ้งเตือน (404/410) หยุดทันที
 */
@Injectable()
export class NotifyService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Notify');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(CONFIG) private readonly config: Config,
    private readonly mailer: Mailer,
  ) {}

  get pushEnabled(): boolean {
    return !!(this.config.WEB_PUSH_PUBLIC_KEY && this.config.WEB_PUSH_PRIVATE_KEY && this.config.WEB_PUSH_SUBJECT);
  }

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const ms = this.config.NOTIFY_INTERVAL_SECONDS * 1000;
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    const got = await this.valkey.set(LOCK_KEY, String(process.pid), 'EX', Math.max(30, this.config.NOTIFY_INTERVAL_SECONDS * 2), 'NX').catch(() => null);
    if (got !== 'OK') return;
    try {
      await this.runOnce();
    } catch (e) {
      this.log.warn(`notify tick failed: ${(e as Error).message}`);
    } finally {
      await this.valkey.del(LOCK_KEY).catch(() => undefined);
    }
  }

  /** หนึ่งรอบ (เทสต์เรียกเอง) · คืนจำนวนที่ทำ */
  async runOnce(): Promise<{ scheduled: number; fanned: number; pushed: number; recovery: number }> {
    const recovery = await this.matureRecoveries();
    const scheduled = await this.emitScheduled();
    const fanned = await this.fanout();
    const pushed = this.pushEnabled ? await this.sendPush() : 0;
    await this.valkey.set(LAST_TICK_KEY, new Date().toISOString()).catch(() => undefined);
    return { scheduled, fanned, pushed, recovery };
  }

  /** B8 · คำขอกู้บัญชีที่รอครบ 72 ชม. → ส่งลิงก์ตั้งรหัส + 2 ชั้นใหม่ (24 ชม.) */
  private async matureRecoveries(): Promise<number> {
    let n = 0;
    for (let i = 0; i < 50; i++) {
      const token = newToken();
      const [r] = (await this.db.execute<{ request_id: string; email: string; display_name: string }>(sql`select * from auth.recovery_mature(${tokenHash(token)})`)).rows;
      if (!r) break;
      await this.mailer.send({
        to: r.email,
        subject: 'ครบ 72 ชั่วโมง · ตั้งรหัสผ่านและ 2 ชั้นใหม่ได้แล้ว',
        text: `ตั้งรหัสผ่าน ยืนยันตัวตน 2 ชั้น และรหัสสำรองใหม่ของบัญชีเจ้าของร้าน (${r.display_name})\nลิงก์นี้ใช้ได้ครั้งเดียว ภายใน 24 ชั่วโมง:\n\n${this.config.WEB_ORIGIN}/recover/${token}`,
      });
      n++;
    }
    return n;
  }

  private async emitScheduled(): Promise<number> {
    const [a] = (await this.db.execute<{ n: number }>(sql`select app.fleet_morning_overdue_emit() as n`)).rows;
    const [b] = (await this.db.execute<{ n: number }>(sql`select app.invoice_due_emit() as n`)).rows;
    return Number(a?.n ?? 0) + Number(b?.n ?? 0);
  }

  private async fanout(): Promise<number> {
    let n = 0;
    for (let round = 0; round < 10; round++) {
      const events = (await this.db.execute<{ id: string; org_id: string; type: string; payload: Record<string, unknown> }>(sql`select * from app.outbox_claim(100)`)).rows;
      for (const e of events) {
        const msg = notifyMessage(e.type, e.payload ?? {});
        if (msg) {
          // ทดสอบ/คำขอกู้บัญชี: ถึงเจ้าของคนนั้นเท่านั้น (ปิดเรื่องนี้ไม่ได้)
          const targets =
            e.type === 'notify.test' || msg.kind === 'recovery_pending'
              ? typeof e.payload?.userId === 'string'
                ? [e.payload.userId]
                : []
              : (await this.db.execute<{ user_id: string }>(sql`select user_id from app.notify_targets(${e.org_id}, ${msg.kind})`)).rows.map((r) => r.user_id);
          for (const t of targets) {
            await this.db.execute(sql`select app.notify_insert(${e.id}, ${e.org_id}, ${t}, ${msg.kind}, ${msg.title}, ${msg.body}, ${msg.href})`);
          }
        }
        await this.db.execute(sql`select app.outbox_mark_published(${e.id})`);
        n++;
      }
      if (events.length < 100) break;
    }
    return n;
  }

  private async sendPush(): Promise<number> {
    const due = (
      await this.db.execute<{ delivery_id: string; endpoint: string; p256dh: string; auth: string; title: string; body: string; href: string | null }>(sql`select * from app.push_due(100)`)
    ).rows;
    let sent = 0;
    for (const d of due) {
      try {
        await webpush.sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          JSON.stringify({ title: d.title, body: d.body, href: d.href }),
          {
            TTL: 3600,
            timeout: 10_000,
            vapidDetails: { subject: this.config.WEB_PUSH_SUBJECT!, publicKey: this.config.WEB_PUSH_PUBLIC_KEY!, privateKey: this.config.WEB_PUSH_PRIVATE_KEY! },
          },
        );
        await this.db.execute(sql`select app.push_result(${d.delivery_id}, true, null, false)`);
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        const permanent = status === 404 || status === 410;
        // ไม่เก็บเนื้อความ/endpoint ใน error · แค่รหัสสถานะ
        const err = status ? `push ${status}${permanent ? ' (ผู้รับปิดการแจ้งเตือน)' : ''}` : 'push network error';
        await this.db.execute(sql`select app.push_result(${d.delivery_id}, false, ${err}, ${permanent})`);
      }
    }
    return sent;
  }
}
