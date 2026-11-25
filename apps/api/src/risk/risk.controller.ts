import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { RISK_GROUPS, RISK_RULES, riskLevel, riskParams, riskRule, riskThresholdText, validateRiskParams, type RiskRule } from '@rental/core';
import { cashShifts, memberships, orgSettings, riskReviews, riskSettings, users, withTenant, type Db, type Tx } from '@rental/db';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { localToday, orgTimezone } from '../p2/common.js';
import { riskItemKey, riskItems, type RiskItem, type RiskRange } from './facts.js';

const monthQ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const ruleBody = z.object({ enabled: z.boolean().optional(), params: z.record(z.string(), z.unknown()).optional() });
/**
 * shown = { คีย์: ยอด } ของรายการที่หน้าเว็บแสดงอยู่ตอนกด · กันรายการ/ยอดที่เข้ามาระหว่างดูกับกด ถูกนับว่าเห็นแล้ว
 * ไม่ส่ง = ทุกรายการตอนนี้ · จำกัด 1,500 รายการให้พอดีขนาดคำขอ (256kb) · มากกว่านั้นหน้าเว็บไม่ต้องส่ง
 */
export const REVIEW_SHOWN_MAX = 1_500;
const reviewBody = z.object({
  ruleId: z.string(),
  month: monthQ,
  shown: z
    .record(z.string().max(160), z.number().int())
    .refine((o) => Object.keys(o).length <= REVIEW_SHOWN_MAX)
    .optional(),
});

/**
 * รายงานความเสี่ยง "มีอะไรน่าห่วง?" + ตั้งเกณฑ์ (หน้าตาใหม่ ช่วง 2d · mock reports การ์ดที่ 5)
 * เจ้าของเท่านั้น (Roles + RLS ของ risk_settings/risk_reviews) · ไม่เพิ่มสิทธิ์ผู้จัดการ
 * แสดงข้อเท็จจริงรายพนักงาน ไม่ตัดสินว่าใครผิด · ทุกการแก้เกณฑ์/กดตรวจแล้วเข้าประวัติ
 */
@Controller('v1/risk')
@UseGuards(SessionGuard)
@Roles('owner')
export class RiskController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** 19 เรื่อง + เกณฑ์ที่ใช้อยู่ (ค่าตั้งต้น + ที่เจ้าของแก้) */
  @Get('rules')
  async rules(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const saved = await this.savedSettings(tx);
      return { groups: RISK_GROUPS, rules: RISK_RULES.map((r) => this.ruleView(r, saved.get(r.id))) };
    });
  }

  @Put('rules/:id')
  async putRule(@Auth() a: AuthCtx, @Param('id') id: string, @Body() body: unknown) {
    const rule = riskRule(id);
    if (!rule) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const input = parse(ruleBody, body);
    if (input.enabled === undefined && input.params === undefined) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(riskSettings).where(eq(riskSettings.ruleId, id)).for('update');
        // แก้บางค่า = ค่าอื่นที่เจ้าของตั้งไว้คงเดิม · ตรวจกับชุดที่รวมแล้ว (กลางไม่เกินสูง)
        const current = riskParams(rule, before?.params as Record<string, unknown> | undefined);
        if (input.params) {
          for (const k of Object.keys(input.params)) if (!rule.params.some((p) => p.key === k)) throw new AppError(HttpStatus.BAD_REQUEST, 'unknown_param');
          const problem = validateRiskParams(rule, { ...current, ...input.params });
          if (problem) throw new AppError(HttpStatus.BAD_REQUEST, problem);
        }
        const params = input.params ? riskParams(rule, { ...current, ...input.params }) : current;
        const enabled = input.enabled ?? before?.enabled ?? true;
        await tx
          .insert(riskSettings)
          .values({ orgId: a.orgId, ruleId: id, enabled, params, updatedBy: a.userId, updatedAt: new Date() })
          .onConflictDoUpdate({ target: [riskSettings.orgId, riskSettings.ruleId], set: { enabled, params, updatedBy: a.userId, updatedAt: new Date() } });
        const prev = { enabled: before?.enabled ?? true, params: riskParams(rule, before?.params as Record<string, unknown> | undefined) };
        // ปิดเรื่อง = ไม่เห็นความเสี่ยงนั้นอีก · เจ้าของควรเห็นชัดในประวัติ
        await audit(tx, a, { action: 'risk.threshold_updated', entityType: 'risk_rule', entityId: id, before: prev, after: { enabled, params }, risk: prev.enabled && !enabled ? 'risky' : 'normal' });
        return this.ruleView(rule, { enabled, params });
      }),
    );
  }

  /**
   * รายงานของเดือน (ตามเวลาร้าน) เทียบเดือนก่อน · ไม่ใส่เดือน = เดือนปัจจุบัน
   * แต่ละเรื่อง: ระดับ · จำนวน/ยอดเดือนนี้และเดือนก่อน · รายการ · ตรวจแล้วหรือยัง · ตารางรายพนักงาน (จำนวนรายการ + จำนวนกะ)
   */
  @Get('report')
  async report(@Auth() a: AuthCtx, @Query('month') monthIn?: string) {
    if (monthIn !== undefined && !monthQ.safeParse(monthIn).success) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return withTenant(this.db, a, async (tx) => {
      const tz = await orgTimezone(tx, a.orgId);
      const today = await localToday(tx, tz);
      const month = monthIn ?? today.slice(0, 7);
      if (month > today.slice(0, 7)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
      const prevMonth = shiftMonth(month, -1);
      const base = await this.base(tx, a, tz, today);
      const cur = await this.range(tx, base, month);
      const prev = await this.range(tx, base, prevMonth);
      const saved = await this.savedSettings(tx);
      const reviews = await tx.select().from(riskReviews).where(eq(riskReviews.month, `${month}-01`));

      const out = [];
      const perActor = new Map<string, Record<string, number>>();
      for (const rule of RISK_RULES) {
        const view = this.ruleView(rule, saved.get(rule.id));
        const unavailable = unavailableFor(rule, base);
        if (!view.enabled || unavailable) {
          out.push({ ...view, unavailable: unavailable ? rule.needs : null, level: 'normal', count: 0, total: 0, prevCount: 0, prevTotal: 0, prevLevel: 'normal', items: [], review: null });
          continue;
        }
        const items = await riskItems(tx, rule.id, cur);
        const prevItems = await riskItems(tx, rule.id, prev);
        for (const it of items) {
          if (!it.actorId) continue;
          const row = perActor.get(it.actorId) ?? {};
          row[rule.id] = (row[rule.id] ?? 0) + 1;
          perActor.set(it.actorId, row);
        }
        const rv = reviews.find((x) => x.ruleId === rule.id);
        // ต้องดูอีกครั้ง = มีรายการที่ไม่อยู่ในชุดที่เห็นตอนกดตรวจ หรือยอดเพิ่มขึ้น
        // (แถวเก่าก่อนมีชุดที่เห็น: เทียบเวลาเริ่มเข้าเกณฑ์ seenAt กับเวลากดตรวจ)
        const stale = rv
          ? rv.seen
            ? items.some((it) => {
                const k = riskItemKey(it);
                return !(k in rv.seen!) || (it.amount ?? 0) > rv.seen![k]!;
              })
            : items.some((it) => (it.seenAt ?? it.at) > rv.reviewedAt.toISOString())
          : false;
        out.push({
          ...view,
          unavailable: null,
          level: riskLevel(rule.id, items, view.params),
          prevLevel: riskLevel(rule.id, prevItems, view.params),
          count: items.length,
          total: sumAmount(items),
          prevCount: prevItems.length,
          prevTotal: sumAmount(prevItems),
          items: items.map((it) => ({ ...it, key: riskItemKey(it) })),
          // ตรวจแล้ว · มีรายการใหม่หลังกดตรวจ = ต้องดูอีกครั้ง
          review: rv ? { reviewedAt: rv.reviewedAt, reviewedBy: rv.reviewedBy, stale } : null,
        });
      }

      // แยกตามพนักงาน: จำนวนรายการต่อเรื่อง + จำนวนกะที่เปิดในเดือน (คนทำกะเยอะ ตัวเลขก็เยอะตาม)
      const people = await tx
        .select({ userId: users.id, name: users.displayName, role: memberships.role })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.orgId, a.orgId));
      const shifts = await tx
        .select({ userId: cashShifts.userId, n: sql<number>`count(*)::int` })
        .from(cashShifts)
        .where(and(gte(cashShifts.openedAt, new Date(cur.start)), lt(cashShifts.openedAt, new Date(cur.end))))
        .groupBy(cashShifts.userId);
      const staff = people
        .map((p) => ({ ...p, shifts: shifts.find((s) => s.userId === p.userId)?.n ?? 0, counts: perActor.get(p.userId) ?? {} }))
        .filter((p) => p.shifts > 0 || Object.keys(p.counts).length > 0);

      return {
        month,
        prevMonth,
        settings: { cashDrawerCap: base.cashDrawerCap, openTime: base.openTime, closeTime: base.closeTime, expiryWarnDays: base.expiryWarnDays },
        summary: { high: out.filter((x) => x.level === 'high').length, medium: out.filter((x) => x.level === 'medium').length },
        groups: RISK_GROUPS,
        rules: out,
        staff,
      };
    });
  }

  /** กด "ตรวจแล้ว" ของเรื่องหนึ่งในเดือนหนึ่ง (กดซ้ำ = อัปเดตเวลา) */
  @Post('reviews')
  @HttpCode(200)
  async review(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(reviewBody, body);
    if (!riskRule(input.ruleId)) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const tz = await orgTimezone(tx, a.orgId);
        const today = await localToday(tx, tz);
        if (input.month > today.slice(0, 7)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
        const month = `${input.month}-01`;
        // ชุดรายการที่เจ้าของเห็นตอนกดตรวจ · รายการที่เข้าเกณฑ์ทีหลัง (เพิ่มรถ เลื่อนวัน ขยายวันเตือน) = คีย์ใหม่
        const rule = riskRule(input.ruleId)!;
        const base = await this.base(tx, a, tz, today);
        const view = this.ruleView(rule, (await this.savedSettings(tx)).get(rule.id));
        const seen: Record<string, number> = {};
        if (view.enabled && !unavailableFor(rule, base)) {
          const shown = input.shown ?? null;
          for (const it of await riskItems(tx, rule.id, await this.range(tx, base, input.month))) {
            const k = riskItemKey(it);
            const now = it.amount ?? 0;
            // ยอดที่เห็น = ยอดน้อยกว่าระหว่างตอนดูกับตอนกด (ยอดเพิ่มระหว่างนั้น ยังนับว่าต้องดูอีก)
            if (!shown) seen[k] = now;
            else if (k in shown) seen[k] = Math.min(now, shown[k]!);
          }
        }
        // เวลาจากนาฬิกาฐานข้อมูล (นาฬิกาเดียวกับเวลาของรายการ) · ใช้เทียบว่ามีรายการใหม่หลังกดตรวจไหม
        const [row] = await tx
          .insert(riskReviews)
          .values({ orgId: a.orgId, ruleId: input.ruleId, month, reviewedBy: a.userId, reviewedAt: sql`clock_timestamp()`, seen })
          .onConflictDoUpdate({ target: [riskReviews.orgId, riskReviews.ruleId, riskReviews.month], set: { reviewedBy: a.userId, reviewedAt: sql`clock_timestamp()`, seen } })
          .returning();
        await audit(tx, a, { action: 'risk.reviewed', entityType: 'risk_rule', entityId: input.ruleId, after: { month: input.month } });
        return { ruleId: input.ruleId, month: input.month, reviewedAt: row!.reviewedAt, reviewedBy: a.userId };
      }),
    );
  }

  private async base(tx: Tx, a: AuthCtx, tz: string, today: string) {
    const [st] = await tx.select().from(orgSettings).where(eq(orgSettings.orgId, a.orgId));
    return {
      tz,
      today,
      cashDrawerCap: st?.cashDrawerCap ?? null,
      openTime: st?.openTime ?? null,
      closeTime: st?.closeTime ?? null,
      expiryWarnDays: st?.expiryWarnDays ?? 30,
      staffDiscountCap: st?.staffDiscountCap ?? 0,
    };
  }

  /** ช่วงเวลาจริงของเดือน (ตามเวลาร้าน) */
  private async range(tx: Tx, base: Omit<RiskRange, 'start' | 'end' | 'current'>, m: string): Promise<RiskRange> {
    const [x] = (
      await tx.execute<{ start: string; end: string }>(sql`
        select (${`${m}-01`}::date::timestamp at time zone ${base.tz}) as start, ((${`${m}-01`}::date + interval '1 month')::timestamp at time zone ${base.tz}) as end`)
    ).rows;
    return { ...base, start: new Date(x!.start).toISOString(), end: new Date(x!.end).toISOString(), current: m === base.today.slice(0, 7) };
  }

  private async savedSettings(tx: Tx) {
    const rows = await tx.select().from(riskSettings);
    return new Map(rows.map((r) => [r.ruleId, { enabled: r.enabled, params: r.params as Record<string, unknown> }]));
  }

  private ruleView(rule: RiskRule, saved: { enabled: boolean; params: Record<string, unknown> } | undefined) {
    const params = riskParams(rule, saved?.params);
    return {
      id: rule.id,
      group: rule.group,
      title: rule.title,
      fixedHigh: !!rule.fixedHigh,
      needs: rule.needs ?? null,
      enabled: saved?.enabled ?? true,
      params,
      paramDefs: rule.params,
      mediumText: riskThresholdText(rule, params, 'medium'),
      highText: riskThresholdText(rule, params, 'high'),
    };
  }
}

/** เรื่องนี้คิดไม่ได้เพราะร้านยังไม่ตั้งค่า (เวลาเปิด=ปิด ถือว่าไม่ได้ตั้ง) */
function unavailableFor(rule: RiskRule, base: { cashDrawerCap: number | null; openTime: string | null; closeTime: string | null }) {
  if (rule.needs === 'cashDrawerCap') return base.cashDrawerCap === null;
  if (rule.needs === 'openHours') return !base.openTime || !base.closeTime || base.openTime === base.closeTime;
  return false;
}

function shiftMonth(m: string, by: number): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sumAmount(items: RiskItem[]) {
  return items.reduce((s, x) => s + (x.amount ?? 0), 0);
}
