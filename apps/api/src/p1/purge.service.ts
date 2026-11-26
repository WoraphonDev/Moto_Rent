import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { withTenant, type Db } from '@rental/db';
import type { AuthCtx } from '../auth/context.js';
import { sql } from 'drizzle-orm';
import { CHAT_RETENTION_DAYS, PASSPORT_RETENTION_DAYS, RETENTION } from '@rental/core';
import type { Redis } from 'ioredis';
import { STORAGE, type Storage } from '../common/storage.js';
import { DB, VALKEY, WORKER_DB } from '../infra.js';

const LOCK_KEY = 'lock:media-purge';
const INTERVAL_MS = 60 * 60_000;

/**
 * ลบเอกสารลูกค้าที่ครบกำหนด (PDPA) ทุกชั่วโมง
 * ทุกเครื่องตั้งเวลาไว้ แต่มีเครื่องเดียวที่ได้ล็อกใน Valkey ในแต่ละรอบ จึงไม่ลบซ้ำซ้อน
 * ลบตัวไฟล์ก่อน แล้วค่อยบันทึกว่าลบแล้ว (ถ้าลบไฟล์ไม่สำเร็จ รอบหน้าจะลองใหม่)
 * งานข้ามร้านใช้บัญชีงานเบื้องหลัง (rental_worker · 0078) · role ของร้านเรียกฟังก์ชันเหล่านี้ไม่ได้
 * ไม่ตั้ง DATABASE_WORKER_URL = ไม่ลบข้อมูลครบกำหนด (production compose บังคับตั้ง)
 */
@Injectable()
export class PurgeService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('MediaPurge');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(WORKER_DB) private readonly worker: Db | null,
  ) {}

  /** บัญชีงานเบื้องหลัง · ไม่มี = โยน (เรียกจาก tick ซึ่งเตือนใน log ทุกรอบ) */
  private get w(): Db {
    if (!this.worker) throw new Error('DATABASE_WORKER_URL is not set: expired documents/chat/passports are NOT being purged');
    return this.worker;
  }

  onApplicationBootstrap() {
    // เทสต์เรียก runOnce() เองเท่านั้น
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    this.timer = setInterval(() => void this.tick(), INTERVAL_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 60_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    const got = await this.valkey.set(LOCK_KEY, String(process.pid), 'EX', Math.floor(INTERVAL_MS / 1000) - 60, 'NX').catch(() => null);
    if (got !== 'OK') return;
    try {
      const n = await this.runOnce();
      if (n) this.log.log(`purged ${n} expired documents`);
      const m = await this.maskPassports();
      if (m) this.log.log(`masked passport text on ${m} rentals`);
      const c = await this.purgeChat();
      if (c) this.log.log(`purged ${c} chat messages/conversations older than ${CHAT_RETENTION_DAYS} days`);
      const a = await this.purgeSignupAttempts();
      if (a) this.log.log(`purged ${a} signup attempts older than ${RETENTION.signupAttemptDays} days`);
    } catch (e) {
      this.log.warn(`purge failed: ${(e as Error).message}`);
    }
  }

  /** ADR 0003 · แชตเก่าเกิน 90 วัน (ผูกสัญญาที่ยังเปิด/มีข้อพิพาท = เก็บจนปิดแล้วนับ 90 วัน) · คืนจำนวนที่ลบ */
  async purgeChat(): Promise<number> {
    const r = await this.w.execute<{ n: number }>(sql`select app.chat_purge(${CHAT_RETENTION_DAYS}) as n`);
    return Number(r.rows[0]?.n ?? 0);
  }

  /** Q12 · คำขอสมัครเก่าเกิน 90 วัน ลบทิ้ง (เก็บไว้แค่กันการสร้างร้านซ้ำ) · คืนจำนวนที่ลบ */
  async purgeSignupAttempts(): Promise<number> {
    const r = await this.w.execute<{ n: number }>(sql`select app.purge_signup_attempts(${RETENTION.signupAttemptDays}) as n`);
    return Number(r.rows[0]?.n ?? 0);
  }

  /** ลบรายการที่เลยกำหนดแล้วของทุกร้าน (งานเบื้องหลัง) · คืนจำนวนที่ลบ */
  async runOnce(): Promise<number> {
    const due = await this.w.execute<{ media_id: string; org_id: string; storage_key: string }>(sql`select * from app.media_due_for_purge(200)`);
    return this.purgeRows(this.w, due.rows);
  }

  /**
   * Q8: เลข/ชื่อพาสปอร์ตในสัญญาเหลือ 4 ตัวท้าย หลังคืนพาสปอร์ตเกิน 30 วัน (ทุกร้าน · ไม่ขึ้นกับค่าวันเก็บเอกสารของร้าน)
   * คืนจำนวนสัญญาที่ปิดข้อมูล
   */
  async maskPassports(): Promise<number> {
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const r = await this.w.execute<{ n: number }>(sql`select app.mask_passports_due(${PASSPORT_RETENTION_DAYS}, 200) as n`);
      const n = Number(r.rows[0]?.n ?? 0);
      total += n;
      if (n < 200) break;
    }
    return total;
  }

  /** เจ้าของร้านกด "ลบทันที" · เฉพาะของร้านตัวเอง (อ่านผ่าน RLS ของร้านนั้น) */
  async runForOrg(a: Pick<AuthCtx, 'userId' | 'orgId'>): Promise<number> {
    const due = await withTenant(this.db, a, (tx) =>
      tx.execute<{ media_id: string; org_id: string; storage_key: string }>(sql`
        select id as media_id, org_id, storage_key from media
        where deleted_at is null and delete_after is not null and delete_after <= now()
        order by delete_after limit 200`),
    );
    return this.purgeRows(this.db, due.rows);
  }

  private async purgeRows(db: Db, rows: Array<{ media_id: string; org_id: string; storage_key: string }>): Promise<number> {
    let n = 0;
    for (const row of rows) {
      try {
        await this.storage.remove(row.storage_key);
        // trigger กันอ้างข้ามร้านของตาราง media ใช้ app.org_id · ตั้งเป็นร้านของรายการนั้นในธุรกรรมเดียวกัน
        await db.transaction(async (tx) => {
          await tx.execute(sql`select set_config('app.org_id', ${row.org_id}, true)`);
          await tx.execute(sql`select app.mark_media_purged(${row.media_id})`);
        });
        n++;
      } catch (e) {
        this.log.warn(`could not purge ${row.media_id}: ${(e as Error).message}`);
      }
    }
    return n;
  }
}
