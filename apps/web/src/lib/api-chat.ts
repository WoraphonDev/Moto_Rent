import { api } from './api';
import { uploadForm } from './api-p1';

/** ADR 0003 · กล่องแชตรวม (LINE OA + Messenger) + แปลภาษา */
export type ChatProvider = 'line' | 'messenger';
export type QuotaLevel = 'ok' | 'warn' | 'full';

export interface ChatSummary {
  unread: number;
  waiting: number;
  channels: Partial<Record<ChatProvider, 'active' | 'disabled'>>;
  line: { used: number; quota: number; level: QuotaLevel; month: string };
  translate: { available: boolean; configured: boolean; used: number; cap: number; level: QuotaLevel };
}

export interface ConversationRow {
  id: string;
  provider: ChatProvider;
  displayName: string | null;
  status: 'open' | 'done';
  unread: number;
  lastMessageAt: string;
  lastInboundAt: string | null;
  preview: string | null;
  lastDirection: 'in' | 'out' | 'auto' | null;
  customer: { id: string; fullName: string | null } | null;
  rental: { id: string; status: string | null } | null;
  assignedTo: { id: string; displayName: string | null } | null;
  disputeOpen: boolean;
  langOverride: 'thai' | 'foreign' | null;
}

export interface ChatMessage {
  id: string;
  direction: 'in' | 'out' | 'auto';
  kind: 'text' | 'image' | 'sticker' | 'other';
  body: string;
  hasContent: boolean;
  lang: 'th' | 'en' | null;
  originalText: string | null;
  translatedText: string | null;
  sentBy: string | null;
  via: 'reply' | 'push' | 'send' | null;
  status: 'received' | 'sending' | 'sent' | 'failed';
  errorCode: string | null;
  createdAt: string;
}

export interface ConversationDetail {
  conversation: {
    id: string;
    provider: ChatProvider;
    displayName: string | null;
    status: 'open' | 'done';
    unread: number;
    langOverride: 'thai' | 'foreign' | null;
    foreign: boolean;
    disputeOpen: boolean;
    disputeClosedAt: string | null;
    assignedTo: string | null;
    lastInboundAt: string | null;
    freeReplyUntil: string | null;
    messengerWindowUntil: string | null;
    canSend: boolean;
    customer: { id: string; fullName: string; kind: string; phone: string | null } | null;
    rental: { id: string; status: string; dueAt: string } | null;
  };
  channel: { status: string; displayName: string | null; lastError: string | null };
  translate: { available: boolean; autoIncoming: boolean };
  messages: ChatMessage[];
  hasMore: boolean;
}

export interface DraftResult {
  translated: string | null;
  defaultSend: 'th' | 'en';
  reason: string | null;
  cached?: boolean;
}

export interface ChatSettings {
  translateEnabled: boolean;
  autoTranslateIncoming: boolean;
  translateMonthlyCap: number;
  lineMonthlyQuota: number;
  lineQuotaWarn: boolean;
  autoReplyEnabled: boolean;
  autoReplyText: string;
  translatorConfigured: boolean;
}

export interface ChatConnection {
  provider: ChatProvider;
  status: 'active' | 'disabled';
  displayName: string | null;
  externalId: string | null;
  secretLast4: string;
  tokenLast4: string;
  webhookUrl: string;
  verifyToken: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  updatedAt: string;
  webhookAutoSet?: boolean;
}

export const CHANNEL_NAME: Record<ChatProvider, string> = { line: 'LINE', messenger: 'Messenger' };

export interface QuickReply {
  key: 'bill' | 'return' | 'location' | 'prices';
  label: string;
  text: string;
}

export const chatApi = {
  summary: () => api.get<ChatSummary>('/v1/chat/summary').then((r) => r.data),
  list: (filter: string, q: string) => api.get<{ rows: ConversationRow[]; nextBefore: string | null }>(`/v1/chat/conversations?filter=${encodeURIComponent(filter)}${q ? `&q=${encodeURIComponent(q)}` : ''}`).then((r) => r.data),
  detail: (id: string) => api.get<ConversationDetail>(`/v1/chat/conversations/${id}`).then((r) => r.data),
  read: (id: string) => api.post(`/v1/chat/conversations/${id}/read`),
  update: (id: string, patch: Record<string, unknown>) => api.patch(`/v1/chat/conversations/${id}`, patch),
  send: (id: string, body: { clientId: string; text: string; lang: 'th' | 'en'; originalText?: string }) => api.post<ChatMessage>(`/v1/chat/conversations/${id}/messages`, body).then((r) => r.data),
  /** ร้านส่งรูป (ย่อแล้ว JPEG ≤ 1 MB) · clientId เดิม = ไม่ส่งซ้ำ */
  sendImage: (id: string, file: Blob, clientId: string) => {
    const form = new FormData();
    form.append('clientId', clientId);
    form.append('file', file, 'photo.jpg');
    return uploadForm<ChatMessage>(`/v1/chat/conversations/${id}/images`, form);
  },
  /** ปุ่มด่วนในช่องพิมพ์ · ข้อความที่ระบบเติมไว้ให้ (ภาษาตามลูกค้า) */
  quick: (id: string) => api.get<{ lang: 'th' | 'en'; items: QuickReply[] }>(`/v1/chat/conversations/${id}/quick`).then((r) => r.data),
  draft: (conversationId: string, text: string) => api.post<DraftResult>('/v1/chat/translate/draft', { conversationId, text }).then((r) => r.data),
  translateMessage: (id: string) => api.post<{ id: string; translatedText: string }>(`/v1/chat/messages/${id}/translate`).then((r) => r.data),
  settings: () => api.get<ChatSettings>('/v1/chat/settings').then((r) => r.data),
  saveSettings: (s: Omit<ChatSettings, 'translatorConfigured'>) => api.put<ChatSettings>('/v1/chat/settings', s).then((r) => r.data),
  connections: () => api.get<{ rows: ChatConnection[] }>('/v1/chat/connections').then((r) => r.data.rows),
  connect: (p: ChatProvider, body: { secret: string; token: string }) => api.put<ChatConnection>(`/v1/chat/connections/${p}`, body).then((r) => r.data),
  test: (p: ChatProvider) => api.post<{ ok: boolean; error?: string; lineQuota?: { limit: number | null; used: number | null } }>(`/v1/chat/connections/${p}/test`).then((r) => r.data),
  disconnect: (p: ChatProvider) => api.delete(`/v1/chat/connections/${p}`),
};

/** ข้อความลงท้ายบอกสถานะส่งของข้อความขาออก */
export const SEND_ERROR: Record<string, string> = {
  line_quota_full: 'ไม่ได้ส่ง · โควตา LINE เดือนนี้หมด ตอบฟรีในแอป LINE OA แทน',
  messenger_window_closed: 'ไม่ได้ส่ง · เกิน 24 ชม. หลังลูกค้าทักล่าสุด',
  channel_token_invalid: 'ไม่ได้ส่ง · รหัสเชื่อมต่อใช้ไม่ได้แล้ว ให้เจ้าของเชื่อมใหม่',
  provider_timeout: 'ไม่แน่ใจว่าส่งถึงไหม (ผู้ให้บริการตอบช้า) · ตรวจในแอปก่อนส่งซ้ำ',
  provider_unreachable: 'ไม่ได้ส่ง · ติดต่อผู้ให้บริการไม่ได้ ลองใหม่',
  provider_error: 'ไม่ได้ส่ง · ผู้ให้บริการปฏิเสธ ลองใหม่',
};

/** เหตุที่ไม่มีร่างอังกฤษ (ยังส่งไทยได้เสมอ) */
export const DRAFT_REASON: Record<string, string> = {
  disabled: 'ปิดการแปลไว้ในตั้งค่า',
  already_english: 'พิมพ์เป็นภาษาอังกฤษอยู่แล้ว · ไม่ต้องแปล',
  no_thai: 'ไม่มีคำภาษาไทยให้แปล · ส่งตามที่พิมพ์',
  empty: 'พิมพ์ภาษาไทย ระบบจะร่างภาษาอังกฤษให้',
  quota_full: 'โควตาแปลเดือนนี้หมด · ส่งไทยได้',
  too_long: 'ข้อความยาวเกินจะแปล (1,000 ตัวอักษร)',
  translate_unavailable: 'ระบบแปลไม่ตอบ · ส่งไทยได้ หรือลองใหม่',
  translate_unconfigured: 'ยังไม่ได้เปิดบริการแปล',
  translate_quota_full: 'โควตาแปลเดือนนี้หมด · ส่งไทยได้',
  translate_disabled: 'ปิดการแปลไว้ในตั้งค่า',
};
