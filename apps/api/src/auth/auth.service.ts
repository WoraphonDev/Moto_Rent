import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { LEGAL_VERSION } from '@rental/core';
import { devices, memberships, orgs, sessions, withTenant, type Db, type Tx } from '@rental/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { createHmac } from 'node:crypto';
import { CONFIG, totpKey, type Config } from '../config.js';
import { audit } from '../common/audit.js';
import { AppError, pgError } from '../common/http.js';
import { DB, VALKEY } from '../infra.js';
import type { Role } from './context.js';
import { TotpService, type TotpInput } from './totp.service.js';
import { Mailer } from '../mail/mailer.js';
import { approvalCode, hashPassword, newToken, tokenHash, verifyPassword } from './crypto.js';

export interface OrgChoice {
  orgId: string;
  name: string;
  role: Role;
}

export type LoginResult =
  | { status: 'ok'; sessionToken: string; expiresAt: Date; orgId: string; userId: string; role: Role }
  | { status: 'choose_org'; orgs: OrgChoice[] }
  | { status: 'device_pending'; deviceId: string; approvalCode: string; pendingToken: string; expiresInSeconds: number }
  | { status: 'totp_required'; pendingToken: string; expiresInSeconds: number };

export interface LoginInput {
  identifier: string;
  password: string;
  orgId?: string;
  deviceSecret?: string;
  deviceName?: string;
  userAgent?: string;
  ip: string | null;
}

const PENDING_TTL_SECONDS = 600;

/** รหัสคำขอสมัคร = 32 ไบต์สุ่มจากเบราว์เซอร์ (base64url) */
export const SIGNUP_ATTEMPT_RE = /^[A-Za-z0-9_-]{43}$/;

export interface SignupInput {
  slug: string;
  shopName: string;
  username: string;
  displayName: string;
  phone?: string;
  email: string;
  termsVersion: string;
  password: string;
  attempt?: string;
}

type SignupAttemptRow = {
  org_id: string;
  user_id: string;
  slug: string;
  org_name: string;
  username: string;
  display_name: string;
  phone: string | null;
  password_hash: string | null;
};

type OwnerDeviceMode = 'request' | 'totp' | 'refuse' | 'self_approve';

/** ข้อมูลที่ส่งซ้ำต้องเป็นชุดเดิมทุกช่อง (ค่าที่ผ่าน zod แล้ว · slug ตัวเล็ก) */
function sameSignupPayload(row: SignupAttemptRow, p: SignupInput): boolean {
  return (
    row.slug === p.slug.toLowerCase() &&
    row.org_name === p.shopName &&
    row.username === p.username &&
    row.display_name === p.displayName &&
    (row.phone ?? null) === (p.phone ?? null)
  );
}

@Injectable()
export class AuthService {
  /** กุญแจทำรหัสเครื่องจากรหัสคำขอ · แยกโดเมนจาก TOTP_ENC_KEY (production บังคับตั้ง · ทุกเครื่อง API ใช้ค่าเดียวกัน) */
  private readonly signupDeviceKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(CONFIG) private readonly config: Config,
    private readonly totp: TotpService,
    private readonly mailer: Mailer,
  ) {
    this.signupDeviceKey = createHmac('sha256', totpKey(config)).update('rental:signup-device-key:v1').digest();
  }

  /**
   * รหัสเครื่องสำหรับเบราว์เซอร์ที่ยังไม่มีรหัสเครื่อง ตอนสมัครด้วยรหัสคำขอ · ส่งซ้ำ/พร้อมกันได้เครื่องเดียวกัน (ไม่ซ้อน)
   * ต้องใช้กุญแจฝั่ง server: ถ้าคำนวณจากรหัสคำขออย่างเดียว คนที่รู้รหัสคำขอ+รหัสผ่านจะได้เครื่องที่อนุมัติแล้วไปตลอด (เลี่ยง 2 ชั้นได้)
   * ผู้เรียกส่ง cookie นี้เฉพาะเมื่อสร้างร้าน/กู้ผลสำเร็จเท่านั้น
   */
  signupDeviceSecret(attempt: string): string {
    return createHmac('sha256', this.signupDeviceKey).update(attempt).digest('base64url');
  }

  /** ตรวจรหัส → เลือกร้าน → ตรวจเครื่อง → ออก session */
  async login(input: LoginInput, newDeviceSecret: () => string): Promise<LoginResult> {
    const found = await this.db.execute<{ user_id: string; password_hash: string | null; locked_until: Date | null; disabled: boolean }>(
      sql`select * from auth.find_login(${input.identifier.trim()})`,
    );
    const u = found.rows[0];
    // ตรวจรหัสทุกครั้ง (รวมตอนบัญชีถูกพัก) ให้เวลาตอบเท่ากัน และไม่บอกว่าบัญชีนี้มีอยู่/ถูกล็อก
    const ok = await verifyPassword(u?.password_hash ?? null, input.password);
    if (!u || !ok || u.disabled) {
      if (u && !u.disabled) {
        await this.db.execute(
          sql`select * from auth.record_login_failure(${u.user_id}, ${this.config.LOGIN_MAX_ATTEMPTS}, ${this.config.LOGIN_LOCK_MINUTES})`,
        );
      }
      throw new AppError(HttpStatus.UNAUTHORIZED, 'invalid_credentials');
    }
    const locked = !!u.locked_until && new Date(u.locked_until) > new Date();
    if (locked) {
      // คนนอกใส่รหัสผิดรัวๆ เพื่อล็อกเจ้าของร้านได้ · จึงยอมให้เข้าจากเครื่องที่เคยอนุมัติแล้วของบัญชีนี้ตามปกติ
      // เครื่องใหม่ต้องรอให้พ้นช่วงพักก่อน (ตอบเหมือนรหัสผิด)
      const trusted = input.deviceSecret ? await this.isTrustedDevice(u.user_id, input.deviceSecret) : false;
      if (!trusted) throw new AppError(HttpStatus.UNAUTHORIZED, 'invalid_credentials');
    }
    await this.db.execute(sql`select auth.record_login_success(${u.user_id})`);

    const choices = await this.orgChoices(u.user_id);
    if (choices.length === 0) throw new AppError(HttpStatus.FORBIDDEN, 'no_active_membership');
    const chosen = input.orgId ? choices.find((c) => c.orgId === input.orgId) : choices.length === 1 ? choices[0] : undefined;
    if (!chosen) {
      if (input.orgId) throw new AppError(HttpStatus.FORBIDDEN, 'not_a_member');
      return { status: 'choose_org', orgs: choices };
    }

    const userId = u.user_id;
    const orgId = chosen.orgId;
    const role = chosen.role;
    // เจ้าของร้านเข้าจากเครื่องใหม่: เปิด 2 ชั้นแล้ว → ต้องใส่รหัส 6 หลัก · ยังไม่เปิด → ไม่ให้เพิ่มเครื่อง (ถ้าบังคับ)
    const ownerTotp = role === 'owner' ? !!(await this.totp.state(userId))?.enabled : false;
    const ownerMode: OwnerDeviceMode = role !== 'owner' ? 'request' : ownerTotp ? 'totp' : this.config.OWNER_TOTP_REQUIRED ? 'refuse' : 'self_approve';
    const secret = input.deviceSecret ?? newDeviceSecret();
    let device = await withTenant(this.db, { userId, orgId }, (tx) =>
      this.resolveDevice(tx, { userId, orgId, role, ip: input.ip }, secret, input.deviceName, input.userAgent, ownerMode),
    );
    // คำขอเดิมของเครื่องนี้ถูกยกเลิก (เจ้าของใส่รหัสผิดครบเพดาน · FIX-SET-06e) → ออก cookie เครื่องใหม่ = คำขอใหม่พร้อมรหัสใหม่
    // พนักงานแก้แถวเครื่องเองไม่ได้ (RLS) จึงสร้างแถวใหม่แทนการเปิดแถวเดิม
    if (device.status === 'cancelled') {
      const fresh = newDeviceSecret();
      device = await withTenant(this.db, { userId, orgId }, (tx) =>
        this.resolveDevice(tx, { userId, orgId, role, ip: input.ip }, fresh, input.deviceName, input.userAgent, ownerMode),
      );
    }

    if (device.status === 'revoked') throw new AppError(HttpStatus.FORBIDDEN, 'device_revoked');
    if (device.status === 'pending' && ownerMode === 'totp') {
      const pendingToken = newToken();
      await this.valkey.set(`totp:${tokenHash(pendingToken)}`, JSON.stringify({ userId, orgId, deviceId: device.id }), 'EX', PENDING_TTL_SECONDS);
      return { status: 'totp_required', pendingToken, expiresInSeconds: PENDING_TTL_SECONDS };
    }
    if (device.status === 'pending') {
      const pendingToken = newToken();
      await this.valkey.set(
        `pending:${tokenHash(pendingToken)}`,
        JSON.stringify({ userId, orgId, deviceId: device.id }),
        'EX',
        PENDING_TTL_SECONDS,
      );
      return { status: 'device_pending', deviceId: device.id, approvalCode: device.approvalCode, pendingToken, expiresInSeconds: PENDING_TTL_SECONDS };
    }
    return this.startSession(userId, orgId, role, device.id, input.ip);
  }

  /** เครื่องที่รออนุมัติถามซ้ำเป็นระยะ · อนุมัติแล้วเข้าระบบให้เองโดยไม่ต้องใส่รหัสอีก */
  async pendingStatus(pendingToken: string, ip: string | null): Promise<LoginResult | { status: 'expired' }> {
    const key = `pending:${tokenHash(pendingToken)}`;
    const raw = await this.valkey.get(key);
    if (!raw) return { status: 'expired' };
    const p = JSON.parse(raw) as { userId: string; orgId: string; deviceId: string };
    const state = await withTenant(this.db, { userId: p.userId, orgId: p.orgId }, async (tx) => {
      const [d] = await tx
        .select({ status: devices.status, approvalCode: devices.approvalCode })
        .from(devices)
        .where(eq(devices.id, p.deviceId));
      const [m] = await tx
        .select({ role: memberships.role, status: memberships.status })
        .from(memberships)
        .where(and(eq(memberships.orgId, p.orgId), eq(memberships.userId, p.userId)));
      return { device: d, member: m };
    });
    if (!state.device || !state.member || state.member.status !== 'active' || state.device.status === 'revoked') {
      await this.valkey.del(key);
      throw new AppError(HttpStatus.FORBIDDEN, 'device_revoked');
    }
    if (state.device.status === 'cancelled') {
      // เจ้าของใส่รหัสผิดครบเพดาน · คำขอนี้ถูกยกเลิก ต้องเข้าสู่ระบบใหม่เพื่อได้รหัสใหม่
      await this.valkey.del(key);
      return { status: 'expired' };
    }
    if (state.device.status === 'pending') {
      const ttl = await this.valkey.ttl(key);
      return { status: 'device_pending', deviceId: p.deviceId, approvalCode: state.device.approvalCode, pendingToken, expiresInSeconds: ttl };
    }
    // ใช้ตั๋วได้ครั้งเดียว: ลบก่อนออก session กันสองแท็บได้ session ซ้ำ
    if ((await this.valkey.del(key)) === 0) return { status: 'expired' };
    return this.startSession(p.userId, p.orgId, state.member.role as Role, p.deviceId, ip);
  }

  /** เจ้าของร้านใส่รหัส 6 หลัก/รหัสสำรอง หลังรหัสผ่านถูกบนเครื่องใหม่ → อนุมัติเครื่องนี้ + เข้าระบบ */
  async loginTotp(pendingToken: string, input: TotpInput, ip: string | null): Promise<LoginResult | { status: 'expired' }> {
    const key = `totp:${tokenHash(pendingToken)}`;
    const raw = await this.valkey.get(key);
    if (!raw) return { status: 'expired' };
    const p = JSON.parse(raw) as { userId: string; orgId: string; deviceId: string };
    await this.totp.verifyLogin(p.userId, input);
    // ใช้ตั๋วได้ครั้งเดียว
    if ((await this.valkey.del(key)) === 0) return { status: 'expired' };
    const role = await withTenant(this.db, { userId: p.userId, orgId: p.orgId }, async (tx) => {
      const [m] = await tx
        .select({ role: memberships.role, status: memberships.status })
        .from(memberships)
        .where(and(eq(memberships.orgId, p.orgId), eq(memberships.userId, p.userId)));
      if (!m || m.status !== 'active' || m.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'not_a_member');
      const [d] = await tx
        .update(devices)
        .set({ status: 'approved', approvedBy: p.userId, approvedAt: new Date() })
        .where(and(eq(devices.id, p.deviceId), eq(devices.status, 'pending')))
        .returning({ id: devices.id });
      if (!d) throw new AppError(HttpStatus.FORBIDDEN, 'device_revoked');
      await audit(tx, { userId: p.userId, orgId: p.orgId, deviceId: p.deviceId, ip }, { action: 'device.owner_approved_totp', entityType: 'device', entityId: p.deviceId });
      return m.role as Role;
    });
    return this.startSession(p.userId, p.orgId, role, p.deviceId, ip, true);
  }

  /** ส่งลิงก์ยืนยันอีเมลปัจจุบัน (24 ชม.) · ยืนยันแล้ว/ไม่มีอีเมล = ไม่ส่ง */
  async sendEmailVerification(userId: string): Promise<boolean> {
    const token = newToken();
    const r = await this.db.execute<{ e: string | null }>(sql`select auth.email_verify_create(${userId}, ${tokenHash(token)}) as e`);
    const email = r.rows[0]?.e;
    if (!email) return false;
    return this.mailer.send({
      to: email,
      subject: 'ยืนยันอีเมลสำหรับกู้บัญชีร้าน',
      text: `กดลิงก์นี้ภายใน 24 ชั่วโมง เพื่อยืนยันอีเมลของบัญชีเจ้าของร้าน (ใช้กู้บัญชีเมื่อลืมรหัสผ่าน)\n\n${this.config.WEB_ORIGIN}/verify-email/${token}\n\nถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร`,
    });
  }

  /**
   * สมัครร้านใหม่: ร้าน + สาขาแรก + เจ้าของ + เครื่องนี้ (อนุมัติแล้ว) + session
   * มีรหัสคำขอ (attempt) แล้วเจอข้อมูลซ้ำ → อาจเป็นคำขอเดิมที่สร้างร้านไปแล้วแต่คำตอบหาย: กู้ผลเดิมถ้าพิสูจน์ได้ (recoverSignup)
   */
  async signup(input: SignupInput, deviceSecret: string, meta: { ip: string | null; userAgent?: string }): Promise<LoginResult & { recovered?: boolean }> {
    // ยินยอมต้องเป็นฉบับปัจจุบัน (หน้าที่เปิดค้างไว้ก่อนเปลี่ยนฉบับ → ให้โหลดใหม่ อ่านฉบับใหม่)
    if (input.termsVersion !== LEGAL_VERSION) throw new AppError(HttpStatus.BAD_REQUEST, 'terms_outdated');
    const passwordHash = await hashPassword(input.password);
    const attemptHash = input.attempt ? tokenHash(input.attempt) : null;
    let ids: { user_id: string; org_id: string };
    try {
      const r = await this.db.execute<{ user_id: string; org_id: string }>(
        sql`select * from auth.create_org(${input.slug}, ${input.shopName}, ${input.username}, ${input.displayName}, ${input.phone ?? null}, ${passwordHash}, ${attemptHash}, ${input.email}, ${input.termsVersion})`,
      );
      ids = r.rows[0]!;
    } catch (e) {
      const pe = pgError(e);
      if (pe.code === '23505') {
        const msg = pe.message ?? '';
        // ชนรหัสคำขอ = คำขอนี้เคยถูกตัดสินแล้ว (create_org จองรหัสเป็นคำสั่งแรก จึงชนก่อนชื่อซ้ำเสมอ)
        // คำขอเดียวกันที่ส่งพร้อมกันจะรอจนคำขอแรก commit แล้วมาถึงตรงนี้
        if (attemptHash && msg.includes('signup_attempts')) {
          const outcome = await this.settleAttempt(attemptHash, input.password, input, deviceSecret, meta);
          if (outcome.kind === 'recovered') return { ...outcome.result, recovered: true };
          if (outcome.kind === 'not_created') throw new AppError(HttpStatus.CONFLICT, 'signup_attempt_resolved');
          throw new AppError(HttpStatus.CONFLICT, 'signup_attempt_unrecoverable', { slug: outcome.slug, username: outcome.username });
        }
        const field = msg.includes('orgs_slug') ? 'slug_taken' : msg.includes('phone') ? 'phone_taken' : msg.includes('email') ? 'email_taken' : 'username_taken';
        throw new AppError(HttpStatus.CONFLICT, field);
      }
      if (pe.code === '23514') throw new AppError(HttpStatus.BAD_REQUEST, (pe.message ?? '').includes('email_format') ? 'email_format' : 'invalid_input');
      throw e;
    }
    // ลิงก์ยืนยันอีเมล (ส่งไม่ได้ไม่ทำให้การสมัครล้ม · ส่งใหม่ได้ในตั้งค่า)
    await this.sendEmailVerification(ids.user_id).catch(() => undefined);
    const ctx = { userId: ids.user_id, orgId: ids.org_id, role: 'owner' as const, ip: meta.ip };
    // เครื่องแรกของร้านใหม่ อนุมัติให้เลย (ยังไม่มีใครอนุมัติแทน)
    const device = await withTenant(this.db, ctx, (tx) => this.resolveDevice(tx, ctx, deviceSecret, 'เครื่องเจ้าของ', meta.userAgent, 'self_approve'));
    return this.startSession(ids.user_id, ids.org_id, 'owner', device.id, meta.ip);
  }

  /**
   * ผลของคำขอสมัครที่ไม่รู้ผล (ไม่สร้างอะไรใหม่) · ตอบได้แน่นอนเสมอ:
   * - not_created: ยืนยันว่าไม่ได้สร้าง และคำขอเดิมจะสร้างทีหลังไม่ได้อีก (ปักรหัสไว้)
   * - recovered: สร้างแล้วและกู้ได้ → เข้าร้านเดิม
   * - unrecoverable: สร้างแล้วแต่กู้ไม่ได้ (เกิน 30 นาที / เปิด 2 ชั้นแล้ว / หลักฐานใช้ไม่ได้) → ห้ามตีความว่าไม่มีร้าน
   * คำขอเดิมยังอยู่ในธุรกรรม → รอจนจบก่อนตอบ (ดู migration 0021)
   */
  async resolveSignup(attempt: string, password: string, deviceSecret: string, meta: { ip: string | null; userAgent?: string }) {
    return this.settleAttempt(tokenHash(attempt), password, null, deviceSecret, meta);
  }

  private async settleAttempt(
    attemptHash: string,
    password: string,
    payload: SignupInput | null,
    deviceSecret: string,
    meta: { ip: string | null; userAgent?: string },
  ): Promise<{ kind: 'not_created' } | { kind: 'recovered'; result: LoginResult } | { kind: 'unrecoverable'; slug: string | null; username: string | null }> {
    const r = await this.db.execute<{ state: string; slug: string | null; username: string | null }>(
      sql`select state, slug, username from auth.signup_attempt_resolve(${attemptHash})`,
    );
    const row = r.rows[0]!;
    if (row.state === 'abandoned') return { kind: 'not_created' };
    const result = await this.recoverSignup(attemptHash, password, payload, deviceSecret, meta);
    if (result) return { kind: 'recovered', result };
    return { kind: 'unrecoverable', slug: row.slug, username: row.username };
  }

  /**
   * คืนผลของการสมัครครั้งก่อน · หลักฐานต้องครบทุกข้อ ไม่งั้นคืน null (ผู้เรียกตอบ "สร้างแล้วแต่กู้ไม่ได้" ไม่บอกว่าข้อไหนผิด):
   * - รหัสคำขอ (256 บิต อยู่แค่ในหน่วยความจำของหน้าสมัคร) ตรงกับร้านที่สร้างไม่เกิน 30 นาที
   * - ข้อมูลชุดเดิมทุกช่อง (ถ้าส่งมา) และรหัสผ่านตรงกับ hash ของเจ้าของ
   * - เจ้าของยังไม่เปิด 2 ชั้น · บัญชี/สมาชิก/ร้านยังใช้งานอยู่
   * ผ่านแล้ว = ทำส่วนที่คำขอแรกตั้งใจทำ: อนุมัติเครื่องนี้เป็นเครื่องเจ้าของ (บันทึกเป็นรายการเสี่ยง) + ออก session
   *
   * ตรวจรหัสผ่าน (argon2 ช้า) นอกธุรกรรม แล้วยืนยันทุกเงื่อนไขอีกครั้งใน auth.signup_recovery_claim ซึ่งล็อกแถวผู้ใช้
   * (จุดตัดสินลำดับเดียวกับการเปิด 2 ชั้น · ดู migration 0022) และ hash รหัสผ่านต้องยังเป็นตัวที่ตรวจผ่าน
   * claim + เครื่อง + session + audit อยู่ในธุรกรรมเดียว: ไม่มีช่องให้การเปิด 2 ชั้นแทรกระหว่างตรวจกับออกสิทธิ์
   */
  private async recoverSignup(
    attemptHash: string,
    password: string,
    payload: SignupInput | null,
    deviceSecret: string,
    meta: { ip: string | null; userAgent?: string },
  ): Promise<LoginResult | null> {
    const r = await this.db.execute<SignupAttemptRow>(sql`select * from auth.signup_attempt_lookup(${attemptHash})`);
    const row = r.rows[0];
    // ตรวจรหัสผ่านเสมอ (ไม่พบก็ตรวจกับ null) ให้เวลาตอบใกล้เคียงกัน
    const passwordOk = await verifyPassword(row?.password_hash ?? null, password);
    if (!row || !passwordOk) return null;
    if (payload && !sameSignupPayload(row, payload)) return null;

    const ctx = { userId: row.user_id, orgId: row.org_id, role: 'owner' as const, ip: meta.ip };
    return withTenant(this.db, ctx, async (tx) => {
      const claim = await tx.execute<{ org_id: string; user_id: string }>(
        sql`select * from auth.signup_recovery_claim(${attemptHash}, ${row.password_hash})`,
      );
      const c = claim.rows[0];
      if (!c || c.org_id !== row.org_id || c.user_id !== row.user_id) return null;
      const d = await this.resolveDevice(tx, ctx, deviceSecret, 'เครื่องเจ้าของ', meta.userAgent, 'self_approve');
      // เครื่องนี้ถูกตัดสิทธิ์/รออนุมัติอยู่ในร้านนี้แล้ว → ไม่ใช้ทางกู้ข้ามการตัดสินของเจ้าของ
      if (d.status !== 'approved') return null;
      await audit(tx, { ...ctx, deviceId: d.id }, { action: 'auth.signup_recovered', entityType: 'org', entityId: row.org_id, risk: 'risky' });
      return this.insertSession(tx, row.user_id, row.org_id, 'owner', d.id, meta.ip);
    });
  }

  async logout(sessionId: string, userId: string, orgId: string) {
    await withTenant(this.db, { userId, orgId }, (tx) =>
      tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId)),
    );
  }

  /** เครื่องนี้เคยได้รับอนุมัติในร้านใดร้านหนึ่งของผู้ใช้ และเป็นเครื่องที่ผู้ใช้คนนี้ขอเอง */
  private async isTrustedDevice(userId: string, secret: string): Promise<boolean> {
    const hash = tokenHash(secret);
    for (const c of await this.orgChoices(userId)) {
      const found = await withTenant(this.db, { userId, orgId: c.orgId }, (tx) =>
        tx
          .select({ id: devices.id })
          .from(devices)
          .where(and(eq(devices.orgId, c.orgId), eq(devices.secretHash, hash), eq(devices.status, 'approved'), eq(devices.requestedBy, userId))),
      );
      if (found.length) return true;
    }
    return false;
  }

  private async orgChoices(userId: string): Promise<OrgChoice[]> {
    return withTenant(this.db, { userId, orgId: null }, (tx) =>
      tx
        .select({ orgId: memberships.orgId, name: orgs.name, role: memberships.role })
        .from(memberships)
        .innerJoin(orgs, eq(orgs.id, memberships.orgId))
        .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active'), eq(orgs.status, 'active')))
        .orderBy(orgs.name),
    ) as Promise<OrgChoice[]>;
  }

  /**
   * หาเครื่องจาก secret · ไม่เคยเห็น = ขออนุมัติใหม่
   * เจ้าของร้าน (ownerMode):
   * - totp: สร้างเป็นรออนุมัติ แล้วให้ใส่รหัส 6 หลักเพื่ออนุมัติเอง
   * - refuse: ยังไม่เปิด 2 ชั้น → ไม่ให้เพิ่มเครื่อง (ถ้ารหัสผ่านหลุด คนอื่นจะอนุมัติเครื่องตัวเองไม่ได้)
   * - self_approve: เครื่องแรกตอนสมัครร้าน (หรือปิดการบังคับไว้) · บันทึกเป็นรายการเสี่ยง
   */
  private async resolveDevice(
    tx: Tx,
    ctx: { userId: string; orgId: string; role: Role; ip: string | null },
    secret: string,
    name: string | undefined,
    userAgent: string | undefined,
    ownerMode: OwnerDeviceMode = 'request',
  ) {
    const secretHash = tokenHash(secret);
    const lookup = tx
      .select({ id: devices.id, status: devices.status, approvalCode: devices.approvalCode })
      .from(devices)
      .where(and(eq(devices.orgId, ctx.orgId), eq(devices.secretHash, secretHash)));
    // เจ้าของอนุมัติเครื่องตัวเอง (สมัคร/กู้การสมัคร): FOR SHARE ให้การตัดสิทธิ์เครื่องพร้อมกันรอธุรกรรมนี้จบ
    // ไม่ใช้กับทางอื่น (RLS ของ FOR SHARE ใช้ policy UPDATE ซึ่งพนักงานไม่มี → แถวจะถูกกรองทิ้ง)
    const [existing] = ownerMode === 'self_approve' ? await lookup.for('share') : await lookup;
    if (existing) return existing;
    if (ownerMode === 'refuse') throw new AppError(HttpStatus.FORBIDDEN, 'totp_setup_required');

    const code = approvalCode();
    const [created] = await tx
      .insert(devices)
      .values({
        orgId: ctx.orgId,
        secretHash,
        name: (name ?? '').trim().slice(0, 60) || 'เครื่องใหม่',
        userAgent: userAgent?.slice(0, 300) ?? null,
        approvalCode: code,
        requestedBy: ctx.userId,
      })
      // คำขอพร้อมกันจากเครื่องเดียวกัน (เช่น ส่งสมัครซ้ำ) เพิ่งสร้างไปแล้ว → ใช้แถวนั้น ไม่ตอบ 500
      .onConflictDoNothing({ target: [devices.orgId, devices.secretHash] })
      .returning({ id: devices.id, status: devices.status, approvalCode: devices.approvalCode });
    if (!created) {
      const [raced] = await tx
        .select({ id: devices.id, status: devices.status, approvalCode: devices.approvalCode })
        .from(devices)
        .where(and(eq(devices.orgId, ctx.orgId), eq(devices.secretHash, secretHash)));
      return raced!;
    }
    const auth = { ...ctx, deviceId: created!.id };
    if (ownerMode === 'self_approve') {
      await tx
        .update(devices)
        .set({ status: 'approved', approvedBy: ctx.userId, approvedAt: new Date() })
        .where(eq(devices.id, created!.id));
      await audit(tx, auth, { action: 'device.owner_self_approved', entityType: 'device', entityId: created!.id, risk: 'risky' });
      return { ...created!, status: 'approved' };
    }
    await audit(tx, auth, { action: 'device.requested', entityType: 'device', entityId: created!.id });
    return created!;
  }

  private async startSession(userId: string, orgId: string, role: Role, deviceId: string, ip: string | null, totpVerified = false): Promise<LoginResult> {
    return withTenant(this.db, { userId, orgId }, (tx) => this.insertSession(tx, userId, orgId, role, deviceId, ip, totpVerified));
  }

  /** ออก session ในธุรกรรมของผู้เรียก (การกู้การสมัครต้องอยู่ธุรกรรมเดียวกับการตรวจสิทธิ์) */
  private async insertSession(tx: Tx, userId: string, orgId: string, role: Role, deviceId: string, ip: string | null, totpVerified = false): Promise<LoginResult> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + this.config.SESSION_TTL_HOURS * 3_600_000);
    const [s] = await tx
      .insert(sessions)
      .values({ tokenHash: tokenHash(token), userId, orgId, deviceId, ip, expiresAt, totpVerifiedAt: totpVerified ? new Date() : null })
      .returning({ id: sessions.id });
    await audit(tx, { userId, orgId, deviceId, ip }, { action: 'auth.login', entityType: 'session', entityId: s!.id });
    return { status: 'ok', sessionToken: token, expiresAt, orgId, userId, role };
  }
}
