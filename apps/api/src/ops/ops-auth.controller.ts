import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { operatorInvitations, operators, operatorSessions, type Db } from '@rental/db';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { hashPassword, newToken, tokenHash, verifyPassword } from '../auth/crypto.js';
import { passwordProblems, passwordSchema } from '../auth/password-policy.js';
import { matchTotp, newTotpSecret, openSecret, otpauthUri, sealSecret } from '../auth/totp.js';
import { AppError, parse } from '../common/http.js';
import { clientKey, RateLimiter } from '../common/rate-limit.js';
import { CONFIG, totpKey, type Config } from '../config.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { Ops, OPS_COOKIE, OpsStages, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { requirePlatformDb } from './platform-db.js';

const loginBody = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(256) });
const codeBody = z.object({ code: z.string().trim().min(1).max(16) });
const acceptBody = z.object({ password: passwordSchema() });

/** ช่วงรอรหัส 6 หลัก/ตั้ง 2 ชั้น หลังผ่านรหัสผ่าน */
const PENDING_MINUTES = 10;
const INVITE_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

/**
 * PLT-01 เข้าระบบทีมแพลตฟอร์ม · บัญชีแยกจากร้าน · ไม่มีเครื่องที่จำไว้: ใส่รหัส 6 หลักทุกครั้ง
 * ไม่มีหน้าสมัครทีมงาน · คนแรกสร้างด้วยสคริปต์ในเครื่อง · คนต่อไปผู้ดูแลเชิญ
 */
@Controller('v1/ops/auth')
export class OpsAuthController {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(CONFIG) private readonly config: Config,
    private readonly limiter: RateLimiter,
  ) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  @Post('login')
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const db = this.db;
    const input = parse(loginBody, body);
    const key = input.username.toLowerCase();
    await this.limiter.hit('ops-login-ip', clientKey(req), 30, 600);
    await this.limiter.hit('ops-login-user', key, 10, 600);

    const [op] = await db
      .select({
        id: operators.id,
        passwordHash: operators.passwordHash,
        totpSecret: operators.totpSecret,
        lockedUntil: operators.lockedUntil,
        disabledAt: operators.disabledAt,
      })
      .from(operators)
      .where(sql`lower(${operators.username}) = ${key}`);
    // ตรวจรหัสทุกครั้ง (รวมตอนไม่มีบัญชี) ให้เวลาตอบเท่ากัน และไม่บอกว่ามีชื่อผู้ใช้นี้ไหม
    const ok = await verifyPassword(op?.passwordHash ?? null, input.password);
    const locked = !!op?.lockedUntil && op.lockedUntil > new Date();
    if (!op || !ok) {
      if (op && !op.disabledAt) await this.recordFailure(db, op.id, req.ip ?? null, 'password');
      throw new AppError(HttpStatus.UNAUTHORIZED, 'invalid_credentials');
    }
    if (op.disabledAt) throw new AppError(HttpStatus.FORBIDDEN, 'account_disabled');
    if (locked) throw new AppError(HttpStatus.UNAUTHORIZED, 'invalid_credentials');

    await db.update(operators).set({ failedLogins: 0 }).where(eq(operators.id, op.id));
    const stage = op.totpSecret ? 'totp' : 'enroll';
    const token = newToken();
    const expiresAt = new Date(Date.now() + PENDING_MINUTES * 60_000);
    await db.insert(operatorSessions).values({ operatorId: op.id, tokenHash: tokenHash(token), stage, expiresAt, ip: req.ip ?? null });
    this.setCookie(res, token, expiresAt);
    res.status(HttpStatus.ACCEPTED);
    return { status: stage === 'totp' ? 'totp_required' : 'enroll_required' };
  }

  /** ใส่รหัส 6 หลัก → ได้ session ใช้งานจริง (token ใหม่) */
  @Post('totp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OperatorGuard)
  @OpsStages('totp')
  async totp(@Ops() o: OpsCtx, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const db = this.db;
    const { code } = parse(codeBody, body);
    await this.limiter.hit('ops-totp', o.sessionId, 10, 600);
    const [op] = await db.select({ secret: operators.totpSecret }).from(operators).where(eq(operators.id, o.operatorId));
    const step = op?.secret ? matchTotp(openSecret(totpKey(this.config), op.secret), code) : null;
    // รหัสเดิม (ช่วงเวลาที่ใช้ไปแล้ว) ใช้ซ้ำไม่ได้ · ตรวจกับเขียนในคำสั่งเดียวกัน กันสองคำขอพร้อมกัน
    const used =
      step === null
        ? []
        : await db
            .update(operators)
            .set({ totpLastStep: step, failedLogins: 0, lastLoginAt: new Date() })
            .where(and(eq(operators.id, o.operatorId), sql`(${operators.totpLastStep} is null or ${operators.totpLastStep} < ${step})`))
            .returning({ id: operators.id });
    if (!used.length) {
      await this.recordFailure(db, o.operatorId, o.ip, 'totp');
      throw new AppError(HttpStatus.BAD_REQUEST, 'totp_invalid');
    }
    await this.promote(db, o, res, 'auth.login');
    return { status: 'ok' };
  }

  /** ตั้ง 2 ชั้นครั้งแรก (บัญชียังไม่มี) · ตั้งใหม่ทับของเดิมไม่ได้ */
  @Post('enroll/start')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OperatorGuard)
  @OpsStages('enroll')
  async enrollStart(@Ops() o: OpsCtx) {
    const db = this.db;
    const secret = newTotpSecret();
    const r = await db
      .update(operators)
      .set({ totpPendingSecret: sealSecret(totpKey(this.config), secret) })
      .where(and(eq(operators.id, o.operatorId), isNull(operators.totpSecret)))
      .returning({ id: operators.id });
    if (!r.length) throw new AppError(HttpStatus.CONFLICT, 'totp_already_enabled');
    return { secret, uri: otpauthUri('Rental · ทีมแพลตฟอร์ม', o.username, secret) };
  }

  @Post('enroll/confirm')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OperatorGuard)
  @OpsStages('enroll')
  async enrollConfirm(@Ops() o: OpsCtx, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const db = this.db;
    const { code } = parse(codeBody, body);
    await this.limiter.hit('ops-totp', o.sessionId, 10, 600);
    const [op] = await db.select({ pending: operators.totpPendingSecret }).from(operators).where(eq(operators.id, o.operatorId));
    if (!op?.pending) throw new AppError(HttpStatus.CONFLICT, 'totp_setup_not_started');
    const step = matchTotp(openSecret(totpKey(this.config), op.pending), code);
    if (step === null) throw new AppError(HttpStatus.BAD_REQUEST, 'totp_invalid');
    const done = await db
      .update(operators)
      .set({ totpSecret: op.pending, totpPendingSecret: null, totpEnabledAt: new Date(), totpLastStep: step, lastLoginAt: new Date() })
      .where(and(eq(operators.id, o.operatorId), isNull(operators.totpSecret), eq(operators.totpPendingSecret, op.pending)))
      .returning({ id: operators.id });
    if (!done.length) throw new AppError(HttpStatus.CONFLICT, 'totp_already_enabled');
    await opsAudit(db, o, { action: 'auth.totp_enabled', entityType: 'operator', entityId: o.operatorId });
    await this.promote(db, o, res, 'auth.login');
    return { status: 'ok' };
  }

  @Get('me')
  @UseGuards(OperatorGuard)
  @OpsStages('totp', 'enroll', 'full')
  me(@Ops() o: OpsCtx) {
    return {
      stage: o.stage,
      expiresAt: o.expiresAt,
      operator: { id: o.operatorId, username: o.username, displayName: o.displayName, roles: o.roles },
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(OperatorGuard)
  @OpsStages('totp', 'enroll', 'full')
  async logout(@Ops() o: OpsCtx, @Res({ passthrough: true }) res: Response) {
    const db = this.db;
    await db.update(operatorSessions).set({ revokedAt: new Date() }).where(eq(operatorSessions.id, o.sessionId));
    if (o.stage === 'full') await opsAudit(db, o, { action: 'auth.logout' });
    res.clearCookie(OPS_COOKIE, this.cookieBase());
  }

  /** เปิดลิงก์เชิญทีมงาน · คืนเฉพาะสิ่งที่หน้าตั้งรหัสต้องแสดง */
  @Get('invite/:token')
  async invite(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit('ops-invite', clientKey(req), 30, 600);
    const inv = await this.liveInvite(this.db, token);
    if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'invitation_invalid');
    return { username: inv.username, displayName: inv.displayName, roles: inv.roles, expiresAt: inv.expiresAt };
  }

  /** ตั้งรหัสจากลิงก์เชิญ → สร้างบัญชี (ยังไม่มี 2 ชั้น) · ใช้ได้ครั้งเดียว */
  @Post('invite/:token/accept')
  async accept(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    await this.limiter.hit('ops-invite', clientKey(req), 30, 600);
    const db = this.db;
    const { password } = parse(acceptBody, body);
    if (!INVITE_TOKEN.test(token)) throw new AppError(HttpStatus.NOT_FOUND, 'invitation_invalid');
    const hash = await hashPassword(password);
    return db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(operatorInvitations)
        .where(
          and(
            eq(operatorInvitations.tokenHash, tokenHash(token)),
            isNull(operatorInvitations.acceptedAt),
            isNull(operatorInvitations.revokedAt),
            gt(operatorInvitations.expiresAt, new Date()),
          ),
        )
        .for('update');
      if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'invitation_invalid');
      const problems = passwordProblems(password, [inv.username, inv.displayName]);
      if (problems.length) throw new AppError(HttpStatus.BAD_REQUEST, problems[0]!);
      const [taken] = await tx.select({ id: operators.id }).from(operators).where(sql`lower(${operators.username}) = lower(${inv.username})`);
      if (taken) throw new AppError(HttpStatus.CONFLICT, 'username_taken');
      const [created] = await tx
        .insert(operators)
        .values({ username: inv.username, displayName: inv.displayName, roles: inv.roles, passwordHash: hash, createdBy: inv.createdBy })
        .returning({ id: operators.id });
      await tx
        .update(operatorInvitations)
        .set({ acceptedAt: new Date(), acceptedOperatorId: created!.id })
        .where(eq(operatorInvitations.id, inv.id));
      await opsAudit(tx, { operatorId: created!.id, ip: req.ip ?? null }, {
        action: 'team.invite_accepted',
        entityType: 'operator',
        entityId: created!.id,
        detail: { invitationId: inv.id, roles: inv.roles },
      });
      return { status: 'ok' };
    });
  }

  private async liveInvite(db: Db, token: string) {
    if (!INVITE_TOKEN.test(token)) return null;
    const [inv] = await db
      .select()
      .from(operatorInvitations)
      .where(
        and(
          eq(operatorInvitations.tokenHash, tokenHash(token)),
          isNull(operatorInvitations.acceptedAt),
          isNull(operatorInvitations.revokedAt),
          gt(operatorInvitations.expiresAt, new Date()),
        ),
      );
    return inv ?? null;
  }

  /** รหัสผ่าน/รหัส 6 หลักผิด: นับรวม · ครบเพดาน = ล็อก LOGIN_LOCK_MINUTES และตัด session ที่รออยู่ */
  private async recordFailure(db: Db, operatorId: string, ip: string | null, kind: 'password' | 'totp') {
    const max = this.config.LOGIN_MAX_ATTEMPTS;
    const [r] = await db
      .update(operators)
      .set({
        failedLogins: sql`case when ${operators.failedLogins} + 1 >= ${max} then 0 else ${operators.failedLogins} + 1 end`,
        lockedUntil: sql`case when ${operators.failedLogins} + 1 >= ${max} then now() + make_interval(mins => ${this.config.LOGIN_LOCK_MINUTES}) else ${operators.lockedUntil} end`,
      })
      .where(eq(operators.id, operatorId))
      .returning({ lockedUntil: operators.lockedUntil });
    const lockedNow = !!r?.lockedUntil && r.lockedUntil > new Date();
    // ล็อกแล้ว: ตัด session ที่รอรหัส 6 หลักอยู่ (session ใช้งานจริงที่เข้าไว้ก่อนแล้วไม่ถูกตัด · คนนอกจึงใช้การล็อกไล่คนในออกไม่ได้)
    if (lockedNow) {
      await db
        .update(operatorSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(operatorSessions.operatorId, operatorId), isNull(operatorSessions.revokedAt), sql`${operatorSessions.stage} <> 'full'`));
    }
    await opsAudit(db, { operatorId, ip }, { action: 'auth.login_failed', entityType: 'operator', entityId: operatorId, detail: { kind, locked: lockedNow } });
  }

  /** ผ่าน 2 ชั้นแล้ว: ปิด session ที่รออยู่ ออก token ใหม่อายุ OPS_SESSION_HOURS (กัน session fixation) */
  private async promote(db: Db, o: OpsCtx, res: Response, action: string) {
    const token = newToken();
    const expiresAt = new Date(Date.now() + this.config.OPS_SESSION_HOURS * 3_600_000);
    await db.transaction(async (tx) => {
      await tx.update(operatorSessions).set({ revokedAt: new Date() }).where(eq(operatorSessions.id, o.sessionId));
      await tx.insert(operatorSessions).values({ operatorId: o.operatorId, tokenHash: tokenHash(token), stage: 'full', expiresAt, ip: o.ip });
      await opsAudit(tx, o, { action, entityType: 'operator', entityId: o.operatorId });
    });
    this.setCookie(res, token, expiresAt);
  }

  private setCookie(res: Response, token: string, expires: Date) {
    res.cookie(OPS_COOKIE, token, { ...this.cookieBase(), expires });
  }

  private cookieBase() {
    return { httpOnly: true, sameSite: 'strict' as const, secure: this.config.COOKIE_SECURE, path: '/' };
  }
}
