import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { normalizePhone } from '@rental/core';
import { billLines, bills, bookingItems, bookings, customers, messageTemplates, orgs, rentalItems, rentals, assets, assetTypes, assetVariants, withTenant, type Db } from '@rental/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../common/audit.js';
import { AppError, parse } from '../common/http.js';
import type { Tx } from '@rental/db';
import { DB, VALKEY } from '../infra.js';
import type { Redis } from 'ioredis';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { ChatService } from '../chat/chat.service.js';
import { Mailer } from '../mail/mailer.js';
import { RateLimiter } from '../common/rate-limit.js';
import { SessionGuard } from '../auth/session.guard.js';

export const TEMPLATE_KEYS = ['booking_confirmed', 'booking_rejected', 'return_reminder', 'receipt', 'thank_you'] as const;
type Key = (typeof TEMPLATE_KEYS)[number];

/** ข้อความเริ่มต้น (ภาษาอังกฤษ เพราะลูกค้าส่วนใหญ่เป็นชาวต่างชาติ) · ร้านแก้ได้ */
export const DEFAULT_TEMPLATES: Record<Key, string> = {
  booking_confirmed:
    'Hi {name}, your booking {code} at {shop} is confirmed.\nPickup: {pickup}\nVehicle: {vehicle}\nPlease bring your passport and driving licence. No online payment needed, pay at the shop. See you soon!',
  booking_rejected: "Hi {name}, sorry, we can't confirm booking {code} at {shop} for {pickup}. Reply here and we'll suggest another time.",
  return_reminder: 'Hi {name}, a friendly reminder from {shop}: please return {vehicle} by {return_time}. Need more days? Just reply here.',
  receipt: 'Hi {name}, thank you for renting with {shop}. Total paid: {total}. Receipt: {code}.',
  thank_you: 'Thank you for riding with {shop}, {name}! If you enjoyed it, a short review would help us a lot.',
};
/** ภาษาไทย (ลูกค้าไทย · ADR 0004 ขั้น 3) · ไม่ใส่คำลงท้าย ครับ/ค่ะ ให้ร้านเติมเอง */
export const DEFAULT_TEMPLATES_TH: Record<Key, string> = {
  booking_confirmed: 'สวัสดีคุณ {name} ยืนยันการจอง {code} ที่ {shop} แล้ว\nรับรถ: {pickup}\nรถ: {vehicle}\nนำบัตรประชาชนหรือพาสปอร์ตและใบขับขี่มาด้วย ชำระเงินที่ร้าน แล้วพบกัน',
  booking_rejected: 'สวัสดีคุณ {name} ขออภัย {shop} ยืนยันการจอง {code} วันที่ {pickup} ไม่ได้ ตอบในแชตนี้ได้เลย ร้านจะเสนอเวลาอื่นให้',
  return_reminder: 'สวัสดีคุณ {name} แจ้งเตือนจาก {shop}\nกรุณาคืน {vehicle} ภายใน {return_time}\nอยากเช่าต่อ ตอบในแชตนี้ได้เลย',
  receipt: 'สวัสดีคุณ {name} ขอบคุณที่ใช้บริการ {shop}\nยอดชำระ {total} · ใบเสร็จ {code}',
  thank_you: 'ขอบคุณที่เช่ากับ {shop} คุณ {name} ถ้าประทับใจ ช่วยรีวิวสั้น ๆ ให้ร้านด้วย',
};
export const TEMPLATE_VARIABLES = ['{name}', '{code}', '{vehicle}', '{pickup}', '{return_time}', '{total}', '{shop}'];
type Lang = 'th' | 'en';
const langField = z.enum(['th', 'en']);

/** lang ไม่ส่ง = อังกฤษ (หน้าเว็บเดิม) */
const putBody = z.object({ body: z.string().trim().min(5).max(1000), lang: langField.optional() });
const targetShape = { bookingId: z.string().uuid().optional(), rentalId: z.string().uuid().optional(), billId: z.string().uuid().optional() };
const oneTarget = (v: { bookingId?: string | undefined; rentalId?: string | undefined; billId?: string | undefined }) => [v.bookingId, v.rentalId, v.billId].filter(Boolean).length === 1;
const renderBody = z.object({ ...targetShape, lang: langField.optional() }).refine(oneTarget, 'exactly_one_target');
/** ส่งจากระบบ: LINE (แชตที่ผูกกับลูกค้า · นับโควตา) หรืออีเมล (ใบเสร็จเท่านั้น) · clientId กันกดซ้ำ */
const sendBody = z.object({ ...targetShape, lang: langField, channel: z.enum(['line', 'email']), clientId: z.string().uuid() }).refine(oneTarget, 'exactly_one_target');

function keyOf(raw: string): Key {
  if (!(TEMPLATE_KEYS as readonly string[]).includes(raw)) throw new AppError(HttpStatus.NOT_FOUND, 'template_not_found');
  return raw as Key;
}

function fill(body: string, vars: Record<string, string>) {
  return body.replace(/\{(name|code|vehicle|pickup|return_time|total|shop)\}/g, (_, k: string) => vars[k] ?? '');
}

const bahtText = (minor: number, lang: Lang = 'en') =>
  lang === 'th' ? `${(minor / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 })} บาท` : `THB ${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/**
 * ข้อความถึงลูกค้า (mock 3.W3 → ADR 0004 ขั้น 3 mock "ContactLine")
 * - 1 ข้อความมี 2 ภาษา (อังกฤษ body · ไทย body_th) · ลูกค้าไทยได้ไทย ต่างชาติได้อังกฤษ เปลี่ยนได้ตอนส่ง
 * - WhatsApp: ระบบเติมข้อความแล้วเปิดแอปบนเครื่อง (ฟรี) · LINE: ส่งจากระบบผ่านแชตที่ผูกกับลูกค้า (นับโควตา) · อีเมล: ใบเสร็จ
 */
@Controller('v1/message-templates')
@UseGuards(SessionGuard)
export class TemplatesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  @Get()
  async list(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const saved = await tx.select().from(messageTemplates);
      return TEMPLATE_KEYS.map((key) => {
        const s = saved.find((x) => x.key === key);
        return {
          key,
          body: s?.body ?? DEFAULT_TEMPLATES[key],
          isDefault: !s || s.body === DEFAULT_TEMPLATES[key],
          defaultBody: DEFAULT_TEMPLATES[key],
          bodyTh: s?.bodyTh ?? DEFAULT_TEMPLATES_TH[key],
          isDefaultTh: !s?.bodyTh || s.bodyTh === DEFAULT_TEMPLATES_TH[key],
          defaultBodyTh: DEFAULT_TEMPLATES_TH[key],
          updatedAt: s?.updatedAt ?? null,
          variables: TEMPLATE_VARIABLES,
        };
      });
    });
  }

  @Put(':key')
  @Roles('owner', 'manager')
  async put(@Auth() a: AuthCtx, @Param('key') raw: string, @Body() body: unknown) {
    const key = keyOf(raw);
    const input = parse(putBody, body);
    return withTenant(this.db, a, async (tx) => {
      const [before] = await tx.select().from(messageTemplates).where(eq(messageTemplates.key, key));
      const th = input.lang === 'th';
      const set = th ? { bodyTh: input.body } : { body: input.body };
      await tx
        .insert(messageTemplates)
        // ยังไม่มีแถว + แก้ภาษาไทย = อังกฤษใช้ข้อความเริ่มต้น
        .values({ orgId: a.orgId, key, body: th ? DEFAULT_TEMPLATES[key] : input.body, bodyTh: th ? input.body : null, updatedBy: a.userId })
        .onConflictDoUpdate({ target: [messageTemplates.orgId, messageTemplates.key], set: { ...set, updatedBy: a.userId, updatedAt: new Date() } });
      const field = th ? 'bodyTh' : 'body';
      await audit(tx, a, {
        action: 'message_template.updated',
        entityType: 'message_template',
        entityId: key,
        before: { [field]: (th ? before?.bodyTh : before?.body) ?? (th ? DEFAULT_TEMPLATES_TH : DEFAULT_TEMPLATES)[key] },
        after: { [field]: input.body },
      });
      return { key, lang: th ? 'th' : 'en', body: input.body, isDefault: false };
    });
  }

  /** เหมือน PUT (หน้าเว็บใช้ PATCH ผ่านตัวเรียก API กลาง) */
  @Patch(':key')
  @Roles('owner', 'manager')
  async patch(@Auth() a: AuthCtx, @Param('key') raw: string, @Body() body: unknown) {
    return this.put(a, raw, body);
  }

  /** เติมตัวแปรจากคำขอจอง / สัญญา / บิล แล้วคืนข้อความ + ช่องทางที่ส่งได้ + ลิงก์ wa.me */
  @Post(':key/render')
  @HttpCode(200)
  async render(@Auth() a: AuthCtx, @Param('key') raw: string, @Body() body: unknown) {
    const key = keyOf(raw);
    const { lang, ...target } = parse(renderBody, body);
    return withTenant(this.db, a, async (tx) => {
      const r = await this.build(tx, a.orgId, key, target, lang);
      // เบอร์เก่าแบบ 0812345678 → 66812345678 (wa.me ต้องมีรหัสประเทศ)
      const digits = normalizePhone(r.phone) ?? '';
      return {
        key,
        lang: r.lang,
        text: r.text,
        phone: digits || null,
        waUrl: `https://wa.me/${digits}?text=${encodeURIComponent(r.text)}`,
        channels: { line: r.line, email: key === 'receipt' ? r.email : null, whatsapp: digits.length >= 8 },
      };
    });
  }

  /** ส่งจากระบบ · LINE ผ่าน ChatService (โควตา/กันส่งซ้ำ/ประวัติแชต) · อีเมลผ่าน Mailer · ลงประวัติร้าน */
  @Post(':key/send')
  @HttpCode(200)
  async send(@Auth() a: AuthCtx, @Param('key') raw: string, @Body() body: unknown) {
    const key = keyOf(raw);
    const { lang, channel, clientId, ...target } = parse(sendBody, body);
    if (channel === 'email' && key !== 'receipt') throw new AppError(HttpStatus.BAD_REQUEST, 'channel_unavailable');
    const r = await withTenant(this.db, a, (tx) => this.build(tx, a.orgId, key, target, lang));
    if (channel === 'line') {
      if (!r.line) throw new AppError(HttpStatus.CONFLICT, 'line_not_linked');
      // เพดานเดียวกับส่งในหน้าแชต
      await this.limiter.hit('chat-send', a.userId, 60, 60);
      const m = await this.chat.send(a, r.line.conversationId, { clientId, text: r.text, lang });
      // ส่งไม่สำเร็จ (โควตาเต็ม · token ใช้ไม่ได้ · LINE ไม่ตอบ) = บอกตามจริง ไม่ลงประวัติว่าส่งแล้ว
      if (m.status === 'failed') {
        const code = m.errorCode ?? 'provider_error';
        throw new AppError(code === 'line_quota_full' ? HttpStatus.CONFLICT : HttpStatus.BAD_GATEWAY, code === 'provider_timeout' || code === 'provider_error' ? 'provider_unreachable' : code);
      }
    } else {
      if (!r.email) throw new AppError(HttpStatus.CONFLICT, 'email_missing');
      // อีเมลส่งออกนอกระบบ · จำกัดต่อร้าน กันใช้เป็นช่องส่งสแปม · clientId ที่ส่งสำเร็จแล้ว = ไม่ส่งซ้ำ
      const key = `receipt-mail:${a.orgId}:${clientId}`;
      const prev = await this.valkey.get(key);
      if (prev === 'done') return { channel, sent: true, repeated: true };
      if (prev === 'sending' || (await this.valkey.set(key, 'sending', 'EX', 120, 'NX')) !== 'OK') throw new AppError(HttpStatus.CONFLICT, 'try_again');
      try {
        await this.limiter.hit('receipt-mail-org', a.orgId, 200, 86_400);
        const ok = await this.mailer.send({ to: r.email, subject: r.subject, text: [r.text, ...r.detail].join('\n') });
        if (!ok) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'mail_unavailable');
      } catch (e) {
        // ส่งไม่ได้ = กดส่งใหม่ด้วย clientId เดิมได้
        await this.valkey.del(key);
        throw e;
      }
      await this.valkey.set(key, 'done', 'EX', 86_400);
    }
    await withTenant(this.db, a, (tx) =>
      audit(tx, a, {
        action: 'message.sent',
        entityType: r.entityType,
        entityId: r.entityId,
        after: { key, channel, lang, ...(channel === 'email' ? { to: r.email } : { conversationId: r.line!.conversationId }) },
      }),
    );
    return { channel, sent: true };
  }

  private async build(tx: Tx, orgId: string, key: Key, target: { bookingId?: string | undefined; rentalId?: string | undefined; billId?: string | undefined }, langIn: Lang | undefined) {
    const [org] = await tx.select({ name: orgs.name, tz: orgs.timezone }).from(orgs).where(eq(orgs.id, orgId));
    const tz = org?.tz ?? 'Asia/Bangkok';
    const vars: Record<string, string> = { shop: org?.name ?? '' };
    let phone = '';
    let customerId: string | null = null;
    let kind: string | null = null;
    let email: string | null = null;
    let entityType = 'booking';
    let entityId = '';
    let subjectCode = '';
    let detail: string[] = [];
    // ภาษาตัดสินหลังรู้ลูกค้า → เก็บค่าดิบไว้ แล้วจัดรูปทีหลัง
    let raw: { pickup?: Date; due?: Date; total?: number } = {};

    if (target.bookingId) {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, target.bookingId));
      if (!b) throw new AppError(HttpStatus.NOT_FOUND, 'booking_not_found');
      const items = await tx
        .select({ typeName: assetTypes.name, code: assets.code, size: assetVariants.label, qty: bookingItems.quantity, price: bookingItems.pricePerDay })
        .from(bookingItems)
        .innerJoin(assetTypes, eq(assetTypes.id, bookingItems.assetTypeId))
        .leftJoin(assets, eq(assets.id, bookingItems.assetId))
        .leftJoin(assetVariants, eq(assetVariants.id, bookingItems.variantId))
        .where(eq(bookingItems.bookingId, b.id));
      Object.assign(vars, {
        name: b.fullName,
        code: b.code,
        vehicle: items.map((i) => (i.size ? `${i.typeName} ${i.size} x${i.qty}` : `${i.typeName}${i.code ? ` (${i.code})` : ''}`)).join(', '),
      });
      raw = { pickup: b.pickupAt, due: new Date(b.pickupAt.getTime() + b.days * 86_400_000), total: items.reduce((s, i) => s + i.price * i.qty * b.days, 0) };
      phone = b.whatsapp;
      entityId = b.id;
    } else if (target.rentalId) {
      const [r] = await tx
        .select({ rental: rentals, name: customers.fullName, phone: customers.phone, email: customers.email, kind: customers.kind })
        .from(rentals)
        .innerJoin(customers, eq(customers.id, rentals.customerId))
        .where(eq(rentals.id, target.rentalId));
      if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const items = await tx
        .select({ typeName: assetTypes.name, code: assets.code, size: assetVariants.label, qty: rentalItems.quantity })
        .from(rentalItems)
        .innerJoin(assetTypes, eq(assetTypes.id, rentalItems.assetTypeId))
        .leftJoin(assets, eq(assets.id, rentalItems.assetId))
        .leftJoin(assetVariants, eq(assetVariants.id, rentalItems.variantId))
        .where(eq(rentalItems.rentalId, r.rental.id));
      const [sum] = await tx.select({ t: sql<number>`coalesce(sum(${billLines.amount}), 0)`.mapWith(Number) }).from(billLines).where(eq(billLines.rentalId, r.rental.id));
      Object.assign(vars, { name: r.name, code: '', vehicle: items.map((i) => (i.code ? `${i.typeName} ${i.code}` : `${i.typeName} ${i.size} x${i.qty}`)).join(', ') });
      raw = { pickup: r.rental.startAt, due: r.rental.dueAt, total: sum?.t ?? 0 };
      phone = r.phone ?? '';
      customerId = r.rental.customerId;
      kind = r.kind;
      email = r.email;
      entityType = 'rental';
      entityId = r.rental.id;
    } else if (target.billId) {
      const [b] = await tx
        .select({ bill: bills, name: customers.fullName, phone: customers.phone, email: customers.email, kind: customers.kind })
        .from(bills)
        .innerJoin(customers, eq(customers.id, bills.customerId))
        .where(eq(bills.id, target.billId));
      if (!b) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const lines = await tx.select({ d: billLines.description, amount: billLines.amount }).from(billLines).where(eq(billLines.billId, b.bill.id));
      const [active] = await tx
        .select({ due: rentals.dueAt })
        .from(rentals)
        .where(and(eq(rentals.customerId, b.bill.customerId), eq(rentals.status, 'active'), isNull(rentals.returnedAt)))
        .limit(1);
      Object.assign(vars, { name: b.name, code: b.bill.receiptNo ?? '', vehicle: '', pickup: '', return_time: '' });
      raw = { ...(active ? { due: active.due } : {}), total: lines.reduce((s, l) => s + l.amount, 0) };
      phone = b.phone ?? '';
      customerId = b.bill.customerId;
      kind = b.kind;
      email = b.email;
      entityType = 'bill';
      entityId = b.bill.id;
      subjectCode = b.bill.receiptNo ?? '';
      detail = ['', ...lines.map((l) => `${l.d}: ${(l.amount / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`)];
    }

    const lang: Lang = langIn ?? (kind === 'thai' ? 'th' : 'en');
    const when = (d: Date) =>
      lang === 'th'
        ? d.toLocaleString('th-TH', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' น.'
        : d.toLocaleString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (raw.pickup) vars.pickup = when(raw.pickup);
    if (raw.due) vars.return_time = when(raw.due);
    if (raw.total !== undefined) vars.total = bahtText(raw.total, lang);

    const [saved] = await tx.select().from(messageTemplates).where(eq(messageTemplates.key, key));
    const tpl = lang === 'th' ? (saved?.bodyTh ?? DEFAULT_TEMPLATES_TH[key]) : (saved?.body ?? DEFAULT_TEMPLATES[key]);
    const line = customerId
      ? ((
          await tx.execute<{ conversation_id: string; display_name: string | null }>(
            sql`select id as conversation_id, display_name from chat_conversations where customer_id = ${customerId} and provider = 'line' order by last_message_at desc limit 1`,
          )
        ).rows.map((x) => ({ conversationId: x.conversation_id, displayName: x.display_name }))[0] ?? null)
      : null;
    const subject = lang === 'th' ? `ใบเสร็จ ${subjectCode} · ${vars.shop}` : `Receipt ${subjectCode} · ${vars.shop}`;
    return { lang, text: fill(tpl, vars), phone, email: email?.trim() || null, line, entityType, entityId, subject, detail };
  }
}
