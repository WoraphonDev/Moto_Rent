import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { orgs, orgSettings, users, withTenant, type Db } from '@rental/db';
import { eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CONFIG, type Config } from '../config.js';
import { AppError, parse } from '../common/http.js';
import { clientKey, RateLimiter } from '../common/rate-limit.js';
import { DB } from '../infra.js';
import { Mailer } from '../mail/mailer.js';
import { AuthService, SIGNUP_ATTEMPT_RE, type LoginResult } from './auth.service.js';
import { Auth, DEVICE_COOKIE, SESSION_COOKIE, type AuthCtx } from './context.js';
import { newToken, tokenHash } from './crypto.js';
import { passwordProblems, passwordSchema } from './password-policy.js';
import { SessionGuard } from './session.guard.js';

const PENDING_COOKIE = 'rp';
/** ตั๋วรอใส่รหัส 6 หลัก (เจ้าของร้านเข้าจากเครื่องใหม่) */
const TOTP_COOKIE = 'rt';
const DEVICE_COOKIE_DAYS = 400;

const loginBody = z.object({
  identifier: z.string().trim().min(3).max(64),
  password: z.string().min(1).max(128),
  orgId: z.string().uuid().optional(),
  deviceName: z.string().trim().max(60).optional(),
});

const totpBody = z
  .object({
    code: z.string().trim().max(10).optional(),
    backupCode: z.string().trim().max(20).optional(),
  })
  .refine((v) => !!v.code !== !!v.backupCode, 'code_or_backup');

const signupBody = z.object({
  shopName: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'slug_format'),
  username: z
    .string()
    .trim()
    .regex(/^(?=.*[a-zA-Z])[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/, 'username_format'),
  displayName: z.string().trim().min(1).max(60),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{8,15}$/, 'phone_format')
    .optional(),
  /** B8 · Q1-B อีเมลเจ้าของ (บังคับ) · ใช้กู้บัญชีเองเมื่อลืมรหัสผ่าน · ส่งลิงก์ยืนยันหลังสมัคร */
  email: z.string().trim().toLowerCase().max(254).email('email_format'),
  password: passwordSchema(),
  /** B9 · Q8 เลขฉบับข้อกำหนด/ความเป็นส่วนตัวที่ผู้สมัครติ๊กยอมรับ (ต้องตรงฉบับปัจจุบัน) */
  termsVersion: z.string().trim().min(1).max(40),
  /** รหัสคำขอสมัคร (32 ไบต์สุ่ม base64url) · ผูกกับข้อมูลชุดนี้ · ส่งซ้ำแล้วได้ผลของร้านเดิม (ดู AuthService.recoverSignup) */
  attempt: z.string().regex(SIGNUP_ATTEMPT_RE, 'attempt_format').optional(),
});

/** ถามผลของคำขอสมัครที่ไม่รู้ผล (ไม่สร้างร้าน) */
const resolveBody = z.object({
  attempt: z.string().regex(SIGNUP_ATTEMPT_RE, 'attempt_format'),
  password: z.string().min(1).max(128),
});

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: RateLimiter,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) private readonly db: Db,
    private readonly mailer: Mailer,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(loginBody, body);
    const ip = clientKey(req);
    await this.limiter.hit('login-ip', ip, 30, 900);
    // เครื่องที่มี cookie เครื่องไม่นับเพดานต่อชื่อผู้ใช้: คนนอกยิงชื่อเจ้าของร้านรัว ๆ ต้องไม่ทำให้เครื่องที่อนุมัติแล้วเข้าไม่ได้
    // (การเดารหัสยังติดเพดานต่อ IP และการล็อกบัญชีในฐานข้อมูล · ช่วงล็อกเครื่องใหม่ได้คำตอบเหมือนรหัสผิดเสมอ)
    if (!this.deviceSecret(req)) await this.limiter.hit('login-id', input.identifier.toLowerCase(), 10, 900);

    let issuedSecret: string | undefined;
    const result = await this.auth.login(
      { ...input, deviceSecret: this.deviceSecret(req), userAgent: req.get('user-agent'), ip: req.ip ?? null },
      () => (issuedSecret = newToken()),
    );
    if (issuedSecret) this.setDeviceCookie(res, issuedSecret);
    return this.respond(result, res);
  }

  /** เครื่องที่รออนุมัติเรียกซ้ำทุกไม่กี่วินาที */
  @Get('pending')
  async pending(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[PENDING_COOKIE];
    if (typeof token !== 'string') return { status: 'expired' };
    await this.limiter.hit('pending', clientKey(req), 120, 600);
    const result = await this.auth.pendingStatus(token, req.ip ?? null);
    if (result.status === 'expired') {
      res.clearCookie(PENDING_COOKIE, this.cookieBase());
      return result;
    }
    return this.respond(result, res);
  }

  /** เจ้าของร้านเครื่องใหม่: ใส่รหัส 6 หลักจากแอป (หรือรหัสสำรอง) */
  @Post('login/totp')
  @HttpCode(200)
  async loginTotp(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(totpBody, body);
    const token: unknown = req.cookies?.[TOTP_COOKIE];
    if (typeof token !== 'string') throw new AppError(401, 'totp_expired');
    await this.limiter.hit('login-totp', clientKey(req), 20, 900);
    const result = await this.auth.loginTotp(token, input, req.ip ?? null);
    if (result.status === 'expired') {
      res.clearCookie(TOTP_COOKIE, this.cookieBase());
      throw new AppError(401, 'totp_expired');
    }
    res.clearCookie(TOTP_COOKIE, this.cookieBase());
    return this.respond(result, res);
  }

  @Post('signup')
  @HttpCode(201)
  async signup(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(signupBody, body);
    await this.limiter.hit('signup-ip', clientKey(req), 5, 3600);
    const problems = passwordProblems(input.password, [input.username, input.phone, input.slug]);
    if (problems.length) throw new AppError(400, 'weak_password', { problems });
    // ไม่มีรหัสเครื่อง: ใช้รหัสที่ server ทำจากรหัสคำขอ (มีกุญแจ) → ส่งซ้ำ/พร้อมกันจากคำขอเดียวกันได้เครื่องเดียวกัน ไม่ซ้อน
    const secret = this.deviceSecret(req) ?? (input.attempt ? this.auth.signupDeviceSecret(input.attempt) : newToken());
    const { recovered, ...result } = await this.auth.signup(input, secret, { ip: req.ip ?? null, userAgent: req.get('user-agent') });
    // ส่งรหัสเครื่องเฉพาะเมื่อสร้างร้าน/กู้ผลสำเร็จ (ชื่อซ้ำ/พิสูจน์ไม่ได้ = ไม่ได้รหัสเครื่องของร้านนั้น)
    this.setDeviceCookie(res, secret);
    return { ...(this.respond(result, res) as object), ...(recovered ? { recovered: true } : {}) };
  }

  /**
   * ผลของคำขอสมัครที่ไม่รู้ผล (ไม่สร้างร้านใหม่) · 200 not_created / 200 ok (กู้แล้ว) / 409 signup_attempt_unrecoverable
   * โควตาแยกจากการสมัครร้านใหม่ (เพดานสมัคร 5/ชม. ต้องไม่ทำให้เสียทางกู้ที่มีอายุ 30 นาที)
   * กันเดา: ต่อ IP 30/10 นาที + ต่อรหัสคำขอ 10/10 นาที (การเดารหัสผ่านต้องมีรหัสคำขอ 256 บิตก่อน)
   */
  @Post('signup/resolve')
  @HttpCode(200)
  async resolveSignup(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(resolveBody, body);
    await this.limiter.hit('signup-resolve-ip', clientKey(req), 30, 600);
    await this.limiter.hit('signup-resolve-attempt', tokenHash(input.attempt), 10, 600);
    const secret = this.deviceSecret(req) ?? this.auth.signupDeviceSecret(input.attempt);
    const outcome = await this.auth.resolveSignup(input.attempt, input.password, secret, { ip: req.ip ?? null, userAgent: req.get('user-agent') });
    if (outcome.kind === 'not_created') return { status: 'not_created' };
    if (outcome.kind === 'unrecoverable') {
      throw new AppError(HttpStatus.CONFLICT, 'signup_attempt_unrecoverable', { slug: outcome.slug, username: outcome.username });
    }
    this.setDeviceCookie(res, secret);
    return { ...(this.respond(outcome.result, res) as object), recovered: true };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Auth() a: AuthCtx, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(a.sessionId, a.userId, a.orgId);
    res.clearCookie(SESSION_COOKIE, this.cookieBase());
  }

  @Get('me')
  @UseGuards(SessionGuard)
  async me(@Auth() a: AuthCtx) {
    // แถบบัญชีของเจ้าของ (ยังไม่ยืนยันอีเมล · มีคำขอกู้บัญชี) มากับ me เลย = แสดงพร้อมหน้าแรก ไม่โผล่ทีหลังดันหน้าลง
    // ใช้ฟังก์ชัน auth.* ตัวเดียวกับ GET /v1/auth/email และ /recovery-pending · เฉพาะเจ้าของ ไม่ใช่โหมดลูกค้า
    let account: { emailVerified: boolean; mailEnabled: boolean; recoveryPending: { requestedAt: Date; waitUntil: Date | null } | null } | undefined;
    if (a.role === 'owner' && !a.customerModeRentalId) {
      const [es, rs] = await Promise.all([
        this.db.execute<{ verified: boolean }>(sql`select verified from auth.email_state(${a.userId})`),
        this.db.execute<{ created_at: Date; wait_until: Date | null }>(sql`select created_at, wait_until from auth.recovery_pending(${a.userId})`),
      ]);
      const [e] = es.rows;
      const [r] = rs.rows;
      // mailEnabled: เซิร์ฟเวอร์ยังไม่มีบัญชีส่งอีเมล = ไม่ชวนยืนยันอีเมลทุกหน้า (กดแล้วส่งไม่ได้)
      account = { emailVerified: !!e?.verified, mailEnabled: await this.mailer.isEnabled(), recoveryPending: r ? { requestedAt: r.created_at, waitUntil: r.wait_until } : null };
    }
    return withTenant(this.db, a, async (tx) => {
      const [user] = await tx
        .select({ id: users.id, username: users.username, displayName: users.displayName, phone: users.phone })
        .from(users)
        .where(eq(users.id, a.userId));
      const [org] = await tx
        .select({ id: orgs.id, name: orgs.name, slug: orgs.slug, timezone: orgs.timezone, currency: orgs.currency, locale: orgs.locale })
        .from(orgs)
        .where(eq(orgs.id, a.orgId));
      const [full] = await tx.select().from(orgSettings).where(eq(orgSettings.orgId, a.orgId));
      // โหมดลูกค้าเซ็นสัญญา: ส่งเฉพาะที่หน้าเซ็นใช้ (กฎคืนช้า + ช่องทางติดต่อร้าน) · ไม่ส่งเพดานส่วนลด/เงินสดในลิ้นชัก ฯลฯ ให้เครื่องที่ลูกค้าถือ
      const settings =
        a.customerModeRentalId && full
          ? {
              lateGraceMinutes: full.lateGraceMinutes,
              lateHalfDayUntilMinutes: full.lateHalfDayUntilMinutes,
              contactWhatsapp: full.contactWhatsapp,
              contactPhone: full.contactPhone,
              contactLine: full.contactLine,
              contactMessenger: full.contactMessenger,
              contactInstagram: full.contactInstagram,
            }
          : full;
      return { user, org, role: a.role, deviceId: a.deviceId, customerModeRentalId: a.customerModeRentalId, settings, ...(account ? { account } : {}) };
    });
  }

  private respond(result: LoginResult, res: Response) {
    if (result.status === 'ok') {
      res.cookie(SESSION_COOKIE, result.sessionToken, { ...this.cookieBase(), expires: result.expiresAt });
      res.clearCookie(PENDING_COOKIE, this.cookieBase());
      return { status: 'ok', orgId: result.orgId, userId: result.userId, role: result.role };
    }
    if (result.status === 'device_pending') {
      res.cookie(PENDING_COOKIE, result.pendingToken, { ...this.cookieBase(), maxAge: result.expiresInSeconds * 1000 });
      res.status(202);
      return { status: 'device_pending', deviceId: result.deviceId, approvalCode: result.approvalCode, expiresInSeconds: result.expiresInSeconds };
    }
    if (result.status === 'totp_required') {
      res.cookie(TOTP_COOKIE, result.pendingToken, { ...this.cookieBase(), maxAge: result.expiresInSeconds * 1000 });
      res.status(202);
      return { status: 'totp_required', expiresInSeconds: result.expiresInSeconds };
    }
    return result;
  }

  private deviceSecret(req: Request): string | undefined {
    const v: unknown = req.cookies?.[DEVICE_COOKIE];
    return typeof v === 'string' && v.length >= 20 ? v : undefined;
  }

  private setDeviceCookie(res: Response, secret: string) {
    res.cookie(DEVICE_COOKIE, secret, { ...this.cookieBase(), maxAge: DEVICE_COOKIE_DAYS * 86_400_000 });
  }

  private cookieBase() {
    return { httpOnly: true, sameSite: 'lax' as const, secure: this.config.COOKIE_SECURE, path: '/' };
  }
}
