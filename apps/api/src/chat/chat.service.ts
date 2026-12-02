import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  CHAT_AUTO_REPLY_DEFAULT,
  CHAT_RETENTION_DAYS,
  MESSENGER_WINDOW_HOURS,
  TRANSLATE_MAX_CHARS,
  chargeableChars,
  composePlan,
  incomingNeedsTranslation,
  isForeignConversation,
  normalizeForTranslation,
  shouldAutoReply,
  translationBudget,
  type LangOverride,
} from '@rental/core';
import { chatConnections, chatConversations, chatMessages, chatSettings, chatUsage, media, withTenant, type ChatProvider, type Db, type Tx } from '@rental/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { AuthCtx } from '../auth/context.js';
import { openSecret, sealSecret } from '../auth/totp.js';
import { audit } from '../common/audit.js';
import { dbCall } from '../common/db-errors.js';
import { AppError } from '../common/http.js';
import { STORAGE, type Storage } from '../common/storage.js';
import { CONFIG, channelKey, type Config } from '../config.js';
import { DB, VALKEY } from '../infra.js';
import {
  LineClient,
  MessengerClient,
  OUT_TEXT_MAX,
  ProviderError,
  TranslatorClient,
  allowedMetaImageUrl,
  parseLineWebhook,
  parseMetaWebhook,
  verifyLineSignature,
  verifyMetaSignature,
  type InboundMessage,
  type OutMessage,
} from './providers.js';

type Tenant = Pick<AuthCtx, 'userId' | 'orgId' | 'deviceId' | 'ip' | 'role'>;

export interface ChatSettingsView {
  translateEnabled: boolean;
  autoTranslateIncoming: boolean;
  translateMonthlyCap: number;
  lineMonthlyQuota: number;
  lineQuotaWarn: boolean;
  autoReplyEnabled: boolean;
  autoReplyText: string;
}

const DEFAULT_SETTINGS: ChatSettingsView = {
  translateEnabled: true,
  // เจ้าของสั่งเปิดแปล (27 พ.ย. 2569): ลูกค้าต่างชาติ = แปลเป็นไทยให้เลยเมื่อเปิดแชต
  autoTranslateIncoming: true,
  translateMonthlyCap: 100_000,
  lineMonthlyQuota: 300,
  lineQuotaWarn: true,
  autoReplyEnabled: true,
  autoReplyText: CHAT_AUTO_REPLY_DEFAULT,
};

const TRANSLATION_CACHE_SECONDS = 24 * 3600;
/** รหัสเชื่อม LINE ของลูกค้า (ADR 0004 ขั้น 3) · "เชื่อม 482913" / "link 482913" */
const LINK_RE = /^\s*(เชื่อม|link)\s*(\d{6})\s*$/i;
const LINK_TTL_SECONDS = 15 * 60;
const linkKey = (orgId: string, code: string) => `line-link:${orgId}:${code}`;
const LINK_FAIL_PER_CHAT = 5;
const LINK_FAIL_PER_ORG = 50;
const last4 = (s: string) => s.slice(-4);

/**
 * ADR 0003 · แชตรวม LINE OA + Messenger + แปลภาษา
 * - webhook: ตรวจลายเซ็นกับ body ดิบด้วย secret ของร้าน → บันทึกลง Postgres ทันที (ทนทานกว่าคิว) → ตอบ 200
 *   งานที่เรียกออกภายนอก (ชื่อลูกค้า, ตอบรับอัตโนมัติ) ทำหลังตอบแล้ว ล้มได้ไม่กระทบข้อความ
 * - ส่ง: บันทึก "กำลังส่ง" (กันกดซ้ำด้วย clientId) → commit → เรียกผู้ให้บริการนอกธุรกรรม → บันทึกผล
 *   LINE ใช้ reply token ก่อน (ฟรี) ไม่มี/หมดอายุ = push (นับโควตา กินก่อนส่ง ล้ม = คืน)
 * - log ห้ามมีเนื้อหาข้อความหรือ token
 */
@Injectable()
export class ChatService {
  private readonly log = new Logger('Chat');
  private readonly key: Buffer;
  readonly line: LineClient;
  readonly messenger: MessengerClient;
  readonly translator: TranslatorClient | null;
  /** งานหลังตอบ webhook (เทสต์รอด้วย flush) */
  private readonly pending = new Set<Promise<unknown>>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {
    this.key = channelKey(config);
    this.line = new LineClient(config.LINE_API_BASE, config.LINE_DATA_BASE);
    this.messenger = new MessengerClient(config.META_GRAPH_BASE);
    this.translator = config.TRANSLATOR_KEY ? new TranslatorClient(config.TRANSLATOR_ENDPOINT, config.TRANSLATOR_KEY, config.TRANSLATOR_REGION) : null;
  }

  seal(plain: string): string {
    return sealSecret(this.key, plain);
  }
  open(sealed: string): string {
    return openSecret(this.key, sealed);
  }

  webhookUrl(provider: ChatProvider, webhookKey: string): string {
    const origin = (this.config.PUBLIC_ORIGIN ?? this.config.WEB_ORIGIN).replace(/\/+$/, '');
    return `${origin}/api/v1/webhooks/${provider === 'line' ? 'line' : 'meta'}/${webhookKey}`;
  }

  async flush(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private background(p: Promise<unknown>) {
    const q = p.catch((e) => this.log.warn(`chat background task failed: ${e instanceof ProviderError ? e.code : (e as Error).name}`)).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  // ---------------------------------------------------------------- webhook

  private async lookup(webhookKey: string, provider: ChatProvider) {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(webhookKey)) return null;
    const r = await this.db.execute<{ connection_id: string; org_id: string; provider: string; external_id: string | null; secret_enc: string; token_enc: string; verify_token_enc: string | null }>(
      sql`select * from auth.chat_webhook_lookup(${webhookKey})`,
    );
    const c = r.rows[0];
    return c && c.provider === provider ? c : null;
  }

  /** POST /webhooks/line/:key · คืน false = ลายเซ็นไม่ผ่าน (401) · null = ไม่มีการเชื่อมต่อนี้ (404) */
  async lineWebhook(webhookKey: string, raw: Buffer | undefined, signature: unknown, body: unknown): Promise<boolean | null> {
    const c = await this.lookup(webhookKey, 'line');
    if (!c) return null;
    if (!raw || !verifyLineSignature(this.open(c.secret_enc), raw, signature)) return false;
    const parsed = parseLineWebhook(body, c.external_id);
    if (!parsed.ok) {
      await this.db.execute(sql`select auth.chat_connection_error(${c.connection_id}, 'destination_mismatch')`);
      return true;
    }
    for (const m of parsed.messages) {
      const res = await this.ingest(c.connection_id, m, m.replyToken ? this.seal(m.replyToken) : null);
      if (!res?.inserted) continue;
      this.background(this.afterLineInbound(c.connection_id, c.token_enc, res.conversation_id, m, res.new_conversation, res.prev_inbound_at, res.org_id));
    }
    return true;
  }

  /** GET /webhooks/meta/:key · ปุ่ม "ยืนยัน" ใน Meta · คืน challenge หรือ null */
  async metaVerify(webhookKey: string, mode: unknown, token: unknown, challenge: unknown): Promise<string | null> {
    const c = await this.lookup(webhookKey, 'messenger');
    if (!c?.verify_token_enc || mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string') return null;
    // challenge สะท้อนกลับเป็นข้อความล้วน · รับเฉพาะตัวอักษรปลอดภัย (กัน reflected XSS)
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(challenge)) return null;
    const expected = Buffer.from(this.open(c.verify_token_enc));
    const got = Buffer.from(token);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
    return challenge;
  }

  async metaWebhook(webhookKey: string, raw: Buffer | undefined, signature: unknown, body: unknown): Promise<boolean | null> {
    const c = await this.lookup(webhookKey, 'messenger');
    if (!c) return null;
    if (!raw || !verifyMetaSignature(this.open(c.secret_enc), raw, signature)) return false;
    const parsed = parseMetaWebhook(body, c.external_id);
    for (const m of parsed.messages) {
      const res = await this.ingest(c.connection_id, m, null);
      if (res?.inserted && res.new_conversation) {
        this.background(this.setProfile(c.connection_id, res.conversation_id, () => this.messenger.profileName(this.open(c.token_enc), m.externalUserId)));
      }
    }
    return true;
  }

  private async ingest(connectionId: string, m: InboundMessage, replyEnc: string | null) {
    const expires = replyEnc ? new Date(Date.now() + this.config.LINE_REPLY_TOKEN_SECONDS * 1000) : null;
    const r = await this.db.execute<{ conversation_id: string; message_id: string | null; inserted: boolean; new_conversation: boolean; org_id: string; prev_inbound_at: string | null }>(
      sql`select * from auth.chat_ingest(${connectionId}, ${m.externalUserId}, ${m.externalMessageId}, ${m.kind}, ${m.body}, ${replyEnc}, ${expires?.toISOString() ?? null}, ${m.at.toISOString()})`,
    );
    return r.rows[0] ?? null;
  }

  private async setProfile(connectionId: string, conversationId: string, fetchName: () => Promise<string | null>) {
    const name = await fetchName().catch(() => null);
    if (name) await this.db.execute(sql`select auth.chat_set_profile(${connectionId}, ${conversationId}, ${name})`);
  }

  private async afterLineInbound(connectionId: string, tokenEnc: string, conversationId: string, m: InboundMessage, isNew: boolean, prevInbound: string | null, orgId: string) {
    const token = this.open(tokenEnc);
    if (isNew) await this.setProfile(connectionId, conversationId, () => this.line.profileName(token, m.externalUserId));
    // "เชื่อม 482913" = ลูกค้าเชื่อม LINE กับร้าน (ตอบผลแทนข้อความตอบรับอัตโนมัติ)
    const code = m.kind === 'text' ? LINK_RE.exec(m.body) : null;
    if (code) return this.linkByCode(connectionId, token, conversationId, orgId, code[2]!, /^link/i.test(code[1]!) ? 'en' : 'th');
    if (!m.replyToken) return;
    const s = (await this.db.execute<{ enabled: boolean; body: string | null }>(sql`select * from auth.chat_auto_reply(${connectionId})`)).rows[0];
    if (!shouldAutoReply({ enabled: s?.enabled ?? true, newConversation: isNew, prevInboundAt: prevInbound ? new Date(prevInbound) : null, now: new Date() })) return;
    const sealed = (await this.db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${connectionId}, ${conversationId}) as t`)).rows[0]?.t;
    if (!sealed) return;
    const text = (s?.body?.trim() || CHAT_AUTO_REPLY_DEFAULT).slice(0, OUT_TEXT_MAX);
    try {
      await this.line.reply(token, this.open(sealed), { kind: 'text', text });
      await this.db.execute(sql`select auth.chat_log_auto(${connectionId}, ${conversationId}, ${text})`);
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'channel_token_invalid') await this.db.execute(sql`select auth.chat_connection_error(${connectionId}, 'channel_token_invalid')`);
      throw e;
    }
  }

  // ---------------------------------------------------------------- เชื่อม LINE ของลูกค้า (ADR 0004 ขั้น 3)

  /**
   * พนักงานขอรหัสเชื่อม LINE ให้ลูกค้า · รหัส 6 หลัก ใช้ครั้งเดียว 15 นาที (Valkey) · คืนลิงก์ที่เปิดแชตร้านพร้อมข้อความ "เชื่อม <รหัส>"
   * ร้านยังไม่เชื่อม LINE OA = 409 line_not_connected
   */
  async startCustomerLink(a: Tenant, customerId: string) {
    const prep = await withTenant(this.db, a, async (tx) => {
      const c = (await tx.execute<{ id: string }>(sql`select id from customers where id = ${customerId}`)).rows[0];
      if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const [conn] = await tx.select().from(chatConnections).where(and(eq(chatConnections.provider, 'line'), eq(chatConnections.status, 'active')));
      if (!conn) throw new AppError(HttpStatus.CONFLICT, 'line_not_connected');
      return conn;
    });
    let basicId = prep.basicId;
    if (!basicId) {
      // ร้านที่เชื่อมไว้ก่อนมี basic_id: ถาม LINE ครั้งเดียวแล้วเก็บ
      const info = await this.line.botInfo(this.open(prep.tokenEnc)).catch((e: unknown) => {
        if (e instanceof ProviderError) throw new AppError(e.code === 'channel_token_invalid' ? HttpStatus.CONFLICT : HttpStatus.BAD_GATEWAY, e.code === 'channel_token_invalid' ? 'channel_token_invalid' : 'provider_unreachable');
        throw e;
      });
      if (!info.basicId) throw new AppError(HttpStatus.BAD_GATEWAY, 'provider_unreachable');
      basicId = info.basicId;
      await this.db.execute(sql`select auth.chat_set_basic_id(${prep.id}, ${a.orgId}, ${basicId})`);
    }
    for (let i = 0; i < 8; i++) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const ok = await this.valkey.set(linkKey(a.orgId, code), JSON.stringify({ customerId, actor: a.userId }), 'EX', LINK_TTL_SECONDS, 'NX');
      if (ok !== 'OK') continue;
      const text = `เชื่อม ${code}`;
      return {
        code,
        text,
        url: `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(text)}`,
        expiresAt: new Date(Date.now() + LINK_TTL_SECONDS * 1000).toISOString(),
        oaName: prep.displayName,
      };
    }
    throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'try_again');
  }

  /** เลิกผูกแชต LINE ทุกแชตของลูกค้านี้ · คืนจำนวนแชต */
  async unlinkCustomer(a: AuthCtx, customerId: string) {
    return withTenant(this.db, a, async (tx) => {
      // ลูกค้าของร้านอื่นมองไม่เห็นใต้ RLS = 404 (เหมือนเส้นทางอื่น)
      if (!(await tx.execute(sql`select 1 from customers where id = ${customerId}`)).rows.length) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      const rows = await tx
        .update(chatConversations)
        .set({ customerId: null })
        .where(and(eq(chatConversations.customerId, customerId), eq(chatConversations.provider, 'line')))
        .returning({ id: chatConversations.id });
      for (const r of rows) await audit(tx, a, { action: 'chat.customer_unlinked', entityType: 'chat_conversation', entityId: r.id, before: { customerId } });
      return { unlinked: rows.length };
    });
  }

  /** ลูกค้าส่ง "เชื่อม <รหัส>" มาที่ LINE OA · รหัสใช้ครั้งเดียว (GETDEL) · ตอบผลด้วย reply token (ฟรี) */
  private async linkByCode(connectionId: string, token: string, conversationId: string, orgId: string, code: string, lang: 'th' | 'en') {
    // กันเดารหัส: พลาดเกิน 5 ครั้ง/ชม. ต่อแชต หรือ 50 ครั้ง/ชม. ต่อร้าน = เงียบ ไม่ตรวจ ไม่ตอบ
    const failKey = `line-link-fail:${conversationId}`;
    const orgFailKey = `line-link-fail-org:${orgId}`;
    const [mine, shop] = await Promise.all([this.valkey.get(failKey), this.valkey.get(orgFailKey)]).catch(() => [null, null]);
    if (Number(mine ?? 0) >= LINK_FAIL_PER_CHAT || Number(shop ?? 0) >= LINK_FAIL_PER_ORG) return;
    const raw = await this.valkey.getdel(linkKey(orgId, code)).catch(() => null);
    let name: string | null = null;
    if (raw) {
      const v = JSON.parse(raw) as { customerId: string; actor: string };
      name = (await this.db.execute<{ n: string | null }>(sql`select auth.chat_link_customer(${connectionId}, ${conversationId}, ${orgId}, ${v.customerId}, ${v.actor}) as n`)).rows[0]?.n ?? null;
    }
    if (!name) {
      await this.valkey.multi().incr(failKey).expire(failKey, 3600).incr(orgFailKey).expire(orgFailKey, 3600).exec().catch(() => undefined);
    }
    // ลูกค้าอยู่ในแชตของร้านอยู่แล้ว (ชื่อ OA อยู่บนหัวแชต) · ไม่ต้องอ่านชื่อร้านก่อนรู้ตัวตน
    const text = name
      ? lang === 'th'
        ? 'เชื่อมกับร้านแล้ว ✓\nร้านจะส่งใบเสร็จและเตือนคืนรถทางแชตนี้'
        : "Connected with the shop ✓\nWe'll send your receipt and return reminders here."
      : lang === 'th'
        ? 'รหัสนี้หมดอายุหรือไม่ถูกต้อง · ขอรหัสใหม่จากพนักงานร้านได้เลย'
        : 'This code has expired or is not valid. Please ask the staff for a new one.';
    const sealed = (await this.db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${connectionId}, ${conversationId}) as t`)).rows[0]?.t;
    if (!sealed) return;
    await this.line.reply(token, this.open(sealed), { kind: 'text', text });
    await this.db.execute(sql`select auth.chat_log_auto(${connectionId}, ${conversationId}, ${text})`);
  }

  // ---------------------------------------------------------------- ค่าตั้ง / ยอดใช้

  async settingsIn(tx: Tx, orgId: string): Promise<ChatSettingsView> {
    const [s] = await tx.select().from(chatSettings).where(eq(chatSettings.orgId, orgId));
    if (!s) return { ...DEFAULT_SETTINGS };
    return {
      translateEnabled: s.translateEnabled,
      autoTranslateIncoming: s.autoTranslateIncoming,
      // เจ้าของตั้งได้ถึง 2 ล้าน แต่ใช้จริงไม่เกินเพดานต่อร้านของระบบ
      translateMonthlyCap: Math.min(s.translateMonthlyCap, this.config.TRANSLATE_SHOP_MAX_CHARS),
      lineMonthlyQuota: s.lineMonthlyQuota,
      lineQuotaWarn: s.lineQuotaWarn,
      autoReplyEnabled: s.autoReplyEnabled,
      autoReplyText: s.autoReplyText ?? CHAT_AUTO_REPLY_DEFAULT,
    };
  }

  /** เดือนปัจจุบันตามเวลาร้าน (YYYY-MM) */
  async monthIn(tx: Tx): Promise<string> {
    const r = await tx.execute<{ m: string }>(sql`select to_char(now() at time zone o.timezone, 'YYYY-MM') as m from orgs o where o.id = app.org_id()`);
    return r.rows[0]?.m ?? new Date().toISOString().slice(0, 7);
  }

  async usageIn(tx: Tx, orgId: string) {
    const month = await this.monthIn(tx);
    const [u] = await tx.select().from(chatUsage).where(and(eq(chatUsage.orgId, orgId), eq(chatUsage.month, month)));
    return { month, linePush: u?.linePush ?? 0, translateChars: u?.translateChars ?? 0 };
  }

  private async take(a: Tenant, kind: 'line_push' | 'translate', n: number, cap: number): Promise<{ ok: boolean; month: string }> {
    return withTenant(this.db, a, async (tx) => {
      const month = await this.monthIn(tx);
      const r = await tx.execute<{ ok: boolean }>(sql`select app.chat_usage_take(${kind}, ${month}, ${n}, ${cap}) as ok`);
      return { ok: !!r.rows[0]?.ok, month };
    });
  }

  private async refund(a: Tenant, kind: 'line_push' | 'translate', month: string, n: number) {
    await withTenant(this.db, a, (tx) => tx.execute(sql`select app.chat_usage_refund(${kind}, ${month}, ${n})`)).catch(() => undefined);
  }

  /** สรุปสำหรับแถบเมนู/หัวกล่องแชต */
  async summary(a: Tenant) {
    return withTenant(this.db, a, async (tx) => {
      const s = await this.settingsIn(tx, a.orgId);
      const u = await this.usageIn(tx, a.orgId);
      const conns = await tx.select({ provider: chatConnections.provider, status: chatConnections.status }).from(chatConnections);
      const [x] = (await tx.execute<{ unread: number; waiting: number }>(sql`
        select coalesce(sum(c.unread_count), 0)::int as unread,
               count(*) filter (where c.status = 'open' and (select m.direction from chat_messages m where m.conversation_id = c.id and m.direction <> 'auto' order by m.created_at desc limit 1) = 'in')::int as waiting
          from chat_conversations c`)).rows;
      return {
        unread: x?.unread ?? 0,
        waiting: x?.waiting ?? 0,
        channels: Object.fromEntries(conns.map((c) => [c.provider, c.status])),
        line: { used: u.linePush, quota: s.lineMonthlyQuota, level: quotaLevel(u.linePush, s.lineMonthlyQuota), month: u.month },
        translate: {
          available: !!this.translator && s.translateEnabled,
          configured: !!this.translator,
          used: u.translateChars,
          cap: s.translateMonthlyCap,
          level: translationBudget(u.translateChars, 0, s.translateMonthlyCap).level,
        },
      };
    });
  }

  // ---------------------------------------------------------------- แปลภาษา

  private cacheKey(orgId: string, dir: string, text: string) {
    return `chat:tr:${createHash('sha256').update(`${orgId}\n${dir}\n${text}`).digest('base64url')}`;
  }

  /**
   * แปลหนึ่งข้อความ · cache 24 ชม. (ข้อความเดิม = ไม่เสียโควตา) · กินโควตาก่อนเรียก ล้ม = คืน
   * error: translate_unconfigured · translate_disabled · translate_too_long · translate_quota_full · translate_unavailable
   */
  async translate(a: Tenant, text: string, to: 'en' | 'th'): Promise<{ text: string; chars: number; cached: boolean }> {
    if (!this.translator) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'translate_unconfigured');
    const clean = normalizeForTranslation(text);
    const chars = chargeableChars(clean);
    if (!clean) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    if (chars > TRANSLATE_MAX_CHARS) throw new AppError(HttpStatus.BAD_REQUEST, 'translate_too_long');
    const settings = await withTenant(this.db, a, (tx) => this.settingsIn(tx, a.orgId));
    if (!settings.translateEnabled) throw new AppError(HttpStatus.FORBIDDEN, 'translate_disabled');
    const ck = this.cacheKey(a.orgId, to, clean);
    const hit = await this.valkey.get(ck).catch(() => null);
    if (hit) return { text: hit, chars, cached: true };
    const t = await this.take(a, 'translate', chars, settings.translateMonthlyCap);
    if (!t.ok) throw new AppError(HttpStatus.CONFLICT, 'translate_quota_full');
    // เพดานรวมทั้งระบบ (บัญชี Azure เดียว) · นับใน Valkey ต่อเดือน UTC (รอบบิลของ Azure) · เกิน = คืนโควตาร้านแล้วหยุด
    const pk = `chat:tr:platform:${new Date().toISOString().slice(0, 7)}`;
    const total = await this.valkey
      .multi()
      .incrby(pk, chars)
      .expire(pk, 40 * 86_400)
      .exec()
      .then((r) => Number(r?.[0]?.[1] ?? 0))
      .catch(() => Number.POSITIVE_INFINITY);
    if (total > this.config.TRANSLATE_PLATFORM_MONTHLY_CHARS) {
      await this.valkey.decrby(pk, chars).catch(() => undefined);
      await this.refund(a, 'translate', t.month, chars);
      throw new AppError(HttpStatus.CONFLICT, 'translate_quota_full');
    }
    try {
      const out = await this.translator.translate(clean, to, to === 'en' ? 'th' : undefined);
      await this.valkey.set(ck, out.text, 'EX', TRANSLATION_CACHE_SECONDS).catch(() => undefined);
      return { text: out.text, chars, cached: false };
    } catch (e) {
      await this.refund(a, 'translate', t.month, chars);
      await this.valkey.decrby(pk, chars).catch(() => undefined);
      if (e instanceof ProviderError) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'translate_unavailable');
      throw e;
    }
  }

  /** ร่างอังกฤษจากข้อความไทยที่พนักงานพิมพ์ (บทสนทนาต้องเป็นลูกค้าต่างชาติ) */
  async draft(a: Tenant, conversationId: string, text: string) {
    const ctx = await withTenant(this.db, a, async (tx) => {
      const conv = await this.loadConversation(tx, conversationId);
      const recent = await tx
        .select({ body: chatMessages.body })
        .from(chatMessages)
        .where(and(eq(chatMessages.conversationId, conversationId), eq(chatMessages.direction, 'in'), eq(chatMessages.kind, 'text')))
        .orderBy(desc(chatMessages.createdAt))
        .limit(5);
      const settings = await this.settingsIn(tx, a.orgId);
      const usage = await this.usageIn(tx, a.orgId);
      return { foreign: isForeignConversation({ override: conv.langOverride as LangOverride, recentIncoming: recent.map((r) => r.body).reverse() }), settings, usage };
    });
    const plan = composePlan({ enabled: !!this.translator && ctx.settings.translateEnabled, foreign: ctx.foreign, staffText: text, usedChars: ctx.usage.translateChars, cap: ctx.settings.translateMonthlyCap });
    if (!plan.translate) return { translated: null, defaultSend: plan.defaultSend, reason: plan.reason };
    try {
      const r = await this.translate(a, plan.text, 'en');
      return { translated: r.text, defaultSend: 'en' as const, reason: null, cached: r.cached };
    } catch (e) {
      // แปลไม่ได้ = ส่งไทยได้เสมอ (ไม่บล็อกการตอบลูกค้า)
      if (e instanceof AppError) return { translated: null, defaultSend: 'th' as const, reason: (e.getResponse() as { error: string }).error };
      throw e;
    }
  }

  /** แปลข้อความลูกค้าเป็นไทย แล้วเก็บไว้คู่ข้อความ */
  async translateIncoming(a: Tenant, messageId: string): Promise<{ id: string; translatedText: string }> {
    const m = await withTenant(this.db, a, async (tx) => {
      const [row] = await tx.select({ id: chatMessages.id, body: chatMessages.body, kind: chatMessages.kind, direction: chatMessages.direction, translatedText: chatMessages.translatedText }).from(chatMessages).where(eq(chatMessages.id, messageId));
      return row;
    });
    if (!m || m.direction !== 'in' || m.kind !== 'text') throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    if (m.translatedText) return { id: m.id, translatedText: m.translatedText };
    if (!incomingNeedsTranslation(m.body)) throw new AppError(HttpStatus.BAD_REQUEST, 'translate_not_needed');
    const r = await this.translate(a, m.body, 'th');
    await withTenant(this.db, a, (tx) => tx.update(chatMessages).set({ translatedText: r.text }).where(eq(chatMessages.id, m.id)));
    return { id: m.id, translatedText: r.text };
  }

  // ---------------------------------------------------------------- บทสนทนา

  async loadConversation(tx: Tx, id: string) {
    const [c] = await tx.select().from(chatConversations).where(eq(chatConversations.id, id));
    if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    return c;
  }

  /** ส่งข้อความ · ทำซ้ำด้วย clientId เดิม = คืนผลเดิม ไม่ส่งซ้ำ */
  async send(a: Tenant, conversationId: string, input: { clientId: string; text: string; lang: 'th' | 'en'; originalText?: string | undefined }) {
    const text = input.text.trim();
    if (!text || text.length > OUT_TEXT_MAX) throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_input');
    return this.deliver(a, conversationId, input.clientId, { kind: 'text', text, lang: input.lang, originalText: input.originalText });
  }

  /**
   * ร้านส่งรูปถึงลูกค้า · รูป JPEG/PNG ≤ 1 MB (หน้าเว็บย่อรูปให้ก่อน) · LINE/Meta ดึงจากลิงก์สาธารณะที่มี token สุ่ม
   * เก็บไฟล์ใน media (ลบอัตโนมัติ 90 วัน) · ทำซ้ำด้วย clientId เดิม = คืนผลเดิม ไม่ส่งซ้ำ ไม่เก็บไฟล์ซ้ำ
   */
  async sendImage(a: Tenant, conversationId: string, input: { clientId: string; buffer: Buffer; contentType: 'image/jpeg' | 'image/png' }) {
    const ext = input.contentType === 'image/png' ? 'png' : 'jpg';
    let stored: string | null = null;
    const prepared = async (tx: Tx) => {
      const key = `${a.orgId}/chat/${randomUUID()}.${ext}`;
      await this.storage.put(key, input.buffer, input.contentType);
      stored = key;
      const [m] = await tx
        .insert(media)
        .values({ orgId: a.orgId, kind: 'chat_image', storageKey: key, contentType: input.contentType, sizeBytes: input.buffer.length, createdBy: a.userId, deleteAfter: new Date(Date.now() + CHAT_RETENTION_DAYS * 86_400_000) })
        .returning({ id: media.id });
      const token = randomBytes(32).toString('base64url');
      return { mediaId: m!.id, tokenHash: createHash('sha256').update(token).digest('hex'), url: this.chatMediaUrl(token) };
    };
    try {
      return await this.deliver(a, conversationId, input.clientId, { kind: 'image', prepare: prepared });
    } catch (e) {
      // บันทึกข้อความไม่สำเร็จ (ธุรกรรมย้อน) = ลบไฟล์ที่เพิ่งเก็บ ไม่ทิ้งไฟล์กำพร้า
      if (stored) await this.storage.remove(stored).catch(() => undefined);
      throw e;
    }
  }

  /** ลิงก์สาธารณะของรูปที่ร้านส่ง (LINE/Meta ต้องเป็น https) */
  chatMediaUrl(token: string): string {
    const origin = (this.config.PUBLIC_ORIGIN ?? this.config.WEB_ORIGIN).replace(/\/+$/, '');
    return `${origin}/api/v1/public/chat-media/${token}`;
  }

  private async deliver(
    a: Tenant,
    conversationId: string,
    clientId: string,
    payload:
      | { kind: 'text'; text: string; lang: 'th' | 'en'; originalText?: string | undefined }
      | { kind: 'image'; prepare: (tx: Tx) => Promise<{ mediaId: string; tokenHash: string; url: string }> },
  ) {
    const prep = await withTenant(this.db, a, async (tx) => {
      const conv = await this.loadConversation(tx, conversationId);
      const [conn] = await tx.select().from(chatConnections).where(eq(chatConnections.id, conv.connectionId));
      const [existing] = await tx.select().from(chatMessages).where(and(eq(chatMessages.conversationId, conv.id), eq(chatMessages.clientId, clientId)));
      if (existing) return { existing } as const;
      if (!conn || conn.status !== 'active') throw new AppError(HttpStatus.CONFLICT, 'chat_channel_disconnected');
      if (conv.provider === 'messenger') {
        const open = conv.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < MESSENGER_WINDOW_HOURS * 3600_000;
        if (!open) throw new AppError(HttpStatus.CONFLICT, 'messenger_window_closed');
      }
      const settings = await this.settingsIn(tx, a.orgId);
      const img = payload.kind === 'image' ? await payload.prepare(tx) : null;
      const [row] = await dbCall(() =>
        tx
          .insert(chatMessages)
          .values(
            payload.kind === 'text'
              ? {
                  orgId: a.orgId,
                  conversationId: conv.id,
                  direction: 'out',
                  kind: 'text',
                  body: payload.text,
                  lang: payload.lang,
                  originalText: payload.lang === 'en' && payload.originalText ? payload.originalText.trim().slice(0, OUT_TEXT_MAX) || null : null,
                  clientId,
                  sentBy: a.userId,
                  status: 'sending',
                }
              : { orgId: a.orgId, conversationId: conv.id, direction: 'out', kind: 'image', body: '', clientId, sentBy: a.userId, status: 'sending', mediaId: img!.mediaId, mediaTokenHash: img!.tokenHash },
          )
          .returning(),
      );
      return { conv, conn, row: row!, settings, url: img?.url ?? null } as const;
    });
    if ('existing' in prep) return messageView(prep.existing!, null);
    const { conv, conn, row, settings } = prep;
    const out: OutMessage = payload.kind === 'text' ? { kind: 'text', text: payload.text } : { kind: 'image', url: prep.url! };
    const token = this.open(conn.tokenEnc);

    let via: 'reply' | 'push' | 'send' = 'send';
    let externalId: string | null = null;
    let errorCode: string | null = null;
    let taken: { month: string } | null = null;
    try {
      if (conv.provider === 'line') {
        const sealed = (await this.db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${conn.id}, ${conv.id}) as t`)).rows[0]?.t;
        let replied = false;
        if (sealed) {
          try {
            await this.line.reply(token, this.open(sealed), out);
            via = 'reply';
            replied = true;
          } catch (e) {
            if (!(e instanceof ProviderError && e.code === 'reply_token_invalid')) throw e;
          }
        }
        if (!replied) {
          const t = await this.take(a, 'line_push', 1, settings.lineMonthlyQuota);
          if (!t.ok) throw new ProviderError('line_quota_full', 429);
          taken = t;
          via = 'push';
          await this.line.push(token, conv.externalUserId, out, row.id);
        }
      } else {
        externalId = await this.messenger.send(token, conv.externalUserId, out);
      }
    } catch (e) {
      errorCode = e instanceof ProviderError ? e.code : 'provider_error';
      // LINE ปฏิเสธเพราะโควตาของ LINE เองหมด (429) = เราไม่ได้ส่งจริง → คืนโควตาของเรา
      if (taken && errorCode !== 'provider_timeout') await this.refund(a, 'line_push', taken.month, 1);
      if (!(e instanceof ProviderError)) this.log.warn(`chat send failed: ${(e as Error).name}`);
    }

    const saved = await withTenant(this.db, a, async (tx) => {
      const [m] = await tx
        .update(chatMessages)
        .set({ status: errorCode ? 'failed' : 'sent', via, externalId, errorCode })
        .where(eq(chatMessages.id, row.id))
        .returning();
      if (!errorCode) {
        await tx
          .update(chatConversations)
          .set({ lastMessageAt: new Date(), lastPreview: payload.kind === 'text' ? payload.text.slice(0, 140) : '📷 รูปภาพ', unreadCount: 0 })
          .where(eq(chatConversations.id, conv.id));
      }
      return m!;
    });
    if (errorCode === 'channel_token_invalid') await this.db.execute(sql`select auth.chat_connection_error(${conn.id}, 'channel_token_invalid')`);
    return messageView(saved, conv.provider);
  }

  // ---------------------------------------------------------------- เชื่อมช่องทาง (เจ้าของ)

  /** วาง secret/token ของร้าน → ตรวจกับผู้ให้บริการ → เก็บแบบเข้ารหัส → ตั้ง webhook ให้ถ้าทำได้ */
  async connect(a: Tenant, provider: ChatProvider, input: { secret: string; token: string }) {
    const secret = input.secret.trim();
    const token = input.token.trim();
    let externalId: string;
    let displayName: string | null;
    let basicId: string | null = null;
    try {
      if (provider === 'line') {
        const info = await this.line.botInfo(token);
        externalId = info.userId;
        displayName = info.displayName;
        basicId = info.basicId;
      } else {
        const page = await this.messenger.page(token);
        externalId = page.id;
        displayName = page.name;
      }
    } catch (e) {
      if (e instanceof ProviderError) throw new AppError(e.code === 'channel_token_invalid' ? HttpStatus.BAD_REQUEST : HttpStatus.BAD_GATEWAY, e.code === 'channel_token_invalid' ? 'channel_token_invalid' : 'provider_unreachable');
      throw e;
    }

    const saved = await withTenant(this.db, a, async (tx) => {
      const [old] = await tx.select().from(chatConnections).where(eq(chatConnections.provider, provider));
      const verifyToken = provider === 'messenger' ? (old?.verifyTokenEnc ?? this.seal(randomBytes(24).toString('base64url'))) : null;
      const values = {
        status: 'active',
        displayName,
        externalId,
        basicId,
        secretEnc: this.seal(secret),
        tokenEnc: this.seal(token),
        verifyTokenEnc: verifyToken,
        secretLast4: last4(secret),
        tokenLast4: last4(token),
        lastError: null,
        updatedAt: new Date(),
      };
      const [row] = old
        ? await tx.update(chatConnections).set(values).where(eq(chatConnections.id, old.id)).returning()
        : await dbCall(() =>
            tx
              .insert(chatConnections)
              .values({ ...values, orgId: a.orgId, provider, webhookKey: randomBytes(32).toString('base64url'), createdBy: a.userId })
              .returning(),
          );
      await audit(tx, a, {
        action: old ? 'chat.connection_replaced' : 'chat.connection_created',
        entityType: 'chat_connection',
        entityId: row!.id,
        before: old ? { status: old.status, externalId: old.externalId, secretLast4: old.secretLast4, tokenLast4: old.tokenLast4 } : null,
        after: { provider, externalId, secretLast4: row!.secretLast4, tokenLast4: row!.tokenLast4 },
        risk: 'risky',
      });
      return row!;
    });

    // ตั้ง webhook ที่ผู้ให้บริการให้อัตโนมัติ (ต้องเป็น https) · ไม่ได้ = ร้านวาง URL เองตามขั้นตอน
    const url = this.webhookUrl(provider, saved.webhookKey);
    let webhookAutoSet = false;
    if (url.startsWith('https://')) {
      try {
        if (provider === 'line') await this.line.setWebhook(token, url);
        else await this.messenger.subscribe(token, externalId);
        webhookAutoSet = true;
      } catch {
        webhookAutoSet = false;
      }
    } else if (provider === 'messenger') {
      // subscribe ไม่ต้องรู้ URL (URL ตั้งที่แอป Meta) · ลองให้เลย
      webhookAutoSet = await this.messenger.subscribe(token, externalId).then(() => true, () => false);
    }
    return { ...this.connectionView(saved), webhookAutoSet };
  }

  connectionView(c: typeof chatConnections.$inferSelect) {
    return {
      provider: c.provider,
      status: c.status,
      displayName: c.displayName,
      externalId: c.externalId,
      secretLast4: c.secretLast4,
      tokenLast4: c.tokenLast4,
      webhookUrl: this.webhookUrl(c.provider as ChatProvider, c.webhookKey),
      verifyToken: c.verifyTokenEnc ? this.open(c.verifyTokenEnc) : null,
      lastEventAt: c.lastEventAt,
      lastError: c.lastError,
      updatedAt: c.updatedAt,
    };
  }

  /** ทดสอบว่า token ยังใช้ได้ (ไม่ส่งข้อความ) */
  async testConnection(a: Tenant, provider: ChatProvider) {
    const [c] = await withTenant(this.db, a, (tx) => tx.select().from(chatConnections).where(eq(chatConnections.provider, provider)));
    if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const token = this.open(c.tokenEnc);
    try {
      if (provider === 'line') {
        await this.line.botInfo(token);
        const q = await this.line.quota(token);
        return { ok: true, lineQuota: q };
      }
      await this.messenger.page(token);
      return { ok: true };
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : 'provider_error';
      await withTenant(this.db, a, (tx) => tx.update(chatConnections).set({ lastError: code }).where(eq(chatConnections.id, c.id)));
      return { ok: false, error: code };
    }
  }

  /** เลิกเชื่อม: ปิดการรับ/ส่ง ลบ token ที่ใช้ส่ง · แชตเดิมยังอยู่ตามอายุ 90 วัน */
  async disconnect(a: Tenant, provider: ChatProvider) {
    await withTenant(this.db, a, async (tx) => {
      const [c] = await tx.select().from(chatConnections).where(eq(chatConnections.provider, provider));
      if (!c) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
      await tx
        .update(chatConnections)
        .set({ status: 'disabled', tokenEnc: this.seal(''), secretEnc: this.seal(randomBytes(32).toString('hex')), tokenLast4: '', secretLast4: '', updatedAt: new Date() })
        .where(eq(chatConnections.id, c.id));
      await audit(tx, a, { action: 'chat.connection_disabled', entityType: 'chat_connection', entityId: c.id, before: { status: c.status, externalId: c.externalId }, after: { status: 'disabled' }, risk: 'risky' });
    });
  }
}

export function quotaLevel(used: number, quota: number): 'ok' | 'warn' | 'full' {
  if (quota <= 0 || used >= quota) return 'full';
  return used >= quota * 0.8 ? 'warn' : 'ok';
}

export function messageView(m: typeof chatMessages.$inferSelect, provider: string | null = null) {
  return {
    id: m.id,
    direction: m.direction,
    kind: m.kind,
    // รูปของ Messenger เก็บ URL ไว้ใน body · ไม่ส่ง URL ออกไป (ดูผ่าน /content)
    body: m.kind === 'text' ? m.body : '',
    // รูปที่ร้านส่ง: ไฟล์อยู่ที่เรา (media_id) · รูปจากลูกค้า: LINE ดึงด้วย id ข้อความ · Messenger ใช้ URL ของ Meta
    hasContent: m.kind === 'image' && (m.mediaId ? true : provider === 'messenger' ? !!allowedMetaImageUrl(m.body) : m.body === '' && !!m.externalId),
    lang: m.lang,
    originalText: m.originalText,
    translatedText: m.translatedText,
    sentBy: m.sentBy,
    via: m.via,
    status: m.status,
    errorCode: m.errorCode,
    createdAt: m.createdAt,
  };
}
