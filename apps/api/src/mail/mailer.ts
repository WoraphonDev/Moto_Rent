import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import nodemailer, { type Transporter } from 'nodemailer';
import { CONFIG, type Config } from '../config.js';
import { VALKEY } from '../infra.js';

export const DEV_MAIL_KEY = 'mail:dev';
const SEND_DEADLINE_MS = 20_000;

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * B8 · ส่งอีเมล (SMTP ที่ตั้งค่าได้ · ไม่ผูกผู้ให้บริการ)
 * ไม่ตั้ง SMTP_URL: เครื่องพัฒนา/เทสต์เก็บไว้ใน Valkey (ดูได้ ไม่ส่งออก) · production ไม่ส่ง
 * ห้าม log เนื้อความ/ลิงก์ (มี token)
 */
@Injectable()
export class Mailer {
  private readonly log = new Logger('Mailer');
  private readonly transport: Transporter | null;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {
    // เวลารอแต่ละขั้นของ SMTP มีเพดาน (คำขอที่ถือธุรกรรมอยู่ไม่ค้างนาน)
    // อาร์กิวเมนต์แรกเท่านั้นที่เป็นค่าการเชื่อมต่อ (อาร์กิวเมนต์ที่สองของ nodemailer = ค่าเริ่มต้นของข้อความ)
    // รวมทุกขั้น ≤ 5 + 5 + 8 วิ < เส้นตาย 20 วิ → การส่งที่เลยเส้นตายจบเองในเวลาจำกัด
    this.transport = config.SMTP_URL ? nodemailer.createTransport({ url: config.SMTP_URL, connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 8_000 }) : null;
  }

  /** ส่งอีเมลได้จริงไหม (production ต้องตั้ง SMTP) */
  get enabled(): boolean {
    return !!this.transport || this.config.NODE_ENV !== 'production';
  }

  /** คืน true = ส่ง/เก็บแล้ว · false = ส่งไม่ได้ (ไม่โยน error ให้ผู้เรียกตอบเหมือนเดิมได้) */
  async send(mail: Mail): Promise<boolean> {
    try {
      if (this.transport) {
        // เส้นตายตามนาฬิกา 20 วิ · เกิน = ถือว่าส่งไม่ได้ (ผู้เรียกย้อนกลับ/ลองใหม่)
        let t: NodeJS.Timeout | undefined;
        await Promise.race([
          this.transport.sendMail({ from: this.config.MAIL_FROM ?? 'no-reply@localhost', to: mail.to, subject: mail.subject, text: mail.text }).finally(() => clearTimeout(t)),
          new Promise<never>((_, reject) => {
            t = setTimeout(() => reject(new Error('MailDeadline')), SEND_DEADLINE_MS);
          }),
        ]);
        return true;
      }
      if (this.config.NODE_ENV === 'production') return false;
      await this.valkey.multi().lpush(DEV_MAIL_KEY, JSON.stringify({ ...mail, at: new Date().toISOString() })).ltrim(DEV_MAIL_KEY, 0, 199).exec();
      return true;
    } catch (e) {
      this.log.warn(`mail send failed: ${(e as Error).name}`);
      return false;
    }
  }
}

@Global()
@Module({ providers: [Mailer], exports: [Mailer] })
export class MailModule {}

/** ปิดอีเมลบางส่วน t••@example.com */
export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  return `${(user ?? '').slice(0, 1)}••@${domain ?? ''}`;
}
