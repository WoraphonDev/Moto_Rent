import { Body, Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { bills, customers, rentals, withTenant, type Db } from '@rental/db';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { groupTrips, maskDocNo, normalizeDocNo, normalizePhone, TRIP_GAP_DAYS } from '@rental/core';
import { localToday, orgTimezone } from '../p2/common.js';
import { stayCheckoutSql, stayRoomSql } from './stay-sql.js';
import { billBalanceSql } from './billing.js';

const LIST_FILTERS = ['active', 'owing', 'checkout_today', 'blocked'] as const;
type ListFilter = (typeof LIST_FILTERS)[number];

const customerBody = z.object({
  fullName: z.string().trim().min(1).max(100),
  nationality: z.string().trim().max(40).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, 'phone_format')
    .optional(),
  email: z.string().trim().email().max(120).optional(),
  hotelRoom: z.string().trim().max(10).optional(),
  checkoutDate: z.string().date().optional(),
  notes: z.string().trim().max(1000).optional(),
  /** ช่วง 2a: กลุ่มลูกค้า · ส่งมา = พนักงานยืนยันกลุ่มแล้ว (ป้าย "ยังไม่ระบุ" หาย) */
  kind: z.enum(['thai', 'foreign']).optional(),
  /** เลขพาสปอร์ต (ต่างชาติ) / เลขบัตรประชาชน (ไทย) · ตอบกลับเป็น 4 ตัวท้ายเท่านั้น */
  docNo: z.string().trim().min(4).max(30).regex(/^[A-Za-z0-9 ./-]+$/, 'doc_no_format').optional(),
  lineId: z.string().trim().max(60).optional(),
  province: z.string().trim().max(60).optional(),
});
/** ตอนแก้ไข ช่องที่ไม่บังคับส่งสตริงว่างหรือ null มา = ล้างค่าเดิม */
const clearable = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === '' ? null : v), t.nullable().optional());
const customerPatch = z.object({
  fullName: customerBody.shape.fullName.optional(),
  nationality: clearable(z.string().trim().max(40)),
  phone: clearable(z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, 'phone_format')),
  email: clearable(z.string().trim().email().max(120)),
  hotelRoom: clearable(z.string().trim().max(10)),
  checkoutDate: clearable(z.string().date()),
  notes: clearable(z.string().trim().max(1000)),
  kind: z.enum(['thai', 'foreign']).optional(),
  docNo: clearable(z.string().trim().min(4).max(30).regex(/^[A-Za-z0-9 ./-]+$/, 'doc_no_format')),
  lineId: clearable(z.string().trim().max(60)),
  province: clearable(z.string().trim().max(60)),
}).extend({
  doNotRent: z.boolean().optional(),
  doNotRentReason: z.string().trim().max(300).nullable().optional(),
});

/** ลูกค้า (mock 1.10 / 1.W6) */
@Controller('v1/customers')
@UseGuards(SessionGuard)
export class CustomersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * ค้นจากชื่อ ห้อง หรือเบอร์ · ไม่ใส่คำค้น = ลูกค้าล่าสุด
   * f = ตัวกรองด่วน (หน้าตาใหม่ช่วง 4): active เช่าอยู่ · owing ค้างเงิน · checkout_today เช็คเอาท์วันนี้ · blocked ไม่ให้เช่า
   * ทุกแถวมีป้าย: เช่าอยู่กี่สัญญา · เลยกำหนด · เช็คเอาท์วันนี้ · จำนวนทริป (กลับมาเช่า) · ที่พักล่าสุด
   */
  @Get()
  async search(@Auth() a: AuthCtx, @Query('q') q?: string, @Query('f') f?: string) {
    const term = (q ?? '').trim().slice(0, 60);
    if (f !== undefined && !LIST_FILTERS.includes(f as ListFilter)) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return withTenant(this.db, a, async (tx) => {
      const today = await localToday(tx, await orgTimezone(tx, a.orgId));
      const active = sql<number>`(select count(*)::int from rentals r where r.customer_id = ${customers.id} and r.status = 'active' and r.released_at is not null)`;
      const overdue = sql<boolean>`exists (select 1 from rentals r where r.customer_id = ${customers.id} and r.status = 'active' and r.released_at is not null and r.due_at < now())`;
      const checkoutToday = sql<boolean>`exists (select 1 from rentals r where r.customer_id = ${customers.id} and r.status = 'active'
        and coalesce(r.stay_checkout_date, case when not r.stay_recorded then ${customers.checkoutDate} end) = ${today}::date)`;
      // ทริป = สัญญาที่เริ่มห่างจากจบสัญญาก่อนหน้า (ค่ามากสุดที่ผ่านมา) เกิน 7 วัน · กติกาเดียวกับ core groupTrips
      const trips = sql<number>`(select count(*)::int from (
          select r.start_at, max(coalesce(r.returned_at, r.due_at)) over (order by r.start_at, r.id rows between unbounded preceding and 1 preceding) as prev_end
          from rentals r where r.customer_id = ${customers.id} and r.status <> 'cancelled') t
        where t.prev_end is null or t.start_at - t.prev_end > make_interval(days => ${TRIP_GAP_DAYS}))`;
      // ห้องของสัญญาเก่าก่อนมีที่พักติดสัญญา (2a) ใช้ห้องของลูกค้า · กติกาเดียวกับ stayRoomSql
      const lastStay = sql<string | null>`(select nullif(concat_ws(' · ', r.stay_name, (select 'ห้อง ' || x from coalesce(r.stay_room, case when not r.stay_recorded then ${customers.hotelRoom} end) x where x is not null)), '')
        from rentals r where r.customer_id = ${customers.id} and r.status <> 'cancelled' order by r.start_at desc limit 1)`;
      const balance = sql<number>`coalesce(${billBalanceSql}, 0)`;
      const filter =
        f === 'active' ? sql`${active} > 0` : f === 'owing' ? sql`${balance} > 0` : f === 'checkout_today' ? checkoutToday : f === 'blocked' ? sql`${customers.doNotRent}` : undefined;
      const rows = await tx
        .select({
          id: customers.id,
          fullName: customers.fullName,
          nationality: customers.nationality,
          phone: customers.phone,
          hotelRoom: customers.hotelRoom,
          checkoutDate: customers.checkoutDate,
          doNotRent: customers.doNotRent,
          kind: customers.kind,
          kindConfirmed: customers.kindConfirmed,
          docNoNorm: customers.docNoNorm,
          openBillId: bills.id,
          balance: balance.mapWith(Number),
          activeCount: active.mapWith(Number),
          overdue: overdue.mapWith(Boolean),
          checkoutToday: checkoutToday.mapWith(Boolean),
          trips: trips.mapWith(Number),
          lastStay,
        })
        .from(customers)
        .leftJoin(bills, sql`${bills.customerId} = ${customers.id} and ${bills.status} = 'open'`)
        .where(
          and(
            filter,
            term
            ? or(
                ilike(customers.fullName, `%${escapeLike(term)}%`),
                eq(customers.hotelRoom, term),
                ilike(customers.phone, `%${escapeLike(term)}%`),
                ...(normalizeDocNo(term) ? [eq(customers.docNoNorm, normalizeDocNo(term)!)] : []),
                ...(normalizePhone(term) ? [eq(customers.phoneNorm, normalizePhone(term)!)] : []),
              )
            : undefined,
          ),
        )
        .orderBy(desc(customers.createdAt))
        .limit(f ? 100 : 30);
      return rows.map(({ docNoNorm, ...r }) => ({ ...r, docNoMasked: maskDocNo(docNoNorm) }));
    });
  }

  /**
   * หาลูกค้าซ้ำก่อนสร้างใหม่ (ช่วง 2a): เลขเอกสารหรือเบอร์ตรงกัน · ตอบแค่ข้อมูลพอให้พนักงานเลือกคนเดิม
   */
  @Get('match')
  async match(@Auth() a: AuthCtx, @Query('docNo') docNo?: string, @Query('phone') phone?: string) {
    const doc = normalizeDocNo(docNo);
    const tel = normalizePhone(phone);
    if (!doc && !tel) return [];
    return withTenant(this.db, a, async (tx) => {
      const rows = await tx
        .select({ id: customers.id, fullName: customers.fullName, kind: customers.kind, kindConfirmed: customers.kindConfirmed, docNoNorm: customers.docNoNorm, phoneNorm: customers.phoneNorm, phone: customers.phone, doNotRent: customers.doNotRent })
        .from(customers)
        .where(or(...(doc ? [eq(customers.docNoNorm, doc)] : []), ...(tel ? [eq(customers.phoneNorm, tel)] : [])))
        .orderBy(desc(customers.createdAt))
        .limit(5);
      return rows.map(({ docNoNorm, phoneNorm, ...r }) => ({ ...r, docNoMasked: maskDocNo(docNoNorm), matchedBy: doc && docNoNorm === doc ? 'doc' : 'phone' }));
    });
  }

  @Post()
  async create(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(customerBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [row] = await tx
          .insert(customers)
          .values({ orgId: a.orgId, createdBy: a.userId, ...input, ...derived(input) })
          .returning();
        await audit(tx, a, { action: 'customer.created', entityType: 'customer', entityId: row!.id });
        return publicCustomer(row!);
      }),
    );
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [c] = await tx.select().from(customers).where(eq(customers.id, id));
      if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const history = await tx
        .select({
          id: rentals.id,
          status: rentals.status,
          startAt: rentals.startAt,
          dueAt: rentals.dueAt,
          returnedAt: rentals.returnedAt,
          releasedAt: rentals.releasedAt,
          stayName: rentals.stayName,
          stayRoom: stayRoomSql,
          stayCheckout: stayCheckoutSql,
          codes: sql<string | null>`(select string_agg(coalesce(ri.code, ri.label), ', ' order by coalesce(ri.code, ri.label)) from (
              select a2.code, v.label from rental_items x left join assets a2 on a2.id = x.asset_id left join asset_variants v on v.id = x.variant_id where x.rental_id = ${rentals.id}) ri)`,
          amount: sql<number>`(select coalesce(sum(l.amount), 0) from bill_lines l where l.rental_id = ${rentals.id})`.mapWith(Number),
        })
        .from(rentals)
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(eq(rentals.customerId, id))
        .orderBy(desc(rentals.startAt))
        .limit(200);
      const [openBill] = await tx
        .select({ id: bills.id, balance: sql<number>`${billBalanceSql}`.mapWith(Number) })
        .from(bills)
        .where(sql`${bills.customerId} = ${id} and ${bills.status} = 'open'`);
      // สถิติ 4 ช่อง + ทริป (สัญญาที่ไม่ยกเลิก) · ใช้จ่ายรวม = รับเงิน − คืนเงิน ทุกบิลของลูกค้า
      const [spent] = (
        await tx.execute<{ spent: string }>(sql`
          select (select coalesce(sum(p.amount), 0) from payments p join bills b on b.id = p.bill_id where b.customer_id = ${id})
               - (select coalesce(sum(f.amount), 0) from refunds f join bills b on b.id = f.bill_id where b.customer_id = ${id}) as spent`)
      ).rows;
      const now = Date.now();
      const rows = history.map((r) => {
        const end = r.returnedAt ?? r.dueAt;
        const days = Math.max(1, Math.ceil((end.getTime() - r.startAt.getTime()) / 86_400_000));
        return { ...r, days, overdue: r.status === 'active' && !!r.releasedAt && r.dueAt.getTime() < now };
      });
      const kept = rows.filter((r) => r.status !== 'cancelled');
      const trips = groupTrips(kept.map((r) => ({ id: r.id, startAt: r.startAt, endAt: r.returnedAt ?? r.dueAt })))
        .reverse()
        .map((tr) => {
          const rs = kept.filter((r) => tr.rentalIds.includes(r.id));
          const stays = [...new Set(rs.map((r) => [r.stayName, r.stayRoom ? `ห้อง ${r.stayRoom}` : null].filter(Boolean).join(' · ')).filter(Boolean))];
          return { startAt: tr.startAt, endAt: tr.endAt, rentalIds: tr.rentalIds, stays, amount: rs.reduce((s, r) => s + r.amount, 0) };
        });
      return {
        ...publicCustomer(c),
        rentals: rows,
        openBill: openBill ?? null,
        trips,
        stats: { trips: trips.length, rentals: kept.length, days: kept.reduce((s, r) => s + r.days, 0), spent: Number(spent?.spent ?? 0) },
      };
    });
  }

  @Patch(':id')
  async patch(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(customerPatch, body);
    if (input.doNotRent && !input.doNotRentReason) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_required');
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        const [before] = await tx.select().from(customers).where(eq(customers.id, id));
        if (!before) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        const base = input.doNotRent === false ? { ...input, doNotRentReason: null } : input;
        const patch = { ...base, ...derived(input) };
        const [row] = await tx.update(customers).set(patch).where(eq(customers.id, id)).returning();
        const flagChanged = input.doNotRent !== undefined && input.doNotRent !== before.doNotRent;
        await audit(tx, a, {
          action: flagChanged ? (input.doNotRent ? 'customer.flagged_do_not_rent' : 'customer.unflagged') : 'customer.updated',
          entityType: 'customer',
          entityId: id,
          reason: input.doNotRentReason ?? null,
          risk: flagChanged ? 'risky' : 'normal',
          // ค่าเดิม→ใหม่เฉพาะช่องที่ส่งมาและเปลี่ยนจริง (ประวัติแสดงเป็นภาษาคน · เลขเอกสารเก็บแค่ 4 ตัวท้าย)
          ...changedFields(before, row!, Object.keys(input)),
        });
        return publicCustomer(row!);
      }),
    );
  }
}

function changedFields(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]) {
  const b: Record<string, unknown> = {};
  const n: Record<string, unknown> = {};
  for (const k of keys) {
    const key = k === 'docNo' ? 'docNoNorm' : k;
    if (String(before[key] ?? '') === String(after[key] ?? '')) continue;
    const out = k === 'docNo' ? 'docNo' : k;
    b[out] = k === 'docNo' ? maskDocNo(before.docNoNorm as string | null) : (before[key] ?? null);
    n[out] = k === 'docNo' ? maskDocNo(after.docNoNorm as string | null) : (after[key] ?? null);
  }
  return Object.keys(n).length ? { before: b, after: n } : {};
}

/** ส่งกลุ่มมา = พนักงานยืนยันกลุ่มแล้ว · ค่าเทียบหาลูกค้าซ้ำฐานข้อมูลคำนวณเอง (trigger customers_norm · ทุกช่องทาง) */
function derived(input: { kind?: string }) {
  return input.kind !== undefined ? { kindConfirmed: true } : {};
}

/** ลูกค้าที่ส่งให้หน้าเว็บ: เลขเอกสารแค่ 4 ตัวท้าย (ข้อมูลส่วนบุคคล) */
function publicCustomer<T extends { docNo: string | null; docNoNorm: string | null; phoneNorm: string | null }>(c: T) {
  const { docNo: _d, docNoNorm, phoneNorm: _p, ...rest } = c;
  return { ...rest, docNoMasked: maskDocNo(docNoNorm) };
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}
