import { Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import { withTenant, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AppError } from '../common/http.js';
import { CONFIG, type Config } from '../config.js';
import { DB } from '../infra.js';
import { csv } from '../p2/common.js';

/**
 * BIL-01/02 · บิลค่าระบบที่ทีมผู้ให้บริการออกให้ร้าน (อ่านอย่างเดียว · เจ้าของ/ผู้จัดการ)
 * อ่านผ่าน app.platform_invoice* ที่ผูก app.org_id → เห็นเฉพาะบิลของร้านตัวเอง
 */
@Controller('v1/billing/invoices')
@UseGuards(SessionGuard)
@Roles('owner', 'manager')
export class PlatformInvoicesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Get()
  async list(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = (
        await tx.execute<{ id: string; period: string; number: string; status: string; total: string; issued_at: Date; due_at: Date; paid_at: Date | null; releases: number }>(
          sql`select * from app.platform_invoices()`,
        )
      ).rows;
      return { rows: rows.map((r) => ({ id: r.id, period: r.period, number: r.number, status: r.status, total: Number(r.total), issuedAt: r.issued_at, dueAt: r.due_at, paidAt: r.paid_at, releases: r.releases })) };
    });
  }

  @Get(':id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const [inv] = (await tx.execute<{ id: string; period: string; number: string; status: string; total: string; issued_at: Date; due_at: Date; paid_at: Date | null; releases: number }>(sql`select * from app.platform_invoices() where id = ${id}`)).rows;
      if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const lines = (await tx.execute<{ id: string; kind: string; description: string; quantity: number; amount: string; reason: string | null; reference: string | null }>(sql`select * from app.platform_invoice_lines(${id})`)).rows;
      const usage = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.platform_invoice_usage(${id})`)).rows;
      return {
        id: inv.id,
        period: inv.period,
        number: inv.number,
        status: inv.status,
        total: Number(inv.total),
        issuedAt: inv.issued_at,
        dueAt: inv.due_at,
        paidAt: inv.paid_at,
        /** Q5 ชื่อผู้ให้บริการบนเอกสาร (ค่าตั้งของแพลตฟอร์ม · ยังไม่ตั้ง = null) */
        provider: this.config.PLATFORM_PROVIDER_NAME ?? null,
        lines: lines.map((l) => ({ id: l.id, kind: l.kind, description: l.description, quantity: l.quantity, amount: Number(l.amount), reason: l.reason, reference: l.reference })),
        usageCount: usage[0]?.n ?? 0,
      };
    });
  }

  /** รายการ usage ทั้งหมดที่ตรึงในบิล (CSV · ไม่มีข้อมูลลูกค้า) */
  @Get(':id/usage.csv')
  async usageCsv(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const rows = await withTenant(this.db, a, async (tx) => {
      const [inv] = (await tx.execute<{ number: string }>(sql`select number from app.platform_invoices() where id = ${id}`)).rows;
      if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const u = (await tx.execute<{ usage_event_id: string; kind: string; amount: string; occurred_at: Date; asset_code: string | null; late: boolean }>(sql`select * from app.platform_invoice_usage(${id})`)).rows;
      return { number: inv.number, u };
    });
    const body = csv([
      ['occurred_at', 'kind', 'asset', 'amount_baht', 'late', 'event_id'],
      ...rows.u.map((r) => [new Date(r.occurred_at).toISOString(), r.kind, r.asset_code ?? '', (Number(r.amount) / 100).toFixed(2), r.late ? 'yes' : '', r.usage_event_id]),
    ]);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${rows.number}.csv"`);
    res.send(body);
  }
}
