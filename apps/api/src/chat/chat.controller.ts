import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CHAT_PROVIDERS, chatConnections, chatConversations, chatMessages, chatSettings, withTenant, type ChatProvider, type Db } from '@rental/db';
import { chatQuickReplies, isForeignConversation, MESSENGER_WINDOW_HOURS, type LangOverride } from '@rental/core';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { TotpService } from '../auth/totp.service.js';
import { audit } from '../common/audit.js';
import { AppError, parse, pgError } from '../common/http.js';
import { RateLimiter } from '../common/rate-limit.js';
import { STORAGE, type Storage } from '../common/storage.js';
import { sniffImage, type UploadedFileLike } from '../p1/files.js';
import { DB } from '../infra.js';
import { billTotals } from '../rental/billing.js';
import { ChatService, messageView } from './chat.service.js';
import { OUT_TEXT_MAX, ProviderError, allowedMetaImageUrl } from './providers.js';

const providerParam = z.enum(CHAT_PROVIDERS);
const listQuery = z.object({
  filter: z.enum(['all', 'unread', 'waiting', 'mine', 'open', 'done']).default('all'),
  q: z.string().trim().max(60).optional(),
  before: z.string().datetime().optional(),
});
const patchBody = z
  .object({
    status: z.enum(['open', 'done']).optional(),
    langOverride: z.enum(['thai', 'foreign']).nullable().optional(),
    customerId: z.string().uuid().nullable().optional(),
    rentalId: z.string().uuid().nullable().optional(),
    assignedTo: z.string().uuid().nullable().optional(),
    disputeOpen: z.boolean().optional(),
  })
  .strict();
const sendBody = z
  .object({
    clientId: z.string().uuid(),
    text: z.string().min(1).max(OUT_TEXT_MAX),
    lang: z.enum(['th', 'en']),
    originalText: z.string().max(OUT_TEXT_MAX).optional(),
  })
  .strict();
const draftBody = z.object({ conversationId: z.string().uuid(), text: z.string().min(1).max(2000) }).strict();
const settingsBody = z
  .object({
    translateEnabled: z.boolean(),
    autoTranslateIncoming: z.boolean(),
    translateMonthlyCap: z.number().int().min(0).max(2_000_000),
    lineMonthlyQuota: z.number().int().min(0).max(1_000_000),
    lineQuotaWarn: z.boolean(),
    autoReplyEnabled: z.boolean(),
    autoReplyText: z.string().trim().min(1).max(500),
  })
  .strict();
const connectBody = z
  .object({
    secret: z.string().trim().min(16).max(200).regex(/^[\x21-\x7e]+$/),
    token: z.string().trim().min(20).max(1000).regex(/^[\x21-\x7e]+$/),
  })
  .strict();

/** ทิศของข้อความล่าสุดที่ไม่ใช่ตอบรับอัตโนมัติ */
const LAST_REAL_DIRECTION = sql`(select m.direction from chat_messages m where m.conversation_id = c.id and m.direction <> 'auto' order by m.created_at desc limit 1)`;
const KIND_PREVIEW: Record<string, string> = { image: '📷 รูปภาพ', sticker: 'สติกเกอร์', other: 'ข้อความชนิดอื่น' };

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** รูปที่ร้านส่งออก: LINE ใช้ไฟล์เดียวเป็นรูปตัวอย่างด้วย (≤ 1 MB) · หน้าเว็บย่อให้ก่อนอัปโหลด */
export const OUT_IMAGE_MAX_BYTES = 1024 * 1024;
const imageBody = z.object({ clientId: z.string().uuid() }).strict();

/** ADR 0003 · กล่องแชตรวม · ทุกคนในร้านเห็น/ตอบได้ · เชื่อมช่องทาง/ตั้งค่า = เจ้าของ */
@Controller('v1/chat')
@UseGuards(SessionGuard)
export class ChatController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly chat: ChatService,
    private readonly limiter: RateLimiter,
    private readonly totp: TotpService,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  @Get('summary')
  summary(@Auth() a: AuthCtx) {
    return this.chat.summary(a);
  }

  @Get('conversations')
  async list(@Auth() a: AuthCtx, @Query() query: unknown) {
    const q = parse(listQuery, query);
    return withTenant(this.db, a, async (tx) => {
      const where = [sql`true`];
      if (q.filter === 'unread') where.push(sql`c.unread_count > 0`);
      // ยังไม่ตอบ = เรื่องยังเปิด และข้อความล่าสุด (ไม่นับตอบรับอัตโนมัติ) มาจากลูกค้า · เปิดอ่านแล้วยังอยู่ในกลุ่มนี้จนกว่าจะตอบ
      if (q.filter === 'waiting') where.push(sql`c.status = 'open' and ${LAST_REAL_DIRECTION} = 'in'`);
      if (q.filter === 'mine') where.push(sql`c.assigned_to = ${a.userId}`);
      if (q.filter === 'open') where.push(sql`c.status = 'open'`);
      if (q.filter === 'done') where.push(sql`c.status = 'done'`);
      if (q.before) where.push(sql`c.last_message_at < ${q.before}`);
      if (q.q) {
        const p = `%${likeEscape(q.q)}%`;
        where.push(sql`(c.display_name ilike ${p} or cu.full_name ilike ${p})`);
      }
      const rows = (
        await tx.execute<{
          id: string; provider: string; display_name: string | null; status: string; unread_count: number; last_message_at: string; last_inbound_at: string | null;
          last_preview: string | null; customer_id: string | null; customer_name: string | null; rental_id: string | null; rental_status: string | null;
          assigned_to: string | null; assigned_name: string | null; dispute_open: boolean; lang_override: string | null; last_direction: string | null; last_kind: string | null;
        }>(sql`
          select c.id, c.provider, c.display_name, c.status, c.unread_count, c.last_message_at, c.last_inbound_at, c.last_preview,
                 c.customer_id, cu.full_name as customer_name, c.rental_id, r.status as rental_status, c.assigned_to, u.display_name as assigned_name,
                 c.dispute_open, c.lang_override,
                 ${LAST_REAL_DIRECTION} as last_direction,
                 (select m.kind from chat_messages m where m.conversation_id = c.id and m.direction <> 'auto' order by m.created_at desc limit 1) as last_kind
            from chat_conversations c
            left join customers cu on cu.id = c.customer_id
            left join rentals r on r.id = c.rental_id
            left join users u on u.id = c.assigned_to
           where ${sql.join(where, sql` and `)}
           order by c.last_message_at desc limit 50`)
      ).rows;
      return {
        rows: rows.map((r) => ({
          id: r.id,
          provider: r.provider,
          displayName: r.display_name,
          status: r.status,
          unread: r.unread_count,
          lastMessageAt: r.last_message_at,
          lastInboundAt: r.last_inbound_at,
          // รูป/สติกเกอร์: ไม่แสดงค่าดิบ (รูป Messenger เก็บ URL ไว้)
          preview: r.last_kind && r.last_kind !== 'text' ? (KIND_PREVIEW[r.last_kind] ?? 'ข้อความชนิดอื่น') : r.last_preview,
          lastDirection: r.last_direction,
          customer: r.customer_id ? { id: r.customer_id, fullName: r.customer_name } : null,
          rental: r.rental_id ? { id: r.rental_id, status: r.rental_status } : null,
          assignedTo: r.assigned_to ? { id: r.assigned_to, displayName: r.assigned_name } : null,
          disputeOpen: r.dispute_open,
          langOverride: r.lang_override,
        })),
        nextBefore: rows.length === 50 ? rows[rows.length - 1]!.last_message_at : null,
      };
    });
  }

  @Get('conversations/:id')
  async detail(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Query('before') before?: string) {
    if (before !== undefined && !z.string().datetime().safeParse(before).success) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return withTenant(this.db, a, async (tx) => {
      const c = await this.chat.loadConversation(tx, id);
      const msgs = await tx
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.conversationId, id), before ? lt(chatMessages.createdAt, new Date(before)) : sql`true`))
        .orderBy(desc(chatMessages.createdAt))
        .limit(100);
      const recentIn = msgs.filter((m) => m.direction === 'in' && m.kind === 'text').slice(0, 5).map((m) => m.body).reverse();
      const [conn] = await tx.select({ status: chatConnections.status, displayName: chatConnections.displayName, lastError: chatConnections.lastError }).from(chatConnections).where(eq(chatConnections.id, c.connectionId));
      const customer = c.customerId
        ? (await tx.execute<{ id: string; full_name: string; kind: string; phone: string | null }>(sql`select id, full_name, kind, phone from customers where id = ${c.customerId}`)).rows[0] ?? null
        : null;
      const rental = c.rentalId
        ? (await tx.execute<{ id: string; status: string; due_at: string }>(sql`select id, status, due_at from rentals where id = ${c.rentalId}`)).rows[0] ?? null
        : null;
      const settings = await this.chat.settingsIn(tx, a.orgId);
      const windowUntil = c.provider === 'messenger' && c.lastInboundAt ? new Date(c.lastInboundAt.getTime() + MESSENGER_WINDOW_HOURS * 3600_000) : null;
      return {
        conversation: {
          id: c.id,
          provider: c.provider,
          displayName: c.displayName,
          status: c.status,
          unread: c.unreadCount,
          langOverride: c.langOverride,
          foreign: isForeignConversation({ override: c.langOverride as LangOverride, recentIncoming: recentIn }),
          disputeOpen: c.disputeOpen,
          disputeClosedAt: c.disputeClosedAt,
          assignedTo: c.assignedTo,
          lastInboundAt: c.lastInboundAt,
          freeReplyUntil: c.provider === 'line' && c.replyTokenExpiresAt && c.replyTokenExpiresAt > new Date() ? c.replyTokenExpiresAt : null,
          messengerWindowUntil: windowUntil,
          canSend: conn?.status === 'active' && (c.provider !== 'messenger' || (!!windowUntil && windowUntil > new Date())),
          customer: customer ? { id: customer.id, fullName: customer.full_name, kind: customer.kind, phone: customer.phone } : null,
          rental: rental ? { id: rental.id, status: rental.status, dueAt: rental.due_at } : null,
        },
        channel: { status: conn?.status ?? 'disabled', displayName: conn?.displayName ?? null, lastError: conn?.lastError ?? null },
        translate: { available: !!this.chat.translator && settings.translateEnabled, autoIncoming: settings.autoTranslateIncoming },
        messages: msgs.reverse().map((m) => messageView(m, c.provider)),
        hasMore: msgs.length === 100,
      };
    });
  }

  /**
   * ปุ่มด่วนในช่องพิมพ์ (ยอดบิล · เวลาคืนรถ · ตำแหน่งร้าน · รถว่าง + ราคา)
   * คืนข้อความที่เติมไว้ให้ พนักงานแก้/กดส่งเอง · ภาษาตามลูกค้า (ต่างชาติ = อังกฤษ ไม่เสียโควตาแปล) · ไม่มีข้อมูล = ไม่มีปุ่มนั้น
   */
  @Get('conversations/:id/quick')
  async quick(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.db, a, async (tx) => {
      const c = await this.chat.loadConversation(tx, id);
      const recent = await tx
        .select({ body: chatMessages.body })
        .from(chatMessages)
        .where(and(eq(chatMessages.conversationId, id), eq(chatMessages.direction, 'in'), eq(chatMessages.kind, 'text')))
        .orderBy(desc(chatMessages.createdAt))
        .limit(5);
      const foreign = isForeignConversation({ override: c.langOverride as LangOverride, recentIncoming: recent.map((r) => r.body ?? '').reverse() });
      const [shop] = (
        await tx.execute<{ name: string; tz: string; shop_address: string | null; map_url: string | null }>(
          sql`select o.name, o.timezone as tz, s.shop_address, s.map_url from orgs o left join org_settings s on s.org_id = o.id where o.id = ${a.orgId}`,
        )
      ).rows;
      const rental = c.rentalId
        ? ((await tx.execute<{ id: string; status: string; due_at: Date; returned_at: Date | null; customer_id: string }>(sql`select id, status, due_at, returned_at, customer_id from rentals where id = ${c.rentalId} and status <> 'cancelled'`)).rows[0] ?? null)
        : null;
      const vehicles = rental
        ? (
            await tx.execute<{ v: string }>(sql`
              select concat_ws(' ', coalesce(t.public_name, t.name), a.code) as v
                from rental_items ri join asset_types t on t.id = ri.asset_type_id left join assets a on a.id = ri.asset_id
               where ri.rental_id = ${rental.id} order by ri.created_at`)
          ).rows.map((r) => r.v)
        : [];
      // บิล: ของสัญญาที่ผูก (ล่าสุดที่ไม่ยกเลิก) · ไม่ผูกสัญญาแต่ผูกลูกค้า = บิลที่ยังเปิดของลูกค้า
      const billId = rental
        ? (await tx.execute<{ id: string }>(sql`select b.id from bills b where b.status <> 'void' and exists (select 1 from bill_lines bl where bl.bill_id = b.id and bl.rental_id = ${rental.id}) order by b.created_at desc limit 1`)).rows[0]?.id
        : c.customerId
          ? (await tx.execute<{ id: string }>(sql`select id from bills where customer_id = ${c.customerId} and status = 'open' limit 1`)).rows[0]?.id
          : undefined;
      const bill = billId
        ? await (async () => {
            const t = await billTotals(tx, billId);
            const lines = (await tx.execute<{ label: string; amount: string; kind: string }>(sql`select description as label, amount, kind from bill_lines where bill_id = ${billId} order by created_at, id`)).rows;
            return { total: t.total, paid: t.paid, refunded: t.refunded, lines: lines.map((l) => ({ label: l.label, amount: Number(l.amount), kind: l.kind })) };
          })()
        : null;
      const prices = rental
        ? []
        : (
            await tx.execute<{ name: string; price: string; available: string }>(sql`
              select coalesce(t.public_name, t.name) as name, t.price_per_day as price,
                     (select count(*) from assets a where a.asset_type_id = t.id and a.status = 'available'
                         and not exists (select 1 from rental_items ri where ri.asset_id = a.id and ri.released_at is null)) as available
                from asset_types t where t.archived_at is null and t.tracking = 'unit' order by t.sort_order, t.name`)
          ).rows.map((r) => ({ name: r.name, pricePerDay: Number(r.price), available: Number(r.available) }));
      const lang = foreign ? 'en' : 'th';
      return {
        lang,
        items: chatQuickReplies({
          lang,
          shopName: shop?.name ?? '',
          timezone: shop?.tz ?? 'Asia/Bangkok',
          shopAddress: shop?.shop_address ?? null,
          mapUrl: shop?.map_url ?? null,
          rental: rental ? { status: rental.status, vehicles, dueAt: new Date(rental.due_at), returnedAt: rental.returned_at ? new Date(rental.returned_at) : null } : null,
          bill,
          prices,
        }),
      };
    });
  }

  @Post('conversations/:id/read')
  @HttpCode(204)
  async read(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await withTenant(this.db, a, (tx) => tx.update(chatConversations).set({ unreadCount: 0 }).where(eq(chatConversations.id, id)).returning({ id: chatConversations.id }));
    if (!rows.length) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
  }

  @Patch('conversations/:id')
  async update(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(patchBody, body);
    return withTenant(this.db, a, async (tx) => {
      const before = await this.chat.loadConversation(tx, id);
      try {
        const [c] = await tx.update(chatConversations).set(input).where(eq(chatConversations.id, id)).returning();
        if (input.disputeOpen !== undefined && input.disputeOpen !== before.disputeOpen) {
          await audit(tx, a, { action: input.disputeOpen ? 'chat.dispute_opened' : 'chat.dispute_closed', entityType: 'chat_conversation', entityId: id, before: { disputeOpen: before.disputeOpen }, after: { disputeOpen: input.disputeOpen } });
        }
        // ผูก/ตัดสัญญา = เปลี่ยนว่าแชตนี้ถูกเก็บถึงเมื่อไหร่ (ตัดสัญญาที่ยังเปิด = เริ่มนับ 90 วันทันที) → ต้องมีประวัติ
        if (input.rentalId !== undefined && input.rentalId !== before.rentalId) {
          await audit(tx, a, {
            action: input.rentalId ? 'chat.rental_linked' : 'chat.rental_unlinked',
            entityType: 'chat_conversation',
            entityId: id,
            before: { rentalId: before.rentalId },
            after: { rentalId: input.rentalId },
            ...(input.rentalId ? {} : { risk: 'risky' as const }),
          });
        }
        return { id: c!.id, status: c!.status, langOverride: c!.langOverride, customerId: c!.customerId, rentalId: c!.rentalId, assignedTo: c!.assignedTo, disputeOpen: c!.disputeOpen };
      } catch (e) {
        const pe = pgError(e);
        if (pe.code === '42501' && pe.message?.includes('chat_link_other_org')) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        if (pe.code === '23503') throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        throw e;
      }
    });
  }

  @Delete('conversations/:id')
  @Roles('owner')
  @HttpCode(204)
  async remove(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    await withTenant(this.db, a, async (tx) => {
      const c = await this.chat.loadConversation(tx, id);
      await tx.delete(chatConversations).where(eq(chatConversations.id, id));
      await audit(tx, a, { action: 'chat.conversation_deleted', entityType: 'chat_conversation', entityId: id, before: { provider: c.provider }, risk: 'risky' });
    });
  }

  @Post('conversations/:id/messages')
  async send(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(sendBody, body);
    await this.limiter.hit('chat-send', a.userId, 60, 60);
    return this.chat.send(a, id, input);
  }

  /** ร้านส่งรูปถึงลูกค้า (multipart: file + clientId) · JPEG/PNG ≤ 1 MB ตรวจจากเนื้อไฟล์ */
  @Post('conversations/:id/images')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: OUT_IMAGE_MAX_BYTES, files: 1, fields: 2, parts: 3 } }))
  async sendImage(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: UploadedFileLike | undefined, @Body() body: unknown) {
    const input = parse(imageBody, body);
    await this.limiter.hit('chat-send', a.userId, 60, 60);
    if (!file || !file.size) throw new AppError(HttpStatus.BAD_REQUEST, 'file_required');
    const type = sniffImage(file.buffer);
    // LINE รับเฉพาะ JPEG/PNG (WebP ไม่ได้)
    if (!type || type.contentType === 'image/webp') throw new AppError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'image_only');
    return this.chat.sendImage(a, id, { clientId: input.clientId, buffer: file.buffer, contentType: type.contentType });
  }

  /** ร่างอังกฤษจากที่พนักงานพิมพ์ไทย (ลูกค้าต่างชาติ) */
  @Post('translate/draft')
  @HttpCode(200)
  async draft(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(draftBody, body);
    await this.limiter.hit('chat-translate', a.userId, 40, 60);
    return this.chat.draft(a, input.conversationId, input.text);
  }

  /** ปุ่ม "แปล" ใต้ข้อความลูกค้า */
  @Post('messages/:id/translate')
  @HttpCode(200)
  async translateMessage(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.limiter.hit('chat-translate', a.userId, 40, 60);
    return this.chat.translateIncoming(a, id);
  }

  /** รูปที่ลูกค้าส่ง · ดึงจากผู้ให้บริการแล้วส่งต่อ (ไม่เก็บลงเครื่อง/ไม่เปิด URL ภายนอกให้เบราว์เซอร์) */
  @Get('messages/:id/content')
  async content(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.limiter.hit('chat-content', a.userId, 120, 60);
    const row = await withTenant(this.db, a, async (tx) => {
      const r = await tx.execute<{ kind: string; body: string; external_id: string | null; provider: string; token_enc: string; status: string; storage_key: string | null; content_type: string | null; deleted: boolean | null }>(sql`
        select m.kind, m.body, m.external_id, c.provider, k.token_enc, k.status, md.storage_key, md.content_type, md.deleted_at is not null as deleted
          from chat_messages m join chat_conversations c on c.id = m.conversation_id join chat_connections k on k.id = c.connection_id
          left join media md on md.id = m.media_id and m.direction = 'out'
         where m.id = ${id} and (m.direction = 'in' or m.media_id is not null)`);
      return r.rows[0];
    });
    // รูปที่ร้านส่ง: อ่านจากที่เก็บไฟล์ของเรา (ดูได้แม้เลิกเชื่อมช่องทางแล้ว)
    if (row?.storage_key) {
      if (row.deleted || !row.content_type) throw new AppError(HttpStatus.NOT_FOUND, 'content_unavailable');
      const f = await this.storage.get(row.storage_key).catch(() => null);
      if (!f) throw new AppError(HttpStatus.NOT_FOUND, 'content_unavailable');
      res.status(200).set({ 'content-type': row.content_type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
      f.body.on('error', () => res.destroy());
      f.body.pipe(res);
      return;
    }
    if (!row || row.kind !== 'image' || row.status !== 'active') throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    let upstream: globalThis.Response;
    try {
      if (row.provider === 'line') {
        if (!row.external_id) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        upstream = await this.chat.line.content(this.chat.open(row.token_enc), row.external_id);
      } else {
        const url = allowedMetaImageUrl(row.body);
        if (!url) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
        upstream = await this.chat.messenger.image(url);
      }
    } catch (e) {
      if (e instanceof ProviderError) throw new AppError(HttpStatus.NOT_FOUND, 'content_unavailable');
      throw e;
    }
    const type = upstream.headers.get('content-type') ?? '';
    const len = Number(upstream.headers.get('content-length') ?? 0);
    if (!/^image\/(jpeg|png|gif|webp)$/i.test(type.split(';')[0]!.trim()) || len > MAX_IMAGE_BYTES || !upstream.body) {
      throw new AppError(HttpStatus.NOT_FOUND, 'content_unavailable');
    }
    res.status(200).set({ 'content-type': type.split(';')[0]!.trim(), 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
    let sent = 0;
    const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
    stream.on('data', (chunk: Buffer) => {
      sent += chunk.length;
      if (sent > MAX_IMAGE_BYTES) stream.destroy(new Error('too_large'));
    });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  // ---------------------------------------------------------------- ค่าตั้ง

  @Get('settings')
  async settings(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => ({ ...(await this.chat.settingsIn(tx, a.orgId)), translatorConfigured: !!this.chat.translator }));
  }

  @Put('settings')
  @Roles('owner')
  async saveSettings(@Auth() a: AuthCtx, @Body() body: unknown) {
    const input = parse(settingsBody, body);
    return withTenant(this.db, a, async (tx) => {
      const before = await this.chat.settingsIn(tx, a.orgId);
      await tx
        .insert(chatSettings)
        .values({ orgId: a.orgId, ...input, updatedBy: a.userId })
        .onConflictDoUpdate({ target: chatSettings.orgId, set: { ...input, updatedBy: a.userId, updatedAt: new Date() } });
      await audit(tx, a, { action: 'chat.settings_updated', entityType: 'chat_settings', entityId: a.orgId, before, after: input });
      return { ...input, translatorConfigured: !!this.chat.translator };
    });
  }

  // ---------------------------------------------------------------- เชื่อมช่องทาง (เจ้าของ)

  @Get('connections')
  @Roles('owner')
  async connections(@Auth() a: AuthCtx) {
    const rows = await withTenant(this.db, a, (tx) => tx.select().from(chatConnections));
    return { rows: rows.map((r) => this.chat.connectionView(r)) };
  }

  @Put('connections/:provider')
  @Roles('owner')
  async connect(@Auth() a: AuthCtx, @Param('provider') p: string, @Body() body: unknown) {
    const provider = parse(providerParam, p) as ChatProvider;
    const input = parse(connectBody, body);
    await this.totp.requireRecent(a);
    await this.limiter.hit('chat-connect', a.orgId, 10, 600);
    return this.chat.connect(a, provider, input);
  }

  @Post('connections/:provider/test')
  @Roles('owner')
  @HttpCode(200)
  async test(@Auth() a: AuthCtx, @Param('provider') p: string) {
    const provider = parse(providerParam, p) as ChatProvider;
    await this.limiter.hit('chat-connect-test', a.orgId, 20, 600);
    return this.chat.testConnection(a, provider);
  }

  @Delete('connections/:provider')
  @Roles('owner')
  @HttpCode(204)
  async disconnect(@Auth() a: AuthCtx, @Param('provider') p: string) {
    const provider = parse(providerParam, p) as ChatProvider;
    await this.totp.requireRecent(a);
    await this.chat.disconnect(a, provider);
  }
}
