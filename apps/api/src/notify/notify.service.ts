import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { notifyMessage } from '@rental/core';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import webpush from 'web-push';
import { CONFIG, type Config } from '../config.js';
import { newToken, tokenHash } from '../auth/crypto.js';
import { Mailer } from '../mail/mailer.js';
import { VALKEY, WORKER_DB } from '../infra.js';

const LOCK_KEY = 'lock:notify';
export const LAST_TICK_KEY = 'notify:last_tick';
/** ส่งต่อรอบได้ไม่เกินนี้ · แต่ละครั้งรอไม่เกิน PUSH_TIMEOUT_MS → รวม < เวลาจองรายการส่ง (2 นาที ใน app.push_due) */
const PUSH_BATCH = 10;
const PUSH_TIMEOUT_MS = 8_000;
// ปล่อย/ต่ออายุล็อกเฉพาะเมื่อยังเป็นของเรา (ไม่ลบล็อกของเครื่องที่ได้ต่อจากเรา)
const RELEASE_LUA = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
const RENEW_LUA = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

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
    /** B10 · role rental_worker (role ของร้านเรียกฟังก์ชันงานเบื้องหลังไม่ได้) · null = ไม่ได้ตั้ง → ไม่ทำงาน */
    @Inject(WORKER_DB) private readonly wdb: Db | null,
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

  private lockToken: string | null = null;
  private get lockMs() {
    return Math.max(30, this.config.NOTIFY_INTERVAL_SECONDS * 2) * 1000;
  }

  /** ต่ออายุล็อกระหว่างทำงานนาน (ส่ง push ทีละรายการ) · ไม่ใช่ของเราแล้ว = หยุด */
  private async renewLock(): Promise<boolean> {
    if (!this.lockToken) return true; // เทสต์เรียก runOnce ตรง ไม่มีล็อก
    const r = await this.valkey.eval(RENEW_LUA, 1, LOCK_KEY, this.lockToken, String(this.lockMs)).catch(() => 0);
    return Number(r) === 1;
  }

  private async tick() {
    if (!this.wdb) return;
    const token = newToken();
    const got = await this.valkey.set(LOCK_KEY, token, 'PX', this.lockMs, 'NX').catch(() => null);
    if (got !== 'OK') return;
    this.lockToken = token;
    try {
      await this.runOnce();
    } catch (e) {
      this.log.warn(`notify tick failed: ${(e as Error).message}`);
    } finally {
      this.lockToken = null;
      await this.valkey.eval(RELEASE_LUA, 1, LOCK_KEY, token).catch(() => undefined);
    }
  }

  private warned = false;
  private get db(): Db | null {
    if (!this.wdb && !this.warned) {
      this.warned = true;
      this.log.warn('DATABASE_WORKER_URL not set: notifications, invoice reminders and recovery links are not processed');
    }
    return this.wdb;
  }

  /** หนึ่งรอบ (เทสต์เรียกเอง) · คืนจำนวนที่ทำ */
  async runOnce(): Promise<{ scheduled: number; fanned: number; pushed: number; recovery: number }> {
    const db = this.db;
    if (!db) return { scheduled: 0, fanned: 0, pushed: 0, recovery: 0 };
    const recovery = await this.matureRecoveries(db);
    const scheduled = await this.emitScheduled(db);
    const fanned = await this.fanout(db);
    const pushed = this.pushEnabled ? await this.sendPush(db) : 0;
    await this.valkey.set(LAST_TICK_KEY, new Date().toISOString()).catch(() => undefined);
    return { scheduled, fanned, pushed, recovery };
  }

  /** B8 · คำขอกู้บัญชีที่รอครบ 72 ชม. → ส่งลิงก์ตั้งรหัส + 2 ชั้นใหม่ (24 ชม.) */
  private async matureRecoveries(db: Db): Promise<number> {
    let n = 0;
    for (let i = 0; i < 50; i++) {
      // ออกลิงก์ + ส่งอีเมลในธุรกรรมเดียว: ส่งไม่ได้ = ย้อนกลับ คำขอยังรอ รอบหน้าลองใหม่ (ลิงก์เดียวไม่หาย)
      const done = await db
        .transaction(async (tx) => {
          const token = newToken();
          const [r] = (await tx.execute<{ request_id: string; email: string; display_name: string }>(sql`select * from auth.recovery_mature(${tokenHash(token)})`)).rows;
          if (!r) return false;
          const sent = await this.mailer.send({
            to: r.email,
            subject: 'ครบ 72 ชั่วโมง · ตั้งรหัสผ่านและ 2 ชั้นใหม่ได้แล้ว',
            text: `ตั้งรหัสผ่าน ยืนยันตัวตน 2 ชั้น และรหัสสำรองใหม่ของบัญชีเจ้าของร้าน (${r.display_name})\nลิงก์นี้ใช้ได้ครั้งเดียว ภายใน 24 ชั่วโมง:\n\n${this.config.WEB_ORIGIN}/recover/${token}`,
          });
          if (!sent) throw new MailNotSent();
          return true;
        })
        .catch((e) => {
          if (e instanceof MailNotSent) {
            this.log.warn('recovery link email not sent; will retry next tick');
            return false;
          }
          throw e;
        });
      if (!done) break;
      n++;
    }
    return n;
  }

  private async emitScheduled(db: Db): Promise<number> {
    const [a] = (await db.execute<{ n: number }>(sql`select app.fleet_morning_overdue_emit() as n`)).rows;
    const [b] = (await db.execute<{ n: number }>(sql`select app.invoice_due_emit() as n`)).rows;
    return Number(a?.n ?? 0) + Number(b?.n ?? 0);
  }

  private async fanout(db: Db): Promise<number> {
    let n = 0;
    for (let round = 0; round < 10; round++) {
      if (!(await this.renewLock())) break;
      const events = (await db.execute<{ id: string; org_id: string; type: string; payload: Record<string, unknown> }>(sql`select * from app.outbox_claim(100)`)).rows;
      for (const e of events) {
        const msg = notifyMessage(e.type, e.payload ?? {});
        if (msg) {
          // ทดสอบ/คำขอกู้บัญชี: ถึงเจ้าของคนนั้นเท่านั้น (ปิดเรื่องนี้ไม่ได้)
          const targets =
            e.type === 'notify.test' || msg.kind === 'recovery_pending'
              ? typeof e.payload?.userId === 'string'
                ? [e.payload.userId]
                : []
              : (await db.execute<{ user_id: string }>(sql`select user_id from app.notify_targets(${e.org_id}, ${msg.kind})`)).rows.map((r) => r.user_id);
          for (const t of targets) {
            await db.execute(sql`select app.notify_insert(${e.id}, ${e.org_id}, ${t}, ${msg.kind}, ${msg.title}, ${msg.body}, ${msg.href})`);
          }
        }
        await db.execute(sql`select app.outbox_mark_published(${e.id})`);
        n++;
      }
      if (events.length < 100) break;
    }
    return n;
  }

  private async sendPush(db: Db): Promise<number> {
    const due = (
      await db.execute<{ delivery_id: string; endpoint: string; p256dh: string; auth: string; title: string; body: string; href: string | null }>(sql`select * from app.push_due(${PUSH_BATCH})`)
    ).rows;
    let sent = 0;
    for (const d of due) {
      // ล็อกไม่ใช่ของเราแล้ว = หยุด (รายการที่เหลือหมดเวลาจองแล้วเครื่องอื่นส่งต่อ · ไม่ส่งซ้ำพร้อมกัน)
      if (!(await this.renewLock())) break;
      try {
        await webpush.sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          JSON.stringify({ title: d.title, body: d.body, href: d.href }),
          {
            TTL: 3600,
            timeout: PUSH_TIMEOUT_MS,
            vapidDetails: { subject: this.config.WEB_PUSH_SUBJECT!, publicKey: this.config.WEB_PUSH_PUBLIC_KEY!, privateKey: this.config.WEB_PUSH_PRIVATE_KEY! },
          },
        );
        await db.execute(sql`select app.push_result(${d.delivery_id}, true, null, false)`);
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        const permanent = status === 404 || status === 410;
        // ไม่เก็บเนื้อความ/endpoint ใน error · แค่รหัสสถานะ
        const err = status ? `push ${status}${permanent ? ' (ผู้รับปิดการแจ้งเตือน)' : ''}` : 'push network error';
        await db.execute(sql`select app.push_result(${d.delivery_id}, false, ${err}, ${permanent})`);
      }
    }
    return sent;
  }
}

class MailNotSent extends Error {}
