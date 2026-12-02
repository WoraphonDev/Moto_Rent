import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Put, UseGuards } from '@nestjs/common';
import { mailSettings, operators, platformAuditLog, type Db } from '@rental/db';
import { desc, eq, like } from 'drizzle-orm';
import { z } from 'zod';
import { sealSecret } from '../auth/totp.js';
import { AppError, parse } from '../common/http.js';
import { RateLimiter } from '../common/rate-limit.js';
import { CONFIG, type Config } from '../config.js';
import { PLATFORM_DB } from '../infra.js';
import { envMailAccount, Mailer, MailError, mailKey, mailSecurity, maskEmail, type MailAccount } from '../mail/mailer.js';
import { opsAudit } from './audit.js';
import { Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { requirePlatformDb } from './platform-db.js';

const host = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{3,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/);
// ชื่อผู้ส่ง: นับเป็นตัวอักษร (ภาษาไทยได้) · ห้ามอักขระควบคุม (กันแทรกหัวอีเมล)
// eslint-disable-next-line no-control-regex
const fromName = z.string().trim().min(1).max(80).refine((s) => !/[\u0000-\u001f\u007f]/.test(s));
const accountBody = z.object({
  host,
  port: z.number().int().min(1).max(65535),
  username: z.string().trim().min(1).max(200),
  /** ไม่ส่ง = ใช้รหัสเดิม (ได้เฉพาะเมื่อเซิร์ฟเวอร์และชื่อผู้ใช้เดิม) */
  password: z.string().max(200).optional(),
  fromName,
  fromEmail: z.string().trim().toLowerCase().max(200).pipe(z.email()),
});
const sendBody = z.object({ to: z.string().trim().toLowerCase().max(200).pipe(z.email()) });
const enabledBody = z.object({ enabled: z.boolean() });

// ทดสอบ/บันทึก/ส่งทดสอบ ต่อเซิร์ฟเวอร์ภายนอก · จำกัดต่อคน 30 ครั้ง/ชม.
const LIMIT = 30;

type SettingsRow = typeof mailSettings.$inferSelect;

/** ops › ตั้งค่า › อีเมลระบบ (admin) · บัญชีกลางที่ทุกร้านใช้ส่งใบเสร็จ/ยืนยันอีเมล/กู้บัญชี */
@Controller('v1/ops/settings/mail')
@UseGuards(OperatorGuard)
@OpsRoles('admin')
export class OpsSettingsController {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  private async row(): Promise<SettingsRow | null> {
    const [r] = await this.db.select().from(mailSettings).where(eq(mailSettings.id, true));
    return r ?? null;
  }

  private static hasAccount(r: SettingsRow | null): r is SettingsRow & { host: string; port: number; username: string; passwordSealed: string; fromName: string; fromEmail: string } {
    return !!r?.host && !!r.port && !!r.username && !!r.passwordSealed && !!r.fromEmail;
  }

  /**
   * บัญชีที่ใช้อยู่ตอนนี้ (หน้านี้ → .env) · รหัสผ่านถอดเมื่อจำเป็นเท่านั้น (password()) ·
   * ถอดไม่ได้ (เปลี่ยน CHANNEL_ENC_KEY) = ถือว่าไม่มีรหัสเดิม → ให้พิมพ์ใหม่ได้ ไม่ใช่ 500
   */
  private current(r: SettingsRow | null): (Omit<MailAccount, 'password'> & { password: () => string | null }) | null {
    if (OpsSettingsController.hasAccount(r)) {
      const sealed = r.passwordSealed;
      return { host: r.host, port: r.port, username: r.username, fromName: r.fromName, fromEmail: r.fromEmail, password: () => this.mailer.open(sealed) };
    }
    const env = envMailAccount(this.config);
    return env ? { ...env, password: () => env.password || null } : null;
  }

  /** รหัสผ่านที่จะใช้: พิมพ์ใหม่ หรือรหัสเดิม (เฉพาะเซิร์ฟเวอร์+ชื่อผู้ใช้เดิม · กันชี้ไปเซิร์ฟเวอร์อื่นแล้วรหัสเดิมหลุดไป) */
  private account(input: z.infer<typeof accountBody>, cur: ReturnType<OpsSettingsController['current']>): MailAccount {
    // ไม่ตัดช่องว่างหัวท้าย (รหัสจริงมีได้) · App password ของ Google แสดงเป็น 4 กลุ่มเว้นวรรค = ตัดช่องว่างทั้งหมดให้
    let password = input.password ?? '';
    if (input.host === 'smtp.gmail.com') password = password.replace(/\s+/g, '');
    if (!password.trim()) {
      const kept = cur && cur.host.toLowerCase() === input.host && cur.username === input.username ? cur.password() : null;
      if (!kept) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'mail_password_required');
      password = kept;
    }
    return { host: input.host, port: input.port, username: input.username, password, fromName: input.fromName, fromEmail: input.fromEmail };
  }

  private async verify(a: MailAccount) {
    try {
      await this.mailer.verify(a);
    } catch (e) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, e instanceof MailError ? e.code : 'mail_failed');
    }
  }

  private async view() {
    const r = await this.row();
    const env = envMailAccount(this.config);
    const fromDb = OpsSettingsController.hasAccount(r);
    const acc = fromDb ? { host: r.host, port: r.port, username: r.username, fromName: r.fromName, fromEmail: r.fromEmail } : env;
    const [by] = r?.updatedBy ? await this.db.select({ name: operators.displayName }).from(operators).where(eq(operators.id, r.updatedBy)) : [];
    const history = await this.db
      .select({ at: platformAuditLog.at, action: platformAuditLog.action, detail: platformAuditLog.detail, by: operators.displayName })
      .from(platformAuditLog)
      .leftJoin(operators, eq(operators.id, platformAuditLog.operatorId))
      .where(like(platformAuditLog.action, 'settings.mail.%'))
      .orderBy(desc(platformAuditLog.at), desc(platformAuditLog.id))
      .limit(6);
    return {
      source: fromDb ? 'db' : env ? 'env' : 'none',
      enabled: r?.enabled ?? true,
      account: acc
        ? {
            host: acc.host,
            port: acc.port,
            security: mailSecurity(acc.port),
            username: acc.username,
            fromName: acc.fromName,
            fromEmail: acc.fromEmail,
            // รหัสเดิมใช้ได้ไหม (ถอดรหัสได้ / .env มีรหัส) · ไม่ได้ = หน้าเว็บให้พิมพ์ใหม่
            hasPassword: fromDb ? this.mailer.open(r.passwordSealed) !== null : !!env?.password,
          }
        : null,
      envFallback: !!env,
      updatedAt: fromDb ? r.updatedAt : null,
      updatedBy: fromDb ? (by?.name ?? null) : null,
      lastTest: r?.lastTestAt ? { at: r.lastTestAt, ok: !!r.lastTestOk } : null,
      stats: await this.mailer.stats(),
      history: history.map((h) => ({ at: h.at, action: h.action.replace('settings.mail.', ''), by: h.by, detail: h.detail })),
    };
  }

  @Get()
  get() {
    return this.view();
  }

  /** ทดสอบเข้าสู่ระบบอีเมลด้วยค่าที่กรอก (ไม่บันทึก · ไม่ส่งอีเมล) */
  @Post('test')
  @HttpCode(HttpStatus.OK)
  async test(@Ops() o: OpsCtx, @Body() body: unknown) {
    const input = parse(accountBody, body);
    await this.limiter.hit('ops-mail', o.operatorId, LIMIT, 3600);
    await this.verify(this.account(input, this.current(await this.row())));
    return { ok: true };
  }

  /** บันทึก = ทดสอบผ่านก่อนเสมอ (ค่าที่ต่อไม่ได้ไม่ถูกบันทึก · ระบบส่งด้วยค่าเดิมต่อ) · ใช้ทันทีไม่ต้อง deploy */
  @Put()
  async save(@Ops() o: OpsCtx, @Body() body: unknown) {
    const input = parse(accountBody, body);
    await this.limiter.hit('ops-mail', o.operatorId, LIMIT, 3600);
    const before = await this.row();
    const cur = this.current(before);
    const a = this.account(input, cur);
    await this.verify(a);
    const values = {
      host: a.host,
      port: a.port,
      username: a.username,
      passwordSealed: sealSecret(mailKey(this.config), a.password),
      fromName: a.fromName,
      fromEmail: a.fromEmail,
      lastTestAt: new Date(),
      lastTestOk: true,
      updatedBy: o.operatorId,
      updatedAt: new Date(),
    };
    await this.db.transaction(async (tx) => {
      await tx
        .insert(mailSettings)
        .values({ id: true, ...values })
        .onConflictDoUpdate({ target: mailSettings.id, set: values });
      // ไม่เก็บรหัสผ่านในประวัติ · บอกแค่ว่าเปลี่ยนไหม
      await opsAudit(tx, o, {
        action: 'settings.mail.update',
        entityType: 'mail_settings',
        detail: {
          host: a.host,
          port: a.port,
          username: a.username.includes('@') ? maskEmail(a.username) : `${a.username.slice(0, 1)}••`,
          fromName: a.fromName,
          fromEmail: a.fromEmail,
          passwordChanged: !cur || a.password !== cur.password(),
          from: OpsSettingsController.hasAccount(before) ? 'db' : cur ? 'env' : 'none',
        },
      });
    });
    this.mailer.forget();
    return this.view();
  }

  /** ส่งอีเมลทดสอบ 1 ฉบับด้วยบัญชีที่ใช้อยู่จริง */
  @Post('send-test')
  @HttpCode(HttpStatus.OK)
  async sendTest(@Ops() o: OpsCtx, @Body() body: unknown) {
    const { to } = parse(sendBody, body);
    await this.limiter.hit('ops-mail', o.operatorId, LIMIT, 3600);
    const at = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
    const r = await this.mailer.sendDetailed({
      to,
      subject: 'อีเมลทดสอบจากระบบเช่า',
      text: `อีเมลนี้ส่งจากหน้า ops › ตั้งค่า › อีเมลระบบ โดย ${o.displayName} (${at})\n\nถ้าได้รับอีเมลนี้ แปลว่าระบบส่งใบเสร็จ ยืนยันอีเมล และกู้บัญชีได้ตามปกติ`,
    });
    const now = new Date();
    await this.db.transaction(async (tx) => {
      // บันทึกผลทดสอบเฉพาะการส่งจริง (ไม่นับตอนปิดอยู่/ยังไม่ตั้ง)
      if (r.ok || (r.code !== 'mail_disabled' && r.code !== 'mail_not_configured')) {
        await tx
          .insert(mailSettings)
          .values({ id: true, lastTestAt: now, lastTestOk: r.ok })
          .onConflictDoUpdate({ target: mailSettings.id, set: { lastTestAt: now, lastTestOk: r.ok } });
      }
      await opsAudit(tx, o, { action: 'settings.mail.test_send', entityType: 'mail_settings', detail: { to: maskEmail(to), ok: r.ok, ...(r.ok ? {} : { code: r.code }) } });
    });
    // ปิดอยู่/ยังไม่ตั้ง = สถานะระบบ (409) · ส่งแล้วไม่ผ่าน = 422
    if (!r.ok) throw new AppError(r.code === 'mail_disabled' || r.code === 'mail_not_configured' ? HttpStatus.CONFLICT : HttpStatus.UNPROCESSABLE_ENTITY, r.code);
    return { ok: true, source: r.source, response: r.response };
  }

  /** เปิด/ปิดการส่งอีเมลทั้งระบบ (ทุกแหล่ง รวม .env) */
  @Put('enabled')
  async setEnabled(@Ops() o: OpsCtx, @Body() body: unknown) {
    const { enabled } = parse(enabledBody, body);
    await this.db.transaction(async (tx) => {
      const [prev] = await tx.select({ enabled: mailSettings.enabled }).from(mailSettings).where(eq(mailSettings.id, true)).for('update');
      if ((prev?.enabled ?? true) === enabled) return;
      // ไม่แตะ updatedAt/updatedBy (= การบันทึกบัญชีครั้งล่าสุด) · ใครเปิด/ปิดดูในประวัติ
      await tx.insert(mailSettings).values({ id: true, enabled }).onConflictDoUpdate({ target: mailSettings.id, set: { enabled } });
      await opsAudit(tx, o, { action: enabled ? 'settings.mail.enable' : 'settings.mail.disable', entityType: 'mail_settings' });
    });
    this.mailer.forget();
    return this.view();
  }
}
