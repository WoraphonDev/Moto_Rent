import { HttpStatus, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Db, OperatorRole } from '@rental/db';
import { sql } from 'drizzle-orm';
import { tokenHash } from '../auth/crypto.js';
import { AppError } from '../common/http.js';
import { CONFIG, type Config } from '../config.js';
import { PLATFORM_DB } from '../infra.js';
import { OPS_COOKIE, OPS_ROLES_KEY, OPS_STAGES_KEY, type OpsRequest, type OpsStage } from './context.js';
import { requirePlatformDb } from './platform-db.js';

/**
 * ตรวจ session ทีมงานจากฐานข้อมูลทุกคำขอ (ไม่ใช้ JWT) → ปิดบัญชี/ออกจากระบบมีผลทันที
 * อ่านเฉพาะ cookie `os` · cookie ร้าน (`rs`) ไม่มีผลที่นี่
 * ไม่ใช้งานเกิน OPS_IDLE_MINUTES หรือเกินอายุ = หมด
 */
@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(CONFIG) private readonly config: Config,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const db = requirePlatformDb(this.pdb);
    const req = ctx.switchToHttp().getRequest<OpsRequest>();
    const token: unknown = req.cookies?.[OPS_COOKIE];
    if (typeof token !== 'string' || token.length < 20) throw new AppError(HttpStatus.UNAUTHORIZED, 'unauthenticated');

    const r = await db.execute<{
      session_id: string;
      operator_id: string;
      stage: OpsStage;
      expires_at: Date;
      username: string;
      display_name: string;
      roles: OperatorRole[];
    }>(sql`
      update platform.operator_sessions s set last_seen_at = now()
        from platform.operators o
       where s.token_hash = ${tokenHash(token)}
         and s.revoked_at is null and s.expires_at > now()
         and s.last_seen_at > now() - make_interval(mins => ${this.config.OPS_IDLE_MINUTES})
         and o.id = s.operator_id and o.disabled_at is null
      returning s.id as session_id, s.operator_id, s.stage, s.expires_at, o.username, o.display_name, o.roles`);
    const s = r.rows[0];
    if (!s) throw new AppError(HttpStatus.UNAUTHORIZED, 'unauthenticated');

    const stages = this.reflector.getAllAndOverride<OpsStage[] | undefined>(OPS_STAGES_KEY, [ctx.getHandler(), ctx.getClass()]) ?? ['full'];
    if (!stages.includes(s.stage)) {
      throw new AppError(HttpStatus.FORBIDDEN, s.stage === 'full' ? 'forbidden' : 'ops_totp_required', { stage: s.stage });
    }
    const roles = this.reflector.getAllAndOverride<OperatorRole[] | undefined>(OPS_ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.some((x) => s.roles.includes(x))) throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');

    req.ops = {
      sessionId: s.session_id,
      operatorId: s.operator_id,
      username: s.username,
      displayName: s.display_name,
      roles: s.roles,
      stage: s.stage,
      expiresAt: new Date(s.expires_at),
      ip: req.ip ?? null,
    };
    return true;
  }
}
