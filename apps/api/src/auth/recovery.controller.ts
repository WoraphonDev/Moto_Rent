import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { withTenant, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { AppError, parse, pgError } from '../common/http.js';
import { clientKey, RateLimiter } from '../common/rate-limit.js';
import { CONFIG, totpKey, type Config } from '../config.js';
import { DB } from '../infra.js';
import { Mailer, maskEmail } from '../mail/mailer.js';
import { AuthService } from './auth.service.js';
import { Auth, Roles, type AuthCtx } from './context.js';
import { hashPassword, newToken, tokenHash } from './crypto.js';
import { passwordProblems, passwordSchema } from './password-policy.js';
import { SessionGuard } from './session.guard.js';
import { backupHash, matchTotp, newBackupCodes, newTotpSecret, openSecret, otpauthUri, sealSecret } from './totp.js';
import { TotpService } from './totp.service.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
const tokenOf = (t: string) => {
  if (!TOKEN_RE.test(t)) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
  return tokenHash(t);
};
const idBody = z.object({ identifier: z.string().trim().min(3).max(254) });
const pwBody = z.object({ password: passwordSchema() });
const completeBody = z.object({ password: passwordSchema(), code: z.string().trim().regex(/^\d{6}$/) });
const tokenBody = z.object({ token: z.string().regex(TOKEN_RE) });
const changeBody = z.object({
  email: z.string().trim().toLowerCase().max(254).email('email_format'),
  password: z.string().min(1).max(128),
  code: z.string().trim().max(10).optional(),
  backupCode: z.string().trim().max(20).optional(),
});

/**
 * B8 · อีเมลเจ้าของ + กู้บัญชีด้วยอีเมล (AUTH-06/07/08 · SET อีเมล · Q1-B อนุมัติ 2026-11-23)
 * - ขอกู้ตอบเหมือนกันเสมอ (ไม่บอกว่ามีบัญชีไหม) · จำกัดจำนวนครั้ง · token เป็น hash ใช้ครั้งเดียว
 * - ลืมรหัสผ่าน: ตั้งใหม่ได้ทันที 2 ชั้นยังเปิด · มือถือหาย: รอ 72 ชม. แจ้งทุกช่องทาง ยกเลิกได้
 * - ไม่มี token/อีเมลเต็มใน log
 */
@Controller('v1/auth')
export class RecoveryController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly limiter: RateLimiter,
    private readonly mailer: Mailer,
    private readonly auth: AuthService,
    private readonly totp: TotpService,
  ) {}

  private link(path: string) {
    return `${this.config.WEB_ORIGIN}${path}`;
  }

  // ---------- อีเมลของฉัน ----------

  @Get('email')
  @UseGuards(SessionGuard)
  async emailState(@Auth() a: AuthCtx) {
    const [r] = (await this.db.execute<{ email: string | null; verified: boolean; changed_at: Date | null; pending_change: string | null }>(sql`select * from auth.email_state(${a.userId})`)).rows;
    return {
      email: r?.email ?? null,
      masked: r?.email ? maskEmail(r.email) : null,
      verified: !!r?.verified,
      changedAt: r?.changed_at ?? null,
      pendingChange: r?.pending_change ? maskEmail(r.pending_change) : null,
      mailEnabled: await this.mailer.isEnabled(),
    };
  }

  @Post('email/resend')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async resend(@Auth() a: AuthCtx) {
    await this.limiter.hit('email-verify', a.userId, 3, 3600);
    const sent = await this.auth.sendEmailVerification(a.userId);
    return { sent };
  }

  @Post('email/verify')
  @HttpCode(200)
  async verify(@Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('email-link', clientKey(req), 30, 3600);
    const { token } = parse(tokenBody, body);
    const [r] = (await this.db.execute<{ ok: boolean }>(sql`select auth.email_verify(${tokenHash(token)}) as ok`)).rows;
    if (!r?.ok) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { status: 'verified' };
  }

  /** เปลี่ยนอีเมล (เจ้าของ) · รหัสผ่าน + 2 ชั้น · ลิงก์ยืนยันไปอีเมลใหม่ */
  @Post('email/change')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @Roles('owner')
  async change(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(changeBody, body);
    await this.limiter.hit('email-change', a.userId, 5, 3600);
    await this.totp.reauth(a, input.password, { code: input.code, backupCode: input.backupCode });
    const token = newToken();
    try {
      // คำขอ + audit ในธุรกรรมเดียว
      await withTenant(this.db, a, async (tx) => {
        await tx.execute(sql`select auth.email_change_request(${a.userId}, ${input.email}, ${tokenHash(token)})`);
        await audit(tx, a, { action: 'auth.email_change_requested', entityType: 'user', entityId: a.userId, risk: 'risky' });
      });
    } catch (e) {
      const pe = pgError(e);
      if (pe.code === '23505') throw new AppError(HttpStatus.CONFLICT, 'email_taken');
      if (pe.code === '23514') throw new AppError(HttpStatus.BAD_REQUEST, 'email_format');
      throw e;
    }
    const sent = await this.mailer.send({
      to: input.email,
      subject: 'ยืนยันอีเมลใหม่ของบัญชีเจ้าของร้าน',
      text: `กดลิงก์นี้ภายใน 24 ชั่วโมงเพื่อใช้อีเมลนี้กับบัญชีเจ้าของร้าน\n\n${this.link(`/email-change/${token}`)}\n\nถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร`,
    });
    return { sent, to: maskEmail(input.email) };
  }

  /** ยืนยันอีเมลใหม่ · อีเมลเดิมได้ลิงก์ยกเลิก (72 ชม.) */
  @Post('email/change/confirm')
  @HttpCode(200)
  async changeConfirm(@Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('email-link', clientKey(req), 30, 3600);
    const { token } = parse(tokenBody, body);
    const cancel = newToken();
    // เปลี่ยน + ส่งลิงก์ยกเลิกไปอีเมลเดิมในธุรกรรมเดียว: ส่งไม่ได้ = ไม่เปลี่ยน (ลิงก์ยืนยันยังใช้ได้ ลองใหม่ได้)
    await this.db.transaction(async (tx) => {
      const [r] = (await tx.execute<{ user_id: string; old_email: string | null; new_email: string }>(sql`select * from auth.email_change_confirm(${tokenHash(token)}, ${tokenHash(cancel)})`)).rows;
      if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
      if (r.old_email) {
        const sent = await this.mailer.send({
          to: r.old_email,
          subject: 'อีเมลของบัญชีเจ้าของร้านถูกเปลี่ยน',
          text: `อีเมลของบัญชีเจ้าของร้านถูกเปลี่ยนเป็น ${maskEmail(r.new_email)}\n\nถ้าไม่ใช่คุณ กดลิงก์นี้ภายใน 72 ชั่วโมงเพื่อยกเลิกและออกจากระบบทุกเครื่อง:\n${this.link(`/email-cancel/${cancel}`)}`,
        });
        if (!sent) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'mail_failed');
      }
    });
    return { status: 'changed' };
  }

  @Post('email/change/cancel')
  @HttpCode(200)
  async changeCancel(@Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('email-link', clientKey(req), 30, 3600);
    const { token } = parse(tokenBody, body);
    const [r] = (await this.db.execute<{ uid: string | null }>(sql`select auth.email_change_cancel(${tokenHash(token)}) as uid`)).rows;
    if (!r?.uid) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { status: 'cancelled' };
  }

  // ---------- กู้บัญชีเจ้าของ ----------

  /** AUTH-06 ขอลิงก์ · ตอบเหมือนกันเสมอ */
  @Post('recovery')
  @HttpCode(202)
  async request(@Body() body: unknown, @Req() req: Request) {
    const { identifier } = parse(idBody, body);
    await this.limiter.hit('recovery-ip', clientKey(req), 10, 3600);
    await this.limiter.hit('recovery-id', identifier.toLowerCase(), 3, 3600);
    const token = newToken();
    const [r] = (await this.db.execute<{ email: string; display_name: string }>(sql`select * from auth.recovery_start(${identifier}, ${tokenHash(token)}, ${req.ip ?? null})`)).rows;
    if (r) {
      // ไม่รอผลส่ง (เวลาตอบเท่ากันทั้งมี/ไม่มีบัญชี)
      void this.mailer.send({
        to: r.email,
        subject: 'ลิงก์กู้บัญชีเจ้าของร้าน',
        text: `มีคำขอกู้บัญชีเจ้าของร้าน (${r.display_name})\nลิงก์นี้ใช้ได้ครั้งเดียว ภายใน 30 นาที:\n\n${this.link(`/recover/${token}`)}\n\nถ้าไม่ใช่คุณ ไม่ต้องทำอะไร บัญชียังไม่เปลี่ยน`,
      });
    }
    return { status: 'sent' };
  }

  @Get('recovery/:token')
  async lookup(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    const [r] = (await this.db.execute<{ stage: string | null; username: string; wait_until: Date | null }>(sql`select * from auth.recovery_lookup(${tokenOf(token)})`)).rows;
    if (!r?.stage) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { stage: r.stage, username: r.username, waitUntil: r.wait_until };
  }

  /** ลืมรหัสผ่านอย่างเดียว · 2 ชั้นยังเปิด · ทุกเครื่องออกจากระบบ */
  @Post('recovery/:token/password')
  @HttpCode(200)
  async resetPassword(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    const { password } = parse(pwBody, body);
    const h = tokenOf(token);
    const [look] = (await this.db.execute<{ stage: string | null; username: string }>(sql`select * from auth.recovery_lookup(${h})`)).rows;
    if (look?.stage !== 'choose') throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    const problems = passwordProblems(password, [look.username]);
    if (problems.length) throw new AppError(HttpStatus.BAD_REQUEST, 'weak_password', { problems });
    const [r] = (await this.db.execute<{ uid: string | null }>(sql`select auth.recovery_reset_password(${h}, ${await hashPassword(password)}) as uid`)).rows;
    if (!r?.uid) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { status: 'password_reset' };
  }

  /** มือถือ 2 ชั้นหาย: เริ่มรอ 72 ชม. · แจ้งอีเมล (มีลิงก์ยกเลิก) + ทุกเครื่องของเจ้าของ */
  @Post('recovery/:token/wait')
  @HttpCode(200)
  async startWait(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    // ครบ 72 ชม. แล้วงานเบื้องหลังเป็นคนส่งลิงก์ใหม่ · ไม่ได้ตั้งงานเบื้องหลัง = ไม่รับคำขอที่จะค้างตลอดไป
    if (!this.config.DATABASE_WORKER_URL) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'recovery_unavailable');
    const cancel = newToken();
    // เริ่มรอ + ส่งลิงก์ยกเลิกในธุรกรรมเดียว: ส่งไม่ได้ = ยังไม่เริ่มรอ (ลองใหม่ได้ด้วยลิงก์เดิม)
    const r = await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute<{ user_id: string; email: string; wait_until: Date }>(sql`select * from auth.recovery_start_wait(${tokenOf(token)}, ${tokenHash(cancel)})`)).rows;
      if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
      const sent = await this.mailer.send({
        to: row.email,
        subject: 'มีคำขอกู้บัญชีเจ้าของร้าน · รอ 72 ชั่วโมง',
        text: `มีคำขอตั้งรหัสผ่านและยืนยันตัวตน 2 ชั้นใหม่ของบัญชีเจ้าของร้าน\nจะทำได้ตั้งแต่ ${new Date(row.wait_until).toISOString()} (เราจะส่งลิงก์ใหม่เมื่อครบเวลา)\n\nถ้าไม่ใช่คุณ กดลิงก์นี้เพื่อยกเลิกทันที:\n${this.link(`/recover/cancel/${cancel}`)}`,
      });
      if (!sent) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'mail_failed');
      return row;
    });
    return { status: 'waiting', waitUntil: r.wait_until };
  }

  @Post('recovery/cancel/:token')
  @HttpCode(200)
  async cancelByLink(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    const [r] = (await this.db.execute<{ uid: string | null }>(sql`select auth.recovery_cancel(${tokenOf(token)}, null, 'email_link') as uid`)).rows;
    if (!r?.uid) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { status: 'cancelled' };
  }

  /** ครบ 72 ชม.: เริ่มตั้ง 2 ชั้นใหม่ (คืน secret สำหรับ QR) */
  @Post('recovery/:token/begin')
  @HttpCode(200)
  async begin(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    const h = tokenOf(token);
    const [look] = (await this.db.execute<{ stage: string | null; username: string }>(sql`select * from auth.recovery_lookup(${h})`)).rows;
    if (look?.stage !== 'ready') throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    const secret = newTotpSecret();
    const [ok] = (await this.db.execute<{ r: boolean | null }>(sql`select auth.recovery_set_secret(${h}, ${sealSecret(totpKey(this.config), secret)}) as r`)).rows;
    if (!ok?.r) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { secret, uri: otpauthUri('Rental · กู้บัญชี', look.username, secret) };
  }

  /** ตั้งรหัสผ่าน + 2 ชั้นใหม่ + รหัสสำรองใหม่ ในธุรกรรมเดียว · คืนรหัสสำรอง (แสดงครั้งเดียว) */
  @Post('recovery/:token/complete')
  @HttpCode(200)
  async complete(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('recovery-link', clientKey(req), 60, 3600);
    const input = parse(completeBody, body);
    const h = tokenOf(token);
    const [look] = (await this.db.execute<{ stage: string | null; username: string }>(sql`select * from auth.recovery_lookup(${h})`)).rows;
    if (look?.stage !== 'ready') throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    const problems = passwordProblems(input.password, [look.username]);
    if (problems.length) throw new AppError(HttpStatus.BAD_REQUEST, 'weak_password', { problems });
    const [s] = (await this.db.execute<{ user_id: string; secret_enc: string | null }>(sql`select * from auth.recovery_secret(${h})`)).rows;
    if (!s?.secret_enc) throw new AppError(HttpStatus.CONFLICT, 'totp_setup_not_started');
    const step = matchTotp(openSecret(totpKey(this.config), s.secret_enc), input.code);
    if (step === null) throw new AppError(HttpStatus.BAD_REQUEST, 'totp_invalid');
    const codes = newBackupCodes();
    const [r] = (
      await this.db.execute<{ uid: string | null }>(
        sql`select auth.recovery_complete(${h}, ${await hashPassword(input.password)}, ${s.secret_enc}, ${step}, ${sql`array[${sql.join(codes.map((c) => sql`${backupHash(c)}`), sql`, `)}]::text[]`}) as uid`,
      )
    ).rows;
    if (!r?.uid) throw new AppError(HttpStatus.NOT_FOUND, 'link_invalid');
    return { status: 'recovered', backupCodes: codes };
  }

  // ---------- เครื่องที่ยังเข้าอยู่ ----------

  /** แถบแดง "มีคำขอกู้บัญชีเจ้าของ" (เฉพาะเจ้าของคนนั้น) */
  @Get('recovery-pending')
  @UseGuards(SessionGuard)
  async pending(@Auth() a: AuthCtx) {
    const [r] = (await this.db.execute<{ id: string; created_at: Date; wait_until: Date | null; status: string }>(sql`select * from auth.recovery_pending(${a.userId})`)).rows;
    return { pending: r ? { requestedAt: r.created_at, waitUntil: r.wait_until, status: r.status } : null };
  }

  @Post('recovery-pending/cancel')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async cancelMine(@Auth() a: AuthCtx) {
    const [r] = (await this.db.execute<{ uid: string | null }>(sql`select auth.recovery_cancel(null, ${a.userId}, 'signed_in_device') as uid`)).rows;
    if (!r?.uid) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return { status: 'cancelled' };
  }
}
