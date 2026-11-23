import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { operatorInvitations, operators, operatorSessions, type Db, type Tx } from '@rental/db';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { newToken, tokenHash } from '../auth/crypto.js';
import { AppError, parse } from '../common/http.js';
import { CONFIG, type Config } from '../config.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { hasRole, Ops, OpsRoles, type OpsCtx } from './context.js';
import { displayNameSchema, rolesSchema, usernameSchema } from './operators.js';
import { OperatorGuard } from './ops.guard.js';
import { uuidParam } from './ops-shops.controller.js';
import { requirePlatformDb } from './platform-db.js';

const INVITE_HOURS = 72;
const inviteBody = z.object({ username: usernameSchema, displayName: displayNameSchema, roles: rolesSchema });
const rolesBody = z.object({ roles: rolesSchema });
const reasonBody = z.object({ reason: z.string().trim().min(1).max(500) });
const auditQ = z.object({
  operator: z.string().regex(/^[0-9a-f-]{36}$/i).optional(),
  org: z.string().regex(/^[0-9a-f-]{36}$/i).optional(),
  action: z.string().trim().max(60).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

/** PLT-12 ทีมงานและสิทธิ์ (ผู้ดูแลเท่านั้น) · ห้ามถอด/ปิดผู้ดูแลคนสุดท้าย · ปิดบัญชีตัวเองไม่ได้ */
@Controller('v1/ops/team')
@UseGuards(OperatorGuard)
@OpsRoles('admin')
export class OpsTeamController {
  constructor(
    @Inject(PLATFORM_DB) private readonly pdb: Db | null,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  @Get()
  async list(@Ops() o: OpsCtx) {
    const db = this.db;
    const rows = await db
      .select({
        id: operators.id,
        username: operators.username,
        displayName: operators.displayName,
        roles: operators.roles,
        totpEnabledAt: operators.totpEnabledAt,
        lastLoginAt: operators.lastLoginAt,
        disabledAt: operators.disabledAt,
        createdAt: operators.createdAt,
      })
      .from(operators)
      .orderBy(asc(operators.createdAt));
    const invites = await db
      .select({
        id: operatorInvitations.id,
        username: operatorInvitations.username,
        displayName: operatorInvitations.displayName,
        roles: operatorInvitations.roles,
        expiresAt: operatorInvitations.expiresAt,
      })
      .from(operatorInvitations)
      .where(and(isNull(operatorInvitations.acceptedAt), isNull(operatorInvitations.revokedAt), gt(operatorInvitations.expiresAt, new Date())))
      .orderBy(asc(operatorInvitations.createdAt));
    await opsAudit(db, o, { action: 'team.view' });
    return {
      rows: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.displayName,
        roles: r.roles,
        totp: !!r.totpEnabledAt,
        lastLoginAt: r.lastLoginAt,
        disabled: !!r.disabledAt,
        createdAt: r.createdAt,
      })),
      invitations: invites,
    };
  }

  /** เชิญทีมงาน · ลิงก์แสดงครั้งเดียว (เก็บเฉพาะ hash) · หมดอายุ 72 ชม. */
  @Post('invitations')
  async invite(@Ops() o: OpsCtx, @Body() body: unknown) {
    const db = this.db;
    const input = parse(inviteBody, body);
    const token = newToken();
    const expiresAt = new Date(Date.now() + INVITE_HOURS * 3_600_000);
    return db.transaction(async (tx) => {
      // กันสองคำขอเชิญชื่อเดียวกันพร้อมกัน
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ops-username:${input.username.toLowerCase()}`}, 0))`);
      const [taken] = await tx.select({ id: operators.id }).from(operators).where(sql`lower(${operators.username}) = lower(${input.username})`);
      const [pending] = await tx
        .select({ id: operatorInvitations.id })
        .from(operatorInvitations)
        .where(
          and(
            sql`lower(${operatorInvitations.username}) = lower(${input.username})`,
            isNull(operatorInvitations.acceptedAt),
            isNull(operatorInvitations.revokedAt),
            gt(operatorInvitations.expiresAt, new Date()),
          ),
        );
      if (taken || pending) throw new AppError(HttpStatus.CONFLICT, 'username_taken');
      const [inv] = await tx
        .insert(operatorInvitations)
        .values({ tokenHash: tokenHash(token), username: input.username, displayName: input.displayName, roles: input.roles, createdBy: o.operatorId, expiresAt })
        .returning({ id: operatorInvitations.id });
      await opsAudit(tx, o, { action: 'team.invite', entityType: 'operator_invitation', entityId: inv!.id, detail: { username: input.username, roles: input.roles } });
      return { id: inv!.id, url: `${this.config.WEB_ORIGIN}/ops/invite/${token}`, expiresAt };
    });
  }

  @Post('invitations/:id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeInvite(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    await db.transaction(async (tx) => {
      const r = await tx
        .update(operatorInvitations)
        .set({ revokedAt: new Date() })
        .where(and(eq(operatorInvitations.id, id), isNull(operatorInvitations.acceptedAt), isNull(operatorInvitations.revokedAt)))
        .returning({ id: operatorInvitations.id });
      if (!r.length) throw new AppError(HttpStatus.NOT_FOUND, 'invitation_invalid');
      await opsAudit(tx, o, { action: 'team.invite_revoked', entityType: 'operator_invitation', entityId: id });
    });
  }

  @Patch(':id')
  async setRoles(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const { roles } = parse(rolesBody, body);
    return db.transaction(async (tx) => {
      const target = await this.lockForChange(tx, id);
      if (target.isAdmin && !roles.includes('admin') && target.activeAdmins <= 1) throw new AppError(HttpStatus.CONFLICT, 'last_admin');
      await tx.update(operators).set({ roles }).where(eq(operators.id, id));
      await opsAudit(tx, o, { action: 'team.roles_changed', entityType: 'operator', entityId: id, detail: { before: target.roles, after: roles } });
      return { id, roles };
    });
  }

  /** ปิดบัญชี: session ทุกเครื่องของคนนั้นหลุดทันที · ต้องมีเหตุผล */
  @Post(':id/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  async disable(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    if (id === o.operatorId) throw new AppError(HttpStatus.CONFLICT, 'cannot_disable_self');
    const { reason } = parse(reasonBody, body);
    await db.transaction(async (tx) => {
      const target = await this.lockForChange(tx, id);
      if (target.disabled) throw new AppError(HttpStatus.CONFLICT, 'already_disabled');
      if (target.isAdmin && target.activeAdmins <= 1) throw new AppError(HttpStatus.CONFLICT, 'last_admin');
      await tx.update(operators).set({ disabledAt: new Date(), disabledBy: o.operatorId }).where(eq(operators.id, id));
      await tx.update(operatorSessions).set({ revokedAt: new Date() }).where(and(eq(operatorSessions.operatorId, id), isNull(operatorSessions.revokedAt)));
      await opsAudit(tx, o, { action: 'team.disable', entityType: 'operator', entityId: id, detail: { reason } });
    });
  }

  /** ล็อกผู้ดูแลที่ยังใช้งานทุกคน (ลำดับเดียวกันทุกครั้ง) ก่อนนับ · กันสองคำขอถอดผู้ดูแลพร้อมกันจนไม่เหลือใคร */
  private async lockForChange(tx: Tx, id: string) {
    const admins = await tx
      .select({ id: operators.id })
      .from(operators)
      .where(and(isNull(operators.disabledAt), sql`'admin' = any(${operators.roles})`))
      .orderBy(asc(operators.id))
      .for('update');
    const [t] = await tx.select({ roles: operators.roles, disabledAt: operators.disabledAt }).from(operators).where(eq(operators.id, id)).for('update');
    if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'operator_not_found');
    return { roles: t.roles, disabled: !!t.disabledAt, isAdmin: t.roles.includes('admin') && !t.disabledAt, activeAdmins: admins.length };
  }
}

/** ประวัติการกระทำของทีมงาน · ผู้ดูแลเห็นทุกคน · คนอื่นเห็นเฉพาะของตัวเอง · แก้/ลบไม่ได้ */
@Controller('v1/ops/audit')
@UseGuards(OperatorGuard)
export class OpsAuditController {
  constructor(@Inject(PLATFORM_DB) private readonly pdb: Db | null) {}

  @Get()
  async list(@Ops() o: OpsCtx, @Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const db = requirePlatformDb(this.pdb);
    const f = parse(auditQ, query);
    const operatorId = hasRole(o, 'admin') ? f.operator : o.operatorId;
    const conds = [sql`true`];
    if (operatorId) conds.push(sql`l.operator_id = ${operatorId}`);
    if (f.org) conds.push(sql`l.org_id = ${f.org}`);
    if (f.action) conds.push(sql`l.action like ${`${f.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`);
    if (f.from) conds.push(sql`l.at >= ${f.from}::date`);
    if (f.to) conds.push(sql`l.at < ${f.to}::date + 1`);
    const limit = f.format === 'csv' ? 5000 : 200;
    const rows = (
      await db.execute<{ id: number; at: Date; action: string; org_id: string | null; entity_type: string | null; entity_id: string | null; detail: unknown; username: string | null; display_name: string | null }>(sql`
        select l.id, l.at, l.action, l.org_id, l.entity_type, l.entity_id, l.detail, op.username, op.display_name
          from platform.audit_log l left join platform.operators op on op.id = l.operator_id
         where ${sql.join(conds, sql` and `)}
         order by l.id desc limit ${limit}`)
    ).rows;
    const orgIds = [...new Set(rows.map((r) => r.org_id).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (orgIds.length) {
      const shops = (
        await db.execute<{ org_id: string; name: string }>(
          sql`select org_id, name from platform.shop_list() where org_id in (${sql.join(orgIds.map((x) => sql`${x}::uuid`), sql`, `)})`,
        )
      ).rows;
      for (const s of shops) names.set(s.org_id, s.name);
    }
    await opsAudit(db, o, { action: f.format === 'csv' ? 'audit.export' : 'audit.view', detail: { operator: operatorId ?? null, org: f.org ?? null, action: f.action ?? null, count: rows.length } });
    const out = rows.map((r) => ({
      id: r.id,
      at: r.at,
      operator: r.username ? { username: r.username, displayName: r.display_name } : null,
      orgId: r.org_id,
      shop: r.org_id ? (names.get(r.org_id) ?? null) : null,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      detail: r.detail,
    }));
    if (f.format === 'csv') {
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', 'attachment; filename="ops-audit.csv"');
      const cell = (v: unknown) => {
        const t = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
        // กันสูตรใน Excel/Sheets (=, +, -, @) และใส่เครื่องหมายคำพูดเสมอ
        const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const lines = out.map((r) =>
        [new Date(r.at).toISOString(), r.operator?.username ?? '', r.shop ?? '', r.action, r.entityType ? `${r.entityType}:${r.entityId ?? ''}` : '', r.detail].map(cell).join(','),
      );
      return ['at,operator,shop,action,entity,detail', ...lines].join('\n');
    }
    return { rows: out };
  }
}
