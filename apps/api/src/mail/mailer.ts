import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import nodemailer, { type Transporter } from 'nodemailer';
import { openSecret } from '../auth/totp.js';
import { channelKey, CONFIG, type Config } from '../config.js';
import { DB, VALKEY } from '../infra.js';

export const DEV_MAIL_KEY = 'mail:dev';
const SEND_DEADLINE_MS = 20_000;
/** สร้างการเชื่อมต่อใหม่ทุก 10 นาที (IP ของเซิร์ฟเวอร์อีเมลเปลี่ยนได้) หรือทันทีเมื่อค่าที่บันทึกเปลี่ยน */
const TRANSPORT_TTL_MS = 10 * 60_000;
const STAT_DAYS = 7;
/** อ่านแถวตั้งค่าซ้ำทุก 5 วิ (ไม่ถามฐานข้อมูลทุกฉบับ · ไม่แย่ง connection กับธุรกรรมที่ส่งอีเมลอยู่) · เครื่องที่บันทึกล้างทันที */
const SETTINGS_TTL_MS = 5_000;

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** บัญชีส่งอีเมล (จากหน้า ops › ตั้งค่า หรือที่กำลังทดสอบ) */
export interface MailAccount {
  host: string;
  port: number;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
}

/** สาเหตุที่ส่ง/ต่อไม่ได้ (ส่งให้หน้าเว็บแปลเป็นข้อความ) */
export type MailFailure =
  | 'mail_auth_failed'
  | 'mail_connect_failed'
  | 'mail_timeout'
  | 'mail_tls_failed'
  | 'mail_host_not_found'
  | 'mail_host_not_allowed'
  | 'mail_sender_rejected'
  | 'mail_recipient_rejected'
  | 'mail_disabled'
  | 'mail_not_configured'
  | 'mail_failed';

export type MailSource = 'db' | 'env' | 'none';

type Row = {
  enabled: boolean;
  host: string | null;
  port: number | null;
  username: string | null;
  password_sealed: string | null;
  from_name: string | null;
  from_email: string | null;
  updated_at: string | Date;
};

interface Resolved {
  source: MailSource;
  enabled: boolean;
  transport: Transporter | null;
  from: string | { name: string; address: string };
}

/** 465/2465 = TLS ตั้งแต่ต้น · พอร์ตอื่น = STARTTLS บังคับ (ไม่มีแบบไม่เข้ารหัส) */
export const mailSecurity = (port: number): 'tls' | 'starttls' => (port === 465 || port === 2465 ? 'tls' : 'starttls');
/** production: พอร์ตส่งอีเมลมาตรฐานเท่านั้น (กันใช้หน้านี้ส่องพอร์ตอื่นในเครือข่าย) */
export const MAIL_PORTS = [25, 465, 587, 2465, 2525, 2587] as const;

// ที่อยู่ภายใน/สงวน · production ห้ามต่อ (กันชี้ไปฐานข้อมูล/บริการภายในของเครื่อง)
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96],
  ['100::', 64],
  ['2001::', 32],
  ['2002::', 16],
  ['64:ff9b:1::', 48],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv6');
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return PRIVATE.check(ip, 'ipv4');
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return PRIVATE.check(mapped[1]!, 'ipv4');
    return PRIVATE.check(ip, 'ipv6');
  }
  return true;
}

export class MailError extends Error {
  constructor(readonly code: MailFailure) {
    super(code);
  }
}

/** แปลง error ของ nodemailer/เครือข่าย เป็นสาเหตุที่คนอ่านเข้าใจ */
export function mailFailure(e: unknown): MailFailure {
  if (e instanceof MailError) return e.code;
  const err = (e ?? {}) as { code?: string; responseCode?: number; command?: string; message?: string; reason?: string };
  const msg = `${err.message ?? ''} ${err.reason ?? ''}`.toLowerCase();
  if (err.message === 'MailDeadline') return 'mail_timeout';
  if (err.code === 'EAUTH' || err.responseCode === 535 || err.responseCode === 534) return 'mail_auth_failed';
  if (err.code === 'EDNS' || /enotfound|eai_again/.test(msg)) return 'mail_host_not_found';
  if (err.code === 'ETIMEDOUT' || /timeout|timed out/.test(msg)) return 'mail_timeout';
  if (err.code === 'ETLS' || /tls|ssl|certificate|wrong version number|self.signed/.test(msg)) return 'mail_tls_failed';
  if (err.code === 'EENVELOPE' || err.responseCode) {
    if (/rcpt/i.test(err.command ?? '')) return 'mail_recipient_rejected';
    if (/mail from/i.test(err.command ?? '')) return 'mail_sender_rejected';
  }
  if (err.code === 'ECONNECTION' || err.code === 'ESOCKET' || /econnrefused|econnreset|ehostunreach|enetunreach/.test(msg)) return 'mail_connect_failed';
  return 'mail_failed';
}

/** กุญแจเข้ารหัสรหัสผ่านอีเมล · ได้จาก CHANNEL_ENC_KEY แต่คนละจุดประสงค์ (ไม่ใช้กุญแจตัวเดียวกันตรง ๆ) */
export function mailKey(config: Config): Buffer {
  return createHmac('sha256', channelKey(config)).update('platform.mail_settings.password').digest();
}

/** วันที่ตามเวลาไทย (สถิติรายวัน) */
const bkkDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);

/** รอไม่เกินเวลาที่กำหนด · เกิน = MailDeadline */
async function withDeadline<T>(p: Promise<T>): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        t = setTimeout(() => reject(new Error('MailDeadline')), SEND_DEADLINE_MS);
      }),
    ]);
  } finally {
    clearTimeout(t);
  }
}

/**
 * B8 · ส่งอีเมล (SMTP ที่ตั้งค่าได้ · ไม่ผูกผู้ให้บริการ)
 * ลำดับค่าที่ใช้: ops › ตั้งค่า › อีเมลระบบ (ฐานข้อมูล) → SMTP_URL ใน .env → ไม่มี
 * ไม่มีบัญชี: เครื่องพัฒนา/เทสต์เก็บไว้ใน Valkey (ดูได้ ไม่ส่งออก) · production ไม่ส่ง
 * ops ปิดการส่ง = ไม่ส่งทุกแหล่ง (เครื่องพัฒนาก็ไม่เก็บ)
 * ห้าม log เนื้อความ/ลิงก์ (มี token)
 */
@Injectable()
export class Mailer {
  private readonly log = new Logger('Mailer');
  private readonly envTransport: Transporter | null;
  private readonly key: Buffer;
  private cached: { stamp: string; at: number; transport: Transporter; from: { name: string; address: string } } | null = null;
  /** แถวล่าสุดที่อ่านได้ · อ่านไม่ได้ชั่วคราว = ใช้ค่านี้ (ปิดการส่งไว้ = ยังปิด ไม่หลุดไปส่งด้วย .env) */
  private settings: { row: Row | null; at: number } | null = null;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(DB) private readonly db: Db,
  ) {
    // เวลารอแต่ละขั้นของ SMTP มีเพดาน (คำขอที่ถือธุรกรรมอยู่ไม่ค้างนาน)
    // nodemailer อ่านค่าการเชื่อมต่อจาก URL เท่านั้นเมื่อให้ url (ค่าอื่นข้าง ๆ ถูกทิ้ง) → ใส่เวลารอเป็น query ของ URL
    this.envTransport = config.SMTP_URL ? nodemailer.createTransport(smtpUrlWithTimeouts(config.SMTP_URL)) : null;
    this.key = mailKey(config);
  }

  private get production() {
    return this.config.NODE_ENV === 'production';
  }

  /**
   * แถวตั้งค่าจากฐานข้อมูล (จำไว้ 5 วิ) · อ่านไม่ได้ = ใช้แถวล่าสุดที่อ่านได้ ·
   * ยังไม่เคยอ่านได้เลย = ใช้ค่าใน .env (อีเมลไม่หยุดเพราะฐานข้อมูลสะดุดชั่วคราว)
   */
  private async row(): Promise<Row | null> {
    if (this.settings && Date.now() - this.settings.at < SETTINGS_TTL_MS) return this.settings.row;
    try {
      const r = await this.db.execute<Row>(sql`select * from auth.mail_settings()`);
      this.settings = { row: r.rows[0] ?? null, at: Date.now() };
      return this.settings.row;
    } catch (e) {
      this.log.warn(`mail settings read failed: ${(e as Error).name}`);
      return this.settings?.row ?? null;
    }
  }

  /** หน้า ops บันทึก/เปิด-ปิดแล้ว = อ่านใหม่ทันที (เครื่องอื่นตามมาภายใน 5 วิ) · ยังจำแถวเดิมไว้เผื่ออ่านไม่ได้ */
  forget() {
    if (this.settings) this.settings.at = 0;
  }

  /** ต่อเซิร์ฟเวอร์อีเมลด้วย IP ที่ตรวจแล้ว (ชื่อเครื่องใช้ตรวจใบรับรอง) · production ห้ามที่อยู่ภายใน/พอร์ตแปลก */
  async transportFor(a: Pick<MailAccount, 'host' | 'port' | 'username' | 'password'>): Promise<Transporter> {
    if (this.production && !(MAIL_PORTS as readonly number[]).includes(a.port)) throw new MailError('mail_host_not_allowed');
    let address: string;
    try {
      // IPv4 ก่อน (container ส่วนใหญ่ไม่มีเส้นทาง IPv6 · DNS อาจตอบ IPv6 มาก่อน)
      const all = isIP(a.host) ? [{ address: a.host }] : await lookup(a.host, { all: true });
      address = (all.find((x) => isIP(x.address) === 4) ?? all[0])!.address;
    } catch {
      throw new MailError('mail_host_not_found');
    }
    if (this.production && isPrivateAddress(address)) throw new MailError('mail_host_not_allowed');
    const tls = mailSecurity(a.port) === 'tls';
    return nodemailer.createTransport({
      host: address,
      port: a.port,
      secure: tls,
      requireTLS: !tls,
      auth: { user: a.username, pass: a.password },
      // ตรวจใบรับรองกับชื่อเครื่องจริง · เครื่องพัฒนา/เทสต์ยอมใบรับรองที่ทำเอง
      tls: { ...(isIP(a.host) ? {} : { servername: a.host }), rejectUnauthorized: this.production },
      ...SMTP_TIMEOUTS,
    });
  }

  private async resolve(): Promise<Resolved> {
    const row = await this.row();
    const enabled = row?.enabled ?? true;
    if (row?.host && row.port && row.username && row.password_sealed && row.from_email) {
      if (!enabled) return { source: 'db', enabled, transport: null, from: '' };
      const stamp = `${new Date(row.updated_at).toISOString()}|${row.password_sealed}`;
      if (!this.cached || this.cached.stamp !== stamp || Date.now() - this.cached.at > TRANSPORT_TTL_MS) {
        const password = this.open(row.password_sealed);
        // ถอดรหัสไม่ได้ (เปลี่ยน CHANNEL_ENC_KEY / ข้อมูลเสีย) = ใช้ .env แทน จนกว่า ops จะใส่รหัสผ่านใหม่
        if (password === null) return this.envResolved(enabled);
        const transport = await this.transportFor({ host: row.host, port: row.port, username: row.username, password });
        this.cached?.transport.close();
        this.cached = { stamp, at: Date.now(), transport, from: { name: row.from_name ?? '', address: row.from_email } };
      }
      return { source: 'db', enabled, transport: this.cached.transport, from: this.cached.from };
    }
    return this.envResolved(enabled);
  }

  private envResolved(enabled: boolean): Resolved {
    return { source: this.envTransport ? 'env' : 'none', enabled, transport: this.envTransport, from: this.config.MAIL_FROM ?? 'no-reply@localhost' };
  }

  /** ถอดรหัสผ่านที่เก็บไว้ · ไม่ได้ = null */
  open(sealed: string): string | null {
    try {
      return openSecret(this.key, sealed);
    } catch {
      this.log.warn('mail password cannot be decrypted (CHANNEL_ENC_KEY changed?)');
      return null;
    }
  }

  /** ส่งอีเมลได้จริงไหม (production ต้องมีบัญชี · ops ไม่ได้ปิด) */
  async isEnabled(): Promise<boolean> {
    const row = await this.row();
    if (row && !row.enabled) return false;
    const dbOk = !!row?.host && !!row.password_sealed && this.open(row.password_sealed) !== null;
    return dbOk || !!this.envTransport || !this.production;
  }

  /** คืน true = ส่ง/เก็บแล้ว · false = ส่งไม่ได้ (ไม่โยน error ให้ผู้เรียกตอบเหมือนเดิมได้) */
  async send(mail: Mail): Promise<boolean> {
    return (await this.sendDetailed(mail)).ok;
  }

  /** เหมือน send แต่บอกสาเหตุ (หน้า ops ส่งทดสอบ) */
  async sendDetailed(mail: Mail): Promise<{ ok: true; source: MailSource; response: string | null } | { ok: false; code: MailFailure }> {
    let source: MailSource = 'none';
    try {
      const r = await this.resolve();
      source = r.source;
      if (!r.enabled) return { ok: false, code: 'mail_disabled' };
      if (r.transport) {
        // เส้นตายตามนาฬิกา 20 วิ · เกิน = ถือว่าส่งไม่ได้ (ผู้เรียกย้อนกลับ/ลองใหม่)
        const info = (await withDeadline(r.transport.sendMail({ from: r.from, to: mail.to, subject: mail.subject, text: mail.text }))) as { response?: unknown };
        await this.count('sent');
        return { ok: true, source, response: typeof info?.response === 'string' ? info.response.slice(0, 40) : null };
      }
      if (this.production) return { ok: false, code: 'mail_not_configured' };
      await this.valkey.multi().lpush(DEV_MAIL_KEY, JSON.stringify({ ...mail, at: new Date().toISOString() })).ltrim(DEV_MAIL_KEY, 0, 199).exec();
      return { ok: true, source, response: null };
    } catch (e) {
      const code = mailFailure(e);
      this.log.warn(`mail send failed: ${code} (${source})`);
      await this.count('failed', code);
      return { ok: false, code };
    }
  }

  /** ทดสอบเข้าสู่ระบบอีเมล (ไม่ส่งอีเมล) · ไม่ผ่าน = โยน MailError */
  async verify(a: Pick<MailAccount, 'host' | 'port' | 'username' | 'password'>): Promise<void> {
    let transport: Transporter | null = null;
    try {
      transport = await this.transportFor(a);
      await withDeadline(transport.verify());
    } catch (e) {
      throw new MailError(mailFailure(e));
    } finally {
      transport?.close();
    }
  }

  /** สถิติรายวัน (Valkey · เก็บ 9 วัน) + ส่งไม่ได้ครั้งล่าสุด · นับไม่ได้ไม่กระทบการส่ง */
  private async count(kind: 'sent' | 'failed', code?: MailFailure) {
    try {
      const k = `mail:stat:${bkkDate(new Date())}`;
      const m = this.valkey.multi().hincrby(k, kind, 1).expire(k, 9 * 86_400);
      if (code) m.set('mail:last-fail', JSON.stringify({ at: new Date().toISOString(), code }), 'EX', 30 * 86_400);
      await m.exec();
    } catch {
      /* นับไม่ได้ไม่เป็นไร */
    }
  }

  /** อ่านไม่ได้ (Valkey ล่ม) = เลข 0 · หน้า ops ยังใช้งานได้ */
  async stats(): Promise<{ today: { sent: number; failed: number }; week: { sent: number; failed: number }; lastFailure: { at: string; code: MailFailure } | null }> {
    try {
      return await this.readStats();
    } catch {
      return { today: { sent: 0, failed: 0 }, week: { sent: 0, failed: 0 }, lastFailure: null };
    }
  }

  private async readStats(): Promise<{ today: { sent: number; failed: number }; week: { sent: number; failed: number }; lastFailure: { at: string; code: MailFailure } | null }> {
    const days = Array.from({ length: STAT_DAYS }, (_, i) => bkkDate(new Date(Date.now() - i * 86_400_000)));
    const m = this.valkey.multi();
    for (const d of days) m.hmget(`mail:stat:${d}`, 'sent', 'failed');
    m.get('mail:last-fail');
    const res = (await m.exec()) ?? [];
    const per = days.map((_, i) => {
      const [s, f] = (res[i]?.[1] as Array<string | null> | undefined) ?? [null, null];
      return { sent: Number(s ?? 0), failed: Number(f ?? 0) };
    });
    const raw = res[days.length]?.[1] as string | null | undefined;
    let lastFailure: { at: string; code: MailFailure } | null = null;
    try {
      lastFailure = raw ? (JSON.parse(raw) as { at: string; code: MailFailure }) : null;
    } catch {
      lastFailure = null;
    }
    return {
      today: per[0] ?? { sent: 0, failed: 0 },
      week: per.reduce((a, b) => ({ sent: a.sent + b.sent, failed: a.failed + b.failed }), { sent: 0, failed: 0 }),
      lastFailure,
    };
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

/** เวลารอของ SMTP (มิลลิวินาที) ใส่ใน URL ถ้ายังไม่ได้กำหนด · nodemailer แปลง query เป็นค่าการเชื่อมต่อ */
export const SMTP_TIMEOUTS = { connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 8_000 } as const;
export function smtpUrlWithTimeouts(url: string): string {
  // ใช้ตัวแยก URL (คง user/รหัส ที่ encode แล้ว · query เดิมทุกค่า · fragment) · เพิ่มเฉพาะค่าที่ยังไม่ได้ตั้ง
  const u = new URL(url);
  for (const [k, v] of Object.entries(SMTP_TIMEOUTS)) if (!u.searchParams.has(k)) u.searchParams.set(k, String(v));
  return u.toString();
}

/** บัญชีจาก SMTP_URL/MAIL_FROM (ค่าเดิมที่ตั้งด้วยสคริปต์) · ใช้แสดงในหน้า ops และเป็นรหัสผ่านเดิมตอนย้ายมาตั้งที่หน้านั้น */
export function envMailAccount(config: Config): MailAccount | null {
  if (!config.SMTP_URL) return null;
  try {
    const u = new URL(config.SMTP_URL);
    const port = Number(u.port || (u.protocol === 'smtps:' ? 465 : 587));
    const from = (config.MAIL_FROM ?? '').trim();
    const m = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(from);
    return {
      host: u.hostname,
      port,
      username: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      fromName: m ? m[1]!.trim() : '',
      fromEmail: m ? m[2]!.trim() : from,
    };
  } catch {
    return null;
  }
}
