import { Body, Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { bills, customers, rentals, withTenant, type Db } from '@rental/db';
import { desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError, parse } from '../common/http.js';
import { DB } from '../infra.js';
import { Auth, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { maskDocNo, normalizeDocNo, normalizePhone } from '@rental/core';
import { billBalanceSql } from './billing.js';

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
  docNo: z.string().trim().min(4).max(30).optional(),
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
  docNo: clearable(z.string().trim().min(4).max(30)),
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

  /** ค้นจากชื่อ ห้อง หรือเบอร์ · ไม่ใส่คำค้น = ลูกค้าล่าสุด */
  @Get()
  async search(@Auth() a: AuthCtx, @Query('q') q?: string) {
    const term = (q ?? '').trim().slice(0, 60);
    return withTenant(this.db, a, (tx) =>
      tx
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
          balance: sql<number>`coalesce(${billBalanceSql}, 0)`.mapWith(Number),
        })
        .from(customers)
        .leftJoin(bills, sql`${bills.customerId} = ${customers.id} and ${bills.status} = 'open'`)
        .where(
          term
            ? or(
                ilike(customers.fullName, `%${escapeLike(term)}%`),
                eq(customers.hotelRoom, term),
                ilike(customers.phone, `%${escapeLike(term)}%`),
                ...(normalizeDocNo(term) ? [eq(customers.docNoNorm, normalizeDocNo(term)!)] : []),
                ...(normalizePhone(term) ? [eq(customers.phoneNorm, normalizePhone(term)!)] : []),
              )
            : undefined,
        )
        .orderBy(desc(customers.createdAt))
        .limit(30)
        .then((rows) => rows.map(({ docNoNorm, ...r }) => ({ ...r, docNoMasked: maskDocNo(docNoNorm) }))),
    );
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
        .select({ id: rentals.id, status: rentals.status, startAt: rentals.startAt, dueAt: rentals.dueAt, returnedAt: rentals.returnedAt })
        .from(rentals)
        .where(eq(rentals.customerId, id))
        .orderBy(desc(rentals.startAt))
        .limit(50);
      const [openBill] = await tx
        .select({ id: bills.id, balance: sql<number>`${billBalanceSql}`.mapWith(Number) })
        .from(bills)
        .where(sql`${bills.customerId} = ${id} and ${bills.status} = 'open'`);
      return { ...publicCustomer(c), rentals: history, openBill: openBill ?? null };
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
        });
        return publicCustomer(row!);
      }),
    );
  }
}

/** ค่าที่ระบบคิดเอง: ค่าเทียบหาลูกค้าซ้ำ · ส่งกลุ่มมา = ยืนยันกลุ่มแล้ว */
function derived(input: { kind?: string; docNo?: string | null; phone?: string | null }) {
  return {
    ...(input.kind !== undefined ? { kindConfirmed: true } : {}),
    ...(input.docNo !== undefined ? { docNoNorm: normalizeDocNo(input.docNo) } : {}),
    ...(input.phone !== undefined ? { phoneNorm: normalizePhone(input.phone) } : {}),
  };
}

/** ลูกค้าที่ส่งให้หน้าเว็บ: เลขเอกสารแค่ 4 ตัวท้าย (ข้อมูลส่วนบุคคล) */
function publicCustomer<T extends { docNo: string | null; docNoNorm: string | null; phoneNorm: string | null }>(c: T) {
  const { docNo: _d, docNoNorm, phoneNorm: _p, ...rest } = c;
  return { ...rest, docNoMasked: maskDocNo(docNoNorm) };
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}
