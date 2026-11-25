import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { fleetResult } from '@rental/core';
import { assets, fleetCounts, fleetCountScans, users, withTenant, type Db, type Tx } from '@rental/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { emit } from '../rental/billing.js';
import { tzOf } from './shifts.controller.js';

const startBody = z.object({ kind: z.enum(['morning', 'evening']) });
const scanBody = z.union([z.object({ qrToken: z.string().trim().min(8).max(64) }), z.object({ assetId: z.string().uuid() })]);
/** เลย 9:00 ยังไม่นับเช้า = เตือน */
const MORNING_DEADLINE_HOUR = 9;

/**
 * นับรถเช้า/เย็น (ADR 0002 ขั้น 5 · canvas "นับรถ")
 * สแกน QR ทุกคันในลาน → จบรอบ → รถที่ไม่เจอและไม่มีสัญญา (ไม่ได้ตั้งซ่อม) = หาย แจ้งเจ้าของ
 */
@Controller('v1/fleet-counts')
@UseGuards(SessionGuard)
export class FleetCountsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** สถานะการนับของวันนี้ + เตือนถ้าเลย 9:00 ยังไม่นับเช้า */
  @Get('today')
  async today(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const tz = await tzOf(tx, a.orgId);
      const [t] = (
        await tx.execute<{ date: string; hour: number }>(sql`select (now() at time zone ${tz})::date::text as date, extract(hour from now() at time zone ${tz})::int as hour`)
      ).rows;
      const rows = await tx.select().from(fleetCounts).where(eq(fleetCounts.businessDate, t!.date));
      const of = (k: string) => rows.find((r) => r.kind === k) ?? null;
      const morning = of('morning');
      return {
        date: t!.date,
        morning: morning && this.summary(morning),
        evening: of('evening') && this.summary(of('evening')!),
        morningOverdue: !morning?.completedAt && t!.hour >= MORNING_DEADLINE_HOUR,
      };
    });
  }

  /** เริ่มนับ (หรือกลับไปนับต่อรอบเดิมของวันนี้) */
  @Post()
  @HttpCode(200)
  async start(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { kind } = parse(startBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const tz = await tzOf(tx, a.orgId);
        const [{ date }] = (await tx.execute<{ date: string }>(sql`select (now() at time zone ${tz})::date::text as date`)).rows as [{ date: string }];
        await tx.insert(fleetCounts).values({ orgId: a.orgId, businessDate: date, kind, startedBy: a.userId }).onConflictDoNothing();
        const [c] = await tx.select().from(fleetCounts).where(and(eq(fleetCounts.businessDate, date), eq(fleetCounts.kind, kind), sql`${fleetCounts.branchId} is null`));
        return this.progress(tx, c!);
      }),
    );
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => this.progress(tx, await this.load(tx, id)));
  }

  /** สแกน QR บนรถ (หรือแตะเลือกคัน) · สแกนซ้ำไม่นับซ้ำ */
  @Post(':id/scan')
  @HttpCode(200)
  async scan(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(scanBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const c = await this.load(tx, id);
        if (c.completedAt) throw new AppError(HttpStatus.CONFLICT, 'count_closed');
        const [asset] = await tx
          .select({ id: assets.id, code: assets.code })
          .from(assets)
          .where('qrToken' in input ? eq(assets.qrToken, input.qrToken) : eq(assets.id, input.assetId));
        // QR ของร้านอื่นมองไม่เห็นใต้ RLS = ไม่ใช่รถของร้านนี้
        if (!asset) throw new AppError(HttpStatus.NOT_FOUND, 'asset_not_found');
        await tx.insert(fleetCountScans).values({ orgId: a.orgId, countId: id, assetId: asset.id, scannedBy: a.userId }).onConflictDoNothing();
        return { scanned: asset, ...(await this.progress(tx, c)) };
      }),
    );
  }

  /** จบรอบ: สรุปผล · รถหาย = รายการเสี่ยง + แจ้งเจ้าของ */
  @Post(':id/complete')
  @HttpCode(200)
  async complete(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const c = await this.load(tx, id, true);
        if (c.completedAt) return this.progress(tx, c);
        const p = await this.progress(tx, c);
        const missing = p.assets.filter((x) => x.result === 'missing').map((x) => ({ assetId: x.id, code: x.code }));
        const seenButRented = p.assets.filter((x) => x.result === 'seen_but_rented').map((x) => ({ assetId: x.id, code: x.code, rentalId: x.rentalId }));
        // เก็บผลรายคัน ณ ตอนจบรอบ · ดูย้อนหลังแล้วไม่เปลี่ยนตามสถานะรถภายหลัง (Codex B2/B3 ข้อ 5) · ไม่เก็บชื่อลูกค้าซ้ำในผล
        const snapshot = p.assets.map((x) => ({ id: x.id, code: x.code, status: x.status, scannedAt: x.scannedAt, rentalId: x.rentalId, result: x.result }));
        const result = { counts: p.counts, missing, seenButRented, assets: snapshot };
        const [row] = await tx
          .update(fleetCounts)
          .set({ completedAt: sql`now()`, completedBy: a.userId, missingCount: missing.length, result })
          .where(eq(fleetCounts.id, id))
          .returning();
        await audit(tx, a, {
          action: 'fleet.counted',
          entityType: 'fleet_count',
          entityId: id,
          after: { kind: c.kind, date: c.businessDate, ...p.counts, missing: missing.map((m) => m.code) },
          risk: missing.length ? 'risky' : 'normal',
        });
        if (missing.length) await emit(tx, a, 'owner.alert', { type: 'fleet_missing', countId: id, codes: missing.map((m) => m.code) });
        return this.progress(tx, row!);
      }),
    );
  }

  private async load(tx: Tx, id: string, lock = false) {
    const q = tx.select().from(fleetCounts).where(eq(fleetCounts.id, id));
    const [c] = lock ? await q.for('update') : await q;
    if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return c;
  }

  private summary(c: typeof fleetCounts.$inferSelect) {
    return { id: c.id, kind: c.kind, startedAt: c.startedAt, completedAt: c.completedAt, missingCount: c.missingCount };
  }

  /** รถทุกคัน (ยกเว้นปลดระวาง) พร้อมผลนับ · รอบที่จบแล้วใช้ผลที่บันทึกตอนจบ · รอบที่ยังนับอยู่คำนวณ ณ ตอนนี้ */
  private async progress(tx: Tx, c: typeof fleetCounts.$inferSelect) {
    const saved = c.completedAt ? (c.result as SavedResult | null) : null;
    if (saved?.counts) {
      const [by] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, c.completedBy ?? c.startedBy));
      // รอบเก่าก่อนมีผลรายคัน: มีแค่รายการที่หาย · บอกหน้าเว็บว่าเป็นผลไม่ครบ
      const list = saved.assets ?? (saved.missing ?? []).map((m) => ({ id: m.assetId, code: m.code, status: 'available', scannedAt: null, rentalId: null, result: 'missing' as const }));
      const rentalIds = [...new Set(list.map((x) => x.rentalId).filter((x): x is string => !!x))];
      const names = rentalIds.length
        ? (
            await tx.execute<{ id: string; customer: string }>(sql`
              select r.id, cu.full_name as customer from rentals r join customers cu on cu.id = r.customer_id
              where r.id in (${sql.join(rentalIds.map((i) => sql`${i}::uuid`), sql`, `)})`)
          ).rows
        : [];
      const nameOf = new Map(names.map((n) => [n.id, n.customer]));
      const info = await vehicleInfo(tx, list.map((x) => x.id));
      return {
        ...this.summary(c),
        date: c.businessDate,
        by: by?.name ?? '',
        counts: saved.counts,
        assets: list.map((x) => ({ ...x, ...(info.get(x.id) ?? NO_INFO), customer: x.rentalId ? (nameOf.get(x.rentalId) ?? null) : null })),
        snapshot: saved.assets ? ('full' as const) : ('missing_only' as const),
      };
    }
    return this.live(tx, c);
  }

  private async live(tx: Tx, c: typeof fleetCounts.$inferSelect) {
    const rows = await tx.execute<{ id: string; code: string; status: string; scanned_at: Date | null; rental_id: string | null; customer: string | null; type_name: string; model: string | null; color: string | null; plate: string | null }>(sql`
      select a.id, a.code, a.status, s.scanned_at, ri.rental_id, cu.full_name as customer, t.name as type_name, a.model, a.color, a.plate
      from assets a
      join asset_types t on t.id = a.asset_type_id
      left join fleet_count_scans s on s.count_id = ${c.id} and s.asset_id = a.id
      -- "ออก" = อยู่ในสัญญาที่ยังไม่คืน และกดปล่อยรถออกไปแล้ว · สัญญาที่ยังไม่ปล่อย รถยังอยู่ลาน (FIX-DAY-12a)
      left join (rental_items ri join rentals r on r.id = ri.rental_id and r.released_at is not null)
        on ri.asset_id = a.id and ri.released_at is null
      left join customers cu on cu.id = r.customer_id
      where a.status <> 'retired'
      order by a.code`);
    const list = rows.rows.map((r) => ({
      id: r.id,
      code: r.code,
      status: r.status,
      scannedAt: r.scanned_at,
      rentalId: r.rental_id,
      customer: r.customer,
      typeName: r.type_name,
      model: r.model,
      color: r.color,
      plate: r.plate,
      result: fleetResult(!!r.scanned_at, !!r.rental_id, r.status),
    }));
    const counts = { total: list.length, seen: 0, out: 0, maintenance: 0, missing: 0, seen_but_rented: 0 };
    for (const x of list) counts[x.result]++;
    const [by] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, c.completedBy ?? c.startedBy));
    return { ...this.summary(c), date: c.businessDate, by: by?.name ?? '', counts, assets: list, snapshot: 'live' as const };
  }
}

/** รุ่น/สี/ทะเบียนของรถ (ไว้จัดกระดานตามรุ่น) · ผลที่บันทึกไว้ไม่มีข้อมูลนี้ จึงอ่านจากรถตอนนี้ */
const NO_INFO = { typeName: '', model: null, color: null, plate: null };
async function vehicleInfo(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, typeof NO_INFO | { typeName: string; model: string | null; color: string | null; plate: string | null }>();
  const rows = (
    await tx.execute<{ id: string; type_name: string; model: string | null; color: string | null; plate: string | null }>(sql`
      select a.id, t.name as type_name, a.model, a.color, a.plate from assets a join asset_types t on t.id = a.asset_type_id
      where a.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`)
  ).rows;
  return new Map(rows.map((r) => [r.id, { typeName: r.type_name, model: r.model, color: r.color, plate: r.plate }]));
}

type SavedResult = {
  counts?: Record<string, number>;
  missing?: Array<{ assetId: string; code: string }>;
  assets?: Array<{ id: string; code: string; status: string; scannedAt: string | null; rentalId: string | null; result: 'seen' | 'out' | 'maintenance' | 'missing' | 'seen_but_rented' }>;
};
