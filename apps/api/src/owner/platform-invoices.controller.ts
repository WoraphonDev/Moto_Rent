import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { invoiceReference, maskPromptPay, promptPayPayload, promptPayTarget } from '@rental/core';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors.js';
import { parse, pgError } from '../common/http.js';
import { STORAGE, type Storage } from '../common/storage.js';
import { MAX_IMAGE_BYTES, sniffImage, uuidv7, type UploadedFileLike } from '../p1/files.js';
import { withTenant, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AppError } from '../common/http.js';
import { CONFIG, type Config } from '../config.js';
import { DB } from '../infra.js';
import { csv } from '../p2/common.js';

const reportBody = z.object({
  clientId: z.string().uuid(),
  amount: z.coerce.number().int().positive().max(100_000_000),
  transferredAt: z.string().datetime({ offset: true }),
  bankRef: z.string().trim().max(40).optional(),
});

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
    @Inject(STORAGE) private readonly storage: Storage,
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
    return withTenant(this.db, a, async (tx) => this.view(tx, id));
  }

  /**
   * BIL-03 แจ้งว่าโอนแล้ว · ยังไม่ใช่การชำระ จนทีมงานตรวจกับบัญชีธนาคาร
   * clientId จากเครื่อง (ส่งซ้ำได้ผลเดิม) · สลิปไม่บังคับ (รูปเท่านั้น · ใช้ประกอบ)
   */
  @Post(':id/reports')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('slip', { storage: memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 8, parts: 10 } }))
  async report(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @UploadedFile() file?: UploadedFileLike) {
    // แจ้งโอน = งานเงินของเจ้าของ · ผู้จัดการดูได้อย่างเดียว (02-navigation-roles)
    if (a.role !== 'owner') throw new AppError(HttpStatus.FORBIDDEN, 'forbidden');
    const input = parse(reportBody, body);
    let slip: { key: string; type: string } | null = null;
    if (file) {
      const type = sniffImage(file.buffer);
      if (!type) throw new AppError(HttpStatus.BAD_REQUEST, 'unsupported_file');
      slip = { key: `payment-slips/${a.orgId}/${uuidv7()}.${type.ext}`, type: type.contentType };
      await this.storage.put(slip.key, file.buffer, type.contentType);
    }
    try {
      return await withTenant(this.db, a, async (tx) => {
        await tx.execute(sql`select app.platform_report_payment(${id}, ${input.clientId}, ${input.amount}, ${input.transferredAt}::timestamptz, ${input.bankRef ?? null}, ${slip?.key ?? null}, ${slip?.type ?? null})`);
        return this.view(tx, id);
      });
    } catch (e) {
      // บันทึกไม่สำเร็จ (หรือเป็นการส่งซ้ำที่มีอยู่แล้ว) = ไม่เก็บสลิปที่เพิ่งอัปโหลด
      if (slip) await this.storage.remove(slip.key).catch(() => undefined);
      if (e instanceof AppError) throw e;
      const msg = pgError(e).message ?? '';
      for (const code of ['report_pending', 'invoice_not_payable', 'report_duplicate']) if (msg.includes(code)) throw new AppError(HttpStatus.CONFLICT, code);
      if (msg.includes('not_found')) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      return mapDbError(e);
    }
  }

  private async view(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string) {
    const [inv] = (await tx.execute<{ id: string; period: string; number: string; status: string; total: string; issued_at: Date; due_at: Date; paid_at: Date | null; releases: number }>(sql`select * from app.platform_invoices() where id = ${id}`)).rows;
    if (!inv) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const lines = (await tx.execute<{ id: string; kind: string; description: string; quantity: number; amount: string; reason: string | null; reference: string | null }>(sql`select * from app.platform_invoice_lines(${id})`)).rows;
    const usage = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.platform_invoice_usage(${id})`)).rows;
    const pays = (await tx.execute<{ kind: string; id: string; amount: string; at: Date; status: string; reason: string | null; has_slip: boolean }>(sql`select * from app.platform_invoice_payments(${id})`)).rows;
    const total = Number(inv.total);
    const confirmed = pays.filter((p) => p.kind === 'confirmed' && p.status === 'active').reduce((n, p) => n + Number(p.amount), 0);
    const reports = pays.filter((p) => p.kind === 'report');
    const pending = reports.find((r) => r.status === 'pending') ?? null;
    const lastRejected = [...reports].reverse().find((r) => r.status === 'rejected') ?? null;
    const remaining = Math.max(0, total - confirmed);
    // Q7: ยอดที่โต้แย้งและยังไม่ตัดสิน ไม่นับว่าเลยกำหนด (กฎเดียวกับยอดค้างฝั่งทีมงาน และการเตือนบิล)
    const [dq] = (
      await tx.execute<{ n: string }>(sql`select coalesce(sum(disputed_amount), 0) as n from support_cases
        where invoice_id = ${id} and topic = 'billing_dispute' and status <> 'closed' and resolution is null`)
    ).rows;
    const disputed = Math.min(remaining, Number(dq?.n ?? 0));
    const overdueDays = inv.status === 'issued' && remaining - disputed > 0 ? Math.max(0, Math.floor((Date.now() - new Date(inv.due_at).getTime()) / 86_400_000)) : 0;
    const ppId = this.config.PLATFORM_PROMPTPAY_ID && promptPayTarget(this.config.PLATFORM_PROMPTPAY_ID) ? this.config.PLATFORM_PROMPTPAY_ID : null;
    return {
      id: inv.id,
      period: inv.period,
      number: inv.number,
      status: inv.status,
      total,
      issuedAt: inv.issued_at,
      dueAt: inv.due_at,
      paidAt: inv.paid_at,
      /** Q5 ชื่อผู้ให้บริการบนเอกสาร (ค่าตั้งของแพลตฟอร์ม · ยังไม่ตั้ง = null) */
      provider: this.config.PLATFORM_PROVIDER_NAME ?? null,
      lines: lines.map((l) => ({ id: l.id, kind: l.kind, description: l.description, quantity: l.quantity, amount: Number(l.amount), reason: l.reason, reference: l.reference })),
      usageCount: usage[0]?.n ?? 0,
      payment: {
        confirmed,
        remaining,
        disputed,
        overdueDays,
        pendingReport: pending ? { id: pending.id, amount: Number(pending.amount), at: pending.at } : null,
        lastRejected: lastRejected && !pending ? { amount: Number(lastRejected.amount), at: lastRejected.at, reason: lastRejected.reason } : null,
        confirmations: pays.filter((p) => p.kind === 'confirmed').map((p) => ({ amount: Number(p.amount), at: p.at, status: p.status, reason: p.reason })),
        /** QR PromptPay ยอดคงเหลือ (สร้างในระบบ · ไม่มีบริการภายนอก) · ยังไม่ตั้งเลข = null */
        promptPay:
          ppId && inv.status === 'issued' && remaining > 0
            ? { payload: promptPayPayload(ppId, remaining, inv.number), id: maskPromptPay(ppId), reference: invoiceReference(inv.number), amount: remaining }
            : null,
      },
    };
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
