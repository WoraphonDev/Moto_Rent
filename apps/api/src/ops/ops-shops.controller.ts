import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { operators, shopNotes, type Db } from '@rental/db';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, parse } from '../common/http.js';
import { PLATFORM_DB } from '../infra.js';
import { opsAudit } from './audit.js';
import { hasRole, Ops, OpsRoles, type OpsCtx } from './context.js';
import { OperatorGuard } from './ops.guard.js';
import { requirePlatformDb } from './platform-db.js';
import { paymentKpis } from './payment-kpis.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidParam(id: string): string {
  if (!UUID_RE.test(id)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
  return id.toLowerCase();
}

interface ShopRow {
  org_id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended' | 'closed';
  timezone: string;
  created_at: Date;
  owner_username: string | null;
  owner_display_name: string | null;
  owner_phone: string | null;
  owner_totp: boolean;
  types_count: number;
  assets_count: number;
  staff_count: number;
  released_ever: boolean;
  releases_month: number;
  amount_month: string | number;
  last_active_at: Date | null;
}
interface DetailRow extends ShopRow {
  owner_email: string | null;
  owner_backup_left: number;
  members_count: number;
  devices_approved: number;
  first_release_at: Date | null;
}

export type ReadinessKey = 'types' | 'fleet' | 'totp' | 'staff';
/** ความพร้อม 5 ขั้น · นิยามเดียวกับการ์ดเตรียมร้าน (apps/web/src/lib/shop-setup.ts) · ขั้นสร้างร้านเสร็จเสมอ */
export function readiness(r: Pick<ShopRow, 'types_count' | 'assets_count' | 'owner_totp' | 'staff_count'>) {
  const checks: Array<[ReadinessKey, boolean]> = [
    ['types', r.types_count > 0],
    ['fleet', r.assets_count > 0],
    ['totp', r.owner_totp],
    ['staff', r.staff_count > 0],
  ];
  const missing = checks.filter(([, ok]) => !ok).map(([k]) => k);
  return { done: 1 + checks.length - missing.length, total: 5, missing };
}

/** เบอร์เจ้าของแสดงแค่ 4 ตัวท้าย (ใช้ยืนยันตอนคุยกับร้าน ไม่ใช่โทรหาจากหน้านี้) */
export function maskPhone(p: string | null): string | null {
  if (!p) return null;
  const d = p.replace(/\D/g, '');
  if (d.length < 4) return '••••';
  return `•••• ${d.slice(-4)}`;
}

const listQ = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(['active', 'suspended', 'closed']).optional(),
  ready: z.enum(['not_ready']).optional(),
});
const usageQ = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) });
const noteBody = z.object({ body: z.string().trim().min(1).max(2000) });

/**
 * PLT-02/03/04 · ข้อมูลระดับร้านเท่านั้น (ผ่าน platform.shop_* · role ทีมงานอ่านตารางร้านตรงไม่ได้)
 * ทุกคำขอมีแถวในประวัติการกระทำ (รวมการเปิดดู)
 * ข้อมูลติดต่อเจ้าของ: ผู้ดูแล/ซัพพอร์ตเท่านั้น · ไม่มี endpoint เปลี่ยนสถานะร้าน (Q4-A)
 */
@Controller('v1/ops')
@UseGuards(OperatorGuard)
export class OpsShopsController {
  constructor(@Inject(PLATFORM_DB) private readonly pdb: Db | null) {}

  private get db() {
    return requirePlatformDb(this.pdb);
  }

  private async shops(db: Db): Promise<ShopRow[]> {
    return (await db.execute<ShopRow & Record<string, unknown>>(sql`select * from platform.shop_list()`)).rows;
  }

  @Get('overview')
  async overview(@Ops() o: OpsCtx) {
    const db = this.db;
    const rows = await this.shops(db);
    const by = (s: ShopRow['status']) => rows.filter((r) => r.status === s).length;
    const notReady = rows.filter((r) => r.status === 'active' && !r.released_ever && readiness(r).done < 5);
    const out = {
      shops: { active: by('active'), suspended: by('suspended'), closed: by('closed'), total: rows.length },
      notReady: {
        count: notReady.length,
        sample: notReady.slice(0, 3).map((r) => ({ orgId: r.org_id, name: r.name, readiness: readiness(r).done })),
      },
      releasesMonth: {
        count: rows.reduce((n, r) => n + Number(r.releases_month), 0),
        amount: rows.reduce((n, r) => n + Number(r.amount_month), 0),
      },
      // B6: บิลที่มีการแจ้งโอนรอตรวจ · บิลเลยกำหนด 15 วันหลังออก (Q7)
      invoices: await paymentKpis(db, hasRole(o, 'admin', 'support')),
      at: new Date(),
    };
    await opsAudit(db, o, { action: 'overview.view' });
    return out;
  }

  @Get('shops')
  async list(@Ops() o: OpsCtx, @Query() query: unknown) {
    const db = this.db;
    const f = parse(listQ, query);
    const contact = hasRole(o, 'admin', 'support');
    const q = f.q?.toLowerCase() ?? '';
    const digits = q.replace(/\D/g, '');
    let rows = await this.shops(db);
    if (f.status) rows = rows.filter((r) => r.status === f.status);
    if (f.ready === 'not_ready') rows = rows.filter((r) => readiness(r).done < 5);
    if (q) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.slug.toLowerCase().includes(q) ||
          (contact && !!r.owner_username && r.owner_username.toLowerCase().includes(q)) ||
          // ค้นด้วยเบอร์: ผู้ดูแล/ซัพพอร์ต · อย่างน้อย 4 ตัว
          (contact && digits.length >= 4 && !!r.owner_phone && r.owner_phone.replace(/\D/g, '').includes(digits)),
      );
    }
    await opsAudit(db, o, { action: 'shops.list', detail: { q: f.q ?? null, status: f.status ?? null, ready: f.ready ?? null, count: rows.length } });
    return {
      rows: rows.map((r) => ({
        orgId: r.org_id,
        name: r.name,
        slug: r.slug,
        status: r.status,
        createdAt: r.created_at,
        readiness: readiness(r),
        owner: contact ? { username: r.owner_username, displayName: r.owner_display_name, totp: r.owner_totp } : null,
        releasesMonth: Number(r.releases_month),
        lastActiveAt: r.last_active_at,
      })),
    };
  }

  @Get('shops/:id')
  async detail(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    const r = await this.detailRow(db, id);
    await opsAudit(db, o, { action: 'shop.view', orgId: id, entityType: 'org', entityId: id });
    const contact = hasRole(o, 'admin', 'support');
    return {
      orgId: r.org_id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      timezone: r.timezone,
      createdAt: r.created_at,
      readiness: readiness(r),
      counts: {
        types: r.types_count,
        assets: r.assets_count,
        members: r.members_count,
        staff: r.staff_count,
        devicesApproved: r.devices_approved,
      },
      firstReleaseAt: r.first_release_at,
      releasesMonth: Number(r.releases_month),
      lastActiveAt: r.last_active_at,
      owner: contact
        ? {
            username: r.owner_username,
            displayName: r.owner_display_name,
            phone: maskPhone(r.owner_phone),
            email: r.owner_email,
            totp: r.owner_totp,
            backupCodesLeft: r.owner_backup_left,
          }
        : null,
    };
  }

  @Get('shops/:id/usage')
  @OpsRoles('admin', 'support', 'billing')
  async usage(@Ops() o: OpsCtx, @Param('id') rawId: string, @Query() query: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const { months } = parse(usageQ, query);
    await this.detailRow(db, id);
    const rows = (
      await db.execute<{ month: string; releases: number; reversals: number; extensions: number; amount: string }>(
        sql`select * from platform.shop_usage(${id}, ${months})`,
      )
    ).rows;
    await opsAudit(db, o, { action: 'shop.usage_view', orgId: id, entityType: 'org', entityId: id, detail: { months } });
    return { months: rows.map((m) => ({ month: m.month, releases: m.releases, reversals: m.reversals, extensions: m.extensions, amount: Number(m.amount) })) };
  }

  @Get('shops/:id/notes')
  @OpsRoles('admin', 'support')
  async notes(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    await this.detailRow(db, id);
    const rows = await db
      .select({ id: shopNotes.id, body: shopNotes.body, at: shopNotes.createdAt, by: operators.displayName })
      .from(shopNotes)
      .innerJoin(operators, eq(operators.id, shopNotes.operatorId))
      .where(eq(shopNotes.orgId, id))
      .orderBy(desc(shopNotes.createdAt))
      .limit(100);
    await opsAudit(db, o, { action: 'shop.notes_view', orgId: id, entityType: 'org', entityId: id });
    return { rows };
  }

  @Post('shops/:id/notes')
  @OpsRoles('admin', 'support')
  async addNote(@Ops() o: OpsCtx, @Param('id') rawId: string, @Body() body: unknown) {
    const db = this.db;
    const id = uuidParam(rawId);
    const { body: text } = parse(noteBody, body);
    await this.detailRow(db, id);
    return db.transaction(async (tx) => {
      const [n] = await tx.insert(shopNotes).values({ orgId: id, operatorId: o.operatorId, body: text }).returning({ id: shopNotes.id });
      await opsAudit(tx, o, { action: 'shop.note_added', orgId: id, entityType: 'shop_note', entityId: n!.id, detail: { length: text.length } });
      return { id: n!.id };
    });
  }

  /** PLT-04 แท็บประวัติทีมงานของร้านนี้ */
  @Get('shops/:id/audit')
  @OpsRoles('admin', 'support')
  async shopAudit(@Ops() o: OpsCtx, @Param('id') rawId: string) {
    const db = this.db;
    const id = uuidParam(rawId);
    await this.detailRow(db, id);
    const rows = (
      await db.execute<{ id: number; at: Date; action: string; entity_type: string | null; entity_id: string | null; detail: unknown; display_name: string | null }>(sql`
        select l.id, l.at, l.action, l.entity_type, l.entity_id, l.detail, op.display_name
          from platform.audit_log l left join platform.operators op on op.id = l.operator_id
         where l.org_id = ${id} order by l.id desc limit 100`)
    ).rows;
    await opsAudit(db, o, { action: 'shop.audit_view', orgId: id, entityType: 'org', entityId: id });
    return { rows: rows.map((r) => ({ id: r.id, at: r.at, action: r.action, entityType: r.entity_type, entityId: r.entity_id, detail: r.detail, by: r.display_name })) };
  }

  private async detailRow(db: Db, id: string): Promise<DetailRow> {
    const [r] = (await db.execute<DetailRow & Record<string, unknown>>(sql`select * from platform.shop_detail(${id})`)).rows;
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'shop_not_found');
    return r;
  }
}
