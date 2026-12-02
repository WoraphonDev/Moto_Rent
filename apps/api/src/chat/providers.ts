import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * ADR 0003 · คุยกับ LINE Messaging API / Meta Graph (Messenger) / Azure Translator
 * - ตรวจลายเซ็นกับ body ดิบ (ก่อน parse JSON) · เทียบแบบเวลาคงที่
 * - เรียกออกทุกครั้งมี timeout · error ที่คืนเป็น code สั้น ๆ ไม่มี token หรือเนื้อหาข้อความ
 */

export const PROVIDER_TIMEOUT_MS = 8_000;

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** LINE: x-line-signature = base64(HMAC-SHA256(channelSecret, body)) */
export function verifyLineSignature(channelSecret: string, raw: Buffer, header: unknown): boolean {
  if (typeof header !== 'string' || header.length < 20 || header.length > 200) return false;
  const expected = createHmac('sha256', channelSecret).update(raw).digest();
  let got: Buffer;
  try {
    got = Buffer.from(header, 'base64');
  } catch {
    return false;
  }
  return safeEqual(expected, got);
}

/** Meta: X-Hub-Signature-256 = "sha256=" + hex(HMAC-SHA256(appSecret, body)) */
export function verifyMetaSignature(appSecret: string, raw: Buffer, header: unknown): boolean {
  if (typeof header !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(header)) return false;
  const expected = createHmac('sha256', appSecret).update(raw).digest();
  return safeEqual(expected, Buffer.from(header.slice(7), 'hex'));
}

export type InboundKind = 'text' | 'image' | 'sticker' | 'other';

export interface InboundMessage {
  externalUserId: string;
  externalMessageId: string;
  kind: InboundKind;
  /** text = ข้อความ · image (Messenger) = URL ของรูป · อื่น ๆ = '' */
  body: string;
  at: Date;
  replyToken: string | null;
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** แตก webhook ของ LINE · รับเฉพาะข้อความจากแชต 1:1 (ไม่รับกลุ่ม) · destination ต้องตรงกับบัญชีที่ร้านเชื่อม */
export function parseLineWebhook(body: unknown, expectedDestination: string | null): { ok: boolean; messages: InboundMessage[] } {
  if (!body || typeof body !== 'object') return { ok: false, messages: [] };
  const b = body as { destination?: unknown; events?: unknown };
  if (expectedDestination && b.destination !== expectedDestination) return { ok: false, messages: [] };
  if (!Array.isArray(b.events)) return { ok: true, messages: [] };
  const out: InboundMessage[] = [];
  for (const e of b.events.slice(0, 100) as Array<Record<string, unknown>>) {
    if (!e || e.type !== 'message') continue;
    const src = e.source as Record<string, unknown> | undefined;
    const msg = e.message as Record<string, unknown> | undefined;
    const userId = str(src?.userId, 100);
    const msgId = str(msg?.id, 100);
    if (src?.type !== 'user' || !userId || !msgId) continue;
    const ts = typeof e.timestamp === 'number' ? new Date(e.timestamp) : new Date();
    const kind: InboundKind = msg?.type === 'text' ? 'text' : msg?.type === 'image' ? 'image' : msg?.type === 'sticker' ? 'sticker' : 'other';
    const text = kind === 'text' ? (str(msg?.text, 5000) ?? '') : '';
    out.push({ externalUserId: userId, externalMessageId: msgId, kind, body: text, at: ts, replyToken: str(e.replyToken, 200) });
  }
  return { ok: true, messages: out };
}

const META_IMAGE_HOST = /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com)$/i;

/** URL รูปจาก Messenger ที่ยอมให้ API ไปดึงแทน (กัน SSRF: https + โดเมนของ Meta เท่านั้น) */
export function allowedMetaImageUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    return META_IMAGE_HOST.test(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

/** แตก webhook ของ Messenger · เฉพาะเพจที่ร้านเชื่อม · ไม่รับข้อความที่เพจส่งเอง (echo) */
export function parseMetaWebhook(body: unknown, pageId: string | null): { ok: boolean; messages: InboundMessage[] } {
  if (!body || typeof body !== 'object') return { ok: false, messages: [] };
  const b = body as { object?: unknown; entry?: unknown };
  if (b.object !== 'page' || !Array.isArray(b.entry)) return { ok: false, messages: [] };
  const out: InboundMessage[] = [];
  for (const entry of b.entry.slice(0, 50) as Array<Record<string, unknown>>) {
    if (pageId && entry?.id !== pageId) continue;
    const list = Array.isArray(entry?.messaging) ? (entry.messaging as Array<Record<string, unknown>>) : [];
    for (const ev of list.slice(0, 100)) {
      const sender = str((ev.sender as Record<string, unknown> | undefined)?.id, 100);
      const msg = ev.message as Record<string, unknown> | undefined;
      const mid = str(msg?.mid, 200);
      if (!sender || !msg || !mid || msg.is_echo === true || sender === pageId) continue;
      const ts = typeof ev.timestamp === 'number' ? new Date(ev.timestamp) : new Date();
      const text = str(msg.text, 5000);
      const att = Array.isArray(msg.attachments) ? (msg.attachments as Array<Record<string, unknown>>)[0] : undefined;
      if (text) {
        out.push({ externalUserId: sender, externalMessageId: mid, kind: 'text', body: text, at: ts, replyToken: null });
      } else if (att?.type === 'image') {
        const url = str((att.payload as Record<string, unknown> | undefined)?.url, 2000);
        const kind: InboundKind = msg.sticker_id ? 'sticker' : 'image';
        out.push({ externalUserId: sender, externalMessageId: mid, kind, body: url && allowedMetaImageUrl(url) ? url : '', at: ts, replyToken: null });
      } else {
        out.push({ externalUserId: sender, externalMessageId: mid, kind: 'other', body: '', at: ts, replyToken: null });
      }
    }
  }
  return { ok: true, messages: out };
}

export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

async function call(url: string, init: RequestInit & { timeoutMs?: number }): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(init.timeoutMs ?? PROVIDER_TIMEOUT_MS) });
  } catch (e) {
    const name = (e as Error).name;
    throw new ProviderError(name === 'TimeoutError' ? 'provider_timeout' : 'provider_unreachable', 0);
  }
}

async function jsonOf(res: Response): Promise<Record<string, unknown>> {
  const t = await res.text().catch(() => '');
  try {
    return t ? (JSON.parse(t) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** ข้อความตัวอักษรที่ส่งออกได้ (LINE ≤ 5000 · Messenger ≤ 2000) */
export const OUT_TEXT_MAX = 2000;

/** ข้อความที่ร้านส่งออก · รูป = ลิงก์ https สาธารณะของเรา (LINE: JPEG/PNG ≤ 1 MB ใช้เป็นรูปตัวอย่างได้ด้วย) */
export type OutMessage = { kind: 'text'; text: string } | { kind: 'image'; url: string };

function lineMessage(out: OutMessage) {
  return out.kind === 'image' ? { type: 'image', originalContentUrl: out.url, previewImageUrl: out.url } : { type: 'text', text: out.text };
}

export class LineClient {
  constructor(
    private readonly apiBase: string,
    private readonly dataBase: string,
  ) {}

  private headers(token: string) {
    return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  }

  /** ตรวจ token + ได้ bot userId (= destination ใน webhook) และชื่อ OA */
  async botInfo(token: string): Promise<{ userId: string; displayName: string | null; basicId: string | null }> {
    const res = await call(`${this.apiBase}/v2/bot/info`, { headers: this.headers(token) });
    if (res.status === 401 || res.status === 403) throw new ProviderError('channel_token_invalid', res.status);
    if (!res.ok) throw new ProviderError('provider_error', res.status);
    const j = await jsonOf(res);
    const userId = str(j.userId, 100);
    if (!userId) throw new ProviderError('provider_error', res.status);
    const basicId = str(j.basicId, 41);
    return { userId, displayName: str(j.displayName, 80), basicId: basicId && /^@[A-Za-z0-9._-]{2,40}$/.test(basicId) ? basicId : null };
  }

  /** ตั้ง webhook URL ให้อัตโนมัติ (ต้องเป็น https) */
  async setWebhook(token: string, endpoint: string): Promise<void> {
    const res = await call(`${this.apiBase}/v2/bot/channel/webhook/endpoint`, { method: 'PUT', headers: this.headers(token), body: JSON.stringify({ endpoint }) });
    if (!res.ok) throw new ProviderError('webhook_set_failed', res.status);
  }

  async reply(token: string, replyToken: string, out: OutMessage): Promise<void> {
    const res = await call(`${this.apiBase}/v2/bot/message/reply`, { method: 'POST', headers: this.headers(token), body: JSON.stringify({ replyToken, messages: [lineMessage(out)] }) });
    if (res.status === 400) throw new ProviderError('reply_token_invalid', 400);
    if (res.status === 401 || res.status === 403) throw new ProviderError('channel_token_invalid', res.status);
    if (!res.ok) throw new ProviderError('provider_error', res.status);
  }

  /** push = นับโควตาของ LINE · 429 = โควตาเดือนนี้ของ LINE หมด */
  async push(token: string, to: string, out: OutMessage, retryKey: string): Promise<void> {
    const res = await call(`${this.apiBase}/v2/bot/message/push`, {
      method: 'POST',
      headers: { ...this.headers(token), 'x-line-retry-key': retryKey },
      body: JSON.stringify({ to, messages: [lineMessage(out)] }),
    });
    // ส่งซ้ำด้วย retry key เดิม = LINE ส่งไปแล้ว (409) ถือว่าสำเร็จ
    if (res.status === 409) return;
    if (res.status === 429) throw new ProviderError('line_quota_full', 429);
    if (res.status === 401 || res.status === 403) throw new ProviderError('channel_token_invalid', res.status);
    if (!res.ok) throw new ProviderError('provider_error', res.status);
  }

  async profileName(token: string, userId: string): Promise<string | null> {
    const res = await call(`${this.apiBase}/v2/bot/profile/${encodeURIComponent(userId)}`, { headers: this.headers(token), timeoutMs: 4_000 });
    if (!res.ok) return null;
    return str((await jsonOf(res)).displayName, 80);
  }

  /** ยอดที่ LINE นับจริงเดือนนี้ (ถ้าดึงได้) */
  async quota(token: string): Promise<{ limit: number | null; used: number | null }> {
    const [q, c] = await Promise.all([
      call(`${this.apiBase}/v2/bot/message/quota`, { headers: this.headers(token), timeoutMs: 4_000 }).then(jsonOf).catch(() => ({}) as Record<string, unknown>),
      call(`${this.apiBase}/v2/bot/message/quota/consumption`, { headers: this.headers(token), timeoutMs: 4_000 }).then(jsonOf).catch(() => ({}) as Record<string, unknown>),
    ]);
    return { limit: q.type === 'limited' && typeof q.value === 'number' ? q.value : null, used: typeof c.totalUsage === 'number' ? c.totalUsage : null };
  }

  /** รูปที่ลูกค้าส่ง (LINE เก็บไว้ช่วงหนึ่ง) · คืน stream ให้ API ส่งต่อ ไม่เก็บลงเครื่อง */
  async content(token: string, messageId: string): Promise<Response> {
    const res = await call(`${this.dataBase}/v2/bot/message/${encodeURIComponent(messageId)}/content`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ProviderError('content_unavailable', res.status);
    return res;
  }
}

export class MessengerClient {
  constructor(private readonly graphBase: string) {}

  /** ตรวจ Page token + ได้ page id/ชื่อเพจ */
  async page(token: string): Promise<{ id: string; name: string | null }> {
    const res = await call(`${this.graphBase}/me?fields=id,name`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new ProviderError('channel_token_invalid', res.status);
    if (!res.ok) throw new ProviderError('provider_error', res.status);
    const j = await jsonOf(res);
    const id = str(j.id, 100);
    if (!id) throw new ProviderError('provider_error', res.status);
    return { id, name: str(j.name, 80) };
  }

  /** ให้เพจส่ง webhook ข้อความมาที่แอปของร้าน (ร้านไม่ต้องกดเอง) */
  async subscribe(token: string, pageId: string): Promise<void> {
    const res = await call(`${this.graphBase}/${encodeURIComponent(pageId)}/subscribed_apps`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ subscribed_fields: ['messages'] }),
    });
    if (!res.ok) throw new ProviderError('webhook_set_failed', res.status);
  }

  /** ตอบภายใน 24 ชม. หลังลูกค้าทักล่าสุด (RESPONSE · ไม่ใช้ message tag) */
  async send(token: string, psid: string, out: OutMessage): Promise<string | null> {
    // รูป: Meta ดึงจากลิงก์ https ของเรา (ไม่ใช้ซ้ำ)
    const message = out.kind === 'image' ? { attachment: { type: 'image', payload: { url: out.url, is_reusable: false } } } : { text: out.text };
    const res = await call(`${this.graphBase}/me/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message }),
    });
    const j = await jsonOf(res);
    if (!res.ok) {
      const err = (j.error ?? {}) as Record<string, unknown>;
      // 10 / 2018278 = นอกช่วง 24 ชม. · 190 = token หมดอายุ/ถูกถอน
      if (err.code === 10 || err.error_subcode === 2018278) throw new ProviderError('messenger_window_closed', res.status);
      if (err.code === 190 || res.status === 401) throw new ProviderError('channel_token_invalid', res.status);
      throw new ProviderError('provider_error', res.status);
    }
    return str(j.message_id, 200);
  }

  async profileName(token: string, psid: string): Promise<string | null> {
    const res = await call(`${this.graphBase}/${encodeURIComponent(psid)}?fields=first_name,last_name`, { headers: { authorization: `Bearer ${token}` }, timeoutMs: 4_000 });
    if (!res.ok) return null;
    const j = await jsonOf(res);
    const name = [str(j.first_name, 40), str(j.last_name, 40)].filter(Boolean).join(' ');
    return name || null;
  }

  async image(url: URL): Promise<Response> {
    const res = await call(url.toString(), {});
    if (!res.ok) throw new ProviderError('content_unavailable', res.status);
    return res;
  }
}

/** Azure AI Translator v3 · ส่งไปแค่ตัวข้อความ */
export class TranslatorClient {
  constructor(
    private readonly endpoint: string,
    private readonly key: string,
    private readonly region: string | undefined,
  ) {}

  async translate(text: string, to: 'en' | 'th', from?: 'th'): Promise<{ text: string; detected: string | null }> {
    const q = new URLSearchParams({ 'api-version': '3.0', to });
    if (from) q.set('from', from);
    const headers: Record<string, string> = { 'Ocp-Apim-Subscription-Key': this.key, 'content-type': 'application/json' };
    if (this.region) headers['Ocp-Apim-Subscription-Region'] = this.region;
    const res = await call(`${this.endpoint}/translate?${q}`, { method: 'POST', headers, body: JSON.stringify([{ text }]) });
    // 403 ของ F0 = โควตาฟรีของทั้งระบบเดือนนี้หมด (ไม่คิดเงินต่อ)
    if (res.status === 403 || res.status === 429) throw new ProviderError('translate_unavailable', res.status);
    if (!res.ok) throw new ProviderError('translate_unavailable', res.status);
    const j = (await res.json().catch(() => null)) as Array<{ translations?: Array<{ text?: unknown }>; detectedLanguage?: { language?: unknown } }> | null;
    const out = j?.[0]?.translations?.[0]?.text;
    if (typeof out !== 'string' || !out) throw new ProviderError('translate_unavailable', res.status);
    const det = j?.[0]?.detectedLanguage?.language;
    return { text: out.slice(0, 5000), detected: typeof det === 'string' ? det.slice(0, 10) : null };
  }
}
