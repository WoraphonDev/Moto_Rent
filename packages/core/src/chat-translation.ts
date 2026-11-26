/**
 * แชตรวม · แปลภาษา (ADR 0003 ส่วนแปลภาษา) · ฟังก์ชันล้วน ไม่เรียกบริการภายนอก
 * - ลูกค้าต่างชาติ: พนักงานพิมพ์ไทย → ระบบร่างอังกฤษให้ → พนักงานเลือกส่งไทยหรืออังกฤษเอง
 * - ข้อความลูกค้าที่ไม่ใช่ไทย → แสดงคำแปลไทยใต้ข้อความ (กดปุ่ม "แปล" หรืออัตโนมัติตามตั้งค่า)
 * - นับตัวอักษรแบบ code point ตามที่บริการแปลคิด · โควตาต่อร้านต่อเดือน เตือน 80% เต็มแล้วหยุดแปล (ส่งไทยได้เสมอ)
 */

export type TextScript = 'th' | 'other' | 'unknown';
export type SendLang = 'th' | 'en';
export type LangOverride = 'thai' | 'foreign' | null;

/** โควตาตั้งต้นต่อร้านต่อเดือน (ตัวอักษร) · ทั้งระบบใช้ free tier ร่วมกัน ดู ADR 0003 */
export const TRANSLATE_MONTHLY_CAP_DEFAULT = 100_000;
/** ข้อความเดียวยาวสุดที่ส่งไปแปล */
export const TRANSLATE_MAX_CHARS = 1_000;
export const TRANSLATE_WARN_RATIO = 0.8;

// ตัวอักษร/สระ/วรรณยุกต์ไทยเท่านั้น · ไม่นับเลขไทย (๐-๙) ฿ และเครื่องหมาย ๏ ๚ ๛ (QA: '๑๒๓' เคยถูกนับเป็นไทย)
const THAI = /[ก-ฺเ-๎]/u;
const LETTER = /\p{L}/u;
const MIN_LETTERS = 3;

/** จำนวนตัวอักษรที่บริการแปลคิดเงิน (code point รวมช่องว่าง) */
export function chargeableChars(text: string): number {
  return [...text].length;
}

/**
 * ข้อความที่ส่งแปล/ส่งลูกค้า และใช้ทำ cache key: ตัดช่องว่างหัวท้าย + ยุบช่องว่างซ้ำในบรรทัด
 * เก็บการขึ้นบรรทัดไว้ (ที่อยู่ รายการ) · บรรทัดว่างติดกันเกิน 1 บรรทัดยุบเหลือ 1
 */
export function normalizeForTranslation(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** ดูว่าเขียนด้วยอักษรไทยหรือไม่ · ตัวอักษรน้อยเกินไป (อีโมจิ ตัวเลข "ok") = unknown */
export function textScript(text: string): TextScript {
  let thai = 0;
  let letters = 0;
  for (const ch of text) {
    if (THAI.test(ch)) { thai++; letters++; } else if (LETTER.test(ch)) letters++;
  }
  if (letters < MIN_LETTERS) return 'unknown';
  if (thai / letters >= 0.5) return 'th';
  if (thai / letters < 0.2) return 'other';
  return 'unknown';
}

/**
 * แชตนี้เป็นลูกค้าต่างชาติไหม · พนักงานตั้งเองได้ (override ชนะเสมอ)
 * ไม่งั้นดูข้อความลูกค้าล่าสุด 5 ข้อความที่อ่านออก: ส่วนใหญ่ไม่ใช่ไทย = ต่างชาติ · ยังไม่รู้ = ไม่ใช่
 */
export function isForeignConversation(input: { override: LangOverride; recentIncoming: readonly string[] }): boolean {
  if (input.override === 'foreign') return true;
  if (input.override === 'thai') return false;
  const known = input.recentIncoming.map(textScript).filter((s) => s !== 'unknown').slice(-5);
  if (known.length === 0) return false;
  const other = known.filter((s) => s === 'other').length;
  return other * 2 > known.length;
}

export interface TranslationBudget {
  allowed: boolean;
  used: number;
  remaining: number;
  level: 'ok' | 'warn' | 'full';
}

/** ร้านแปลข้อความนี้ได้ไหม · level ใช้แสดงแถบโควตา (เหลือง 80% · แดงเต็ม) */
export function translationBudget(used: number, requestChars: number, cap = TRANSLATE_MONTHLY_CAP_DEFAULT): TranslationBudget {
  // ยอดใช้อ่านไม่ได้ (NaN/Infinity) = ถือว่าเต็ม · แถบโควตาต้องตรงกับที่แปลไม่ได้
  const safeUsed = Number.isFinite(used) ? Math.max(0, Math.floor(used)) : cap;
  const remaining = Math.max(0, cap - safeUsed);
  const allowed = Number.isInteger(requestChars) && requestChars > 0 && requestChars <= remaining;
  const after = safeUsed + (allowed ? requestChars : 0);
  const level = remaining === 0 ? 'full' : after >= cap * TRANSLATE_WARN_RATIO ? 'warn' : 'ok';
  return { allowed, used: safeUsed, remaining, level };
}

export type DraftSkipReason = 'not_foreign' | 'disabled' | 'empty' | 'already_english' | 'no_thai' | 'too_long' | 'quota_full';

export type ComposePlan =
  | { translate: true; defaultSend: 'en'; text: string; chars: number }
  | { translate: false; defaultSend: SendLang; reason: DraftSkipReason };

/**
 * ตอนพนักงานพิมพ์ · ควรขอร่างอังกฤษไหม และปุ่มส่งตั้งต้นเป็นภาษาอะไร
 * แชตต่างชาติ + พิมพ์ไทย = ขอร่างอังกฤษ ปุ่มตั้งต้น "ส่งอังกฤษ" · พนักงานกด "ส่งไทย" แทนได้เสมอ
 * แปลไม่ได้ (ปิด/โควตาเต็ม/ยาวเกิน) = ส่งไทยอย่างเดียว ไม่บล็อกการตอบลูกค้า
 */
export function composePlan(input: { enabled: boolean; foreign: boolean; staffText: string; usedChars: number; cap?: number }): ComposePlan {
  const text = normalizeForTranslation(input.staffText);
  if (!input.foreign) return { translate: false, defaultSend: 'th', reason: 'not_foreign' };
  if (!text) return { translate: false, defaultSend: 'th', reason: 'empty' };
  const script = textScript(text);
  if (script === 'other') return { translate: false, defaultSend: 'en', reason: 'already_english' };
  // อีโมจิ ตัวเลข เวลา "ok" = ไม่มีภาษาไทยให้แปล · ส่งตามที่พิมพ์ ไม่เสียโควตา
  // (ไทยปนชื่อรุ่นอังกฤษ เช่น "รถ Honda Click ว่าง" ยังแปลตามเดิม)
  if (script !== 'th' && [...text].filter((ch) => THAI.test(ch)).length < 2) return { translate: false, defaultSend: 'th', reason: 'no_thai' };
  if (!input.enabled) return { translate: false, defaultSend: 'th', reason: 'disabled' };
  const chars = chargeableChars(text);
  if (chars > TRANSLATE_MAX_CHARS) return { translate: false, defaultSend: 'th', reason: 'too_long' };
  if (!translationBudget(input.usedChars, chars, input.cap).allowed) return { translate: false, defaultSend: 'th', reason: 'quota_full' };
  return { translate: true, defaultSend: 'en', text, chars };
}

/** ข้อความลูกค้าควรมีปุ่ม/คำแปลไทยไหม */
export function incomingNeedsTranslation(text: string): boolean {
  return textScript(text) === 'other' && chargeableChars(normalizeForTranslation(text)) <= TRANSLATE_MAX_CHARS;
}

/**
 * ข้อความที่จะส่งจริงตามที่พนักงานเลือก · ร่างอังกฤษที่พนักงานแก้แล้วใช้ตามที่แก้
 * เลือก en แต่ไม่มีร่าง (แปลไม่สำเร็จ) = null → หน้าเว็บต้องให้เลือกส่งไทย
 */
export function outgoingBody(choice: SendLang, thaiText: string, englishDraft: string | null): { body: string; lang: SendLang; original: string | null } | null {
  const th = normalizeForTranslation(thaiText);
  if (choice === 'th') return th ? { body: th, lang: 'th', original: null } : null;
  const en = normalizeForTranslation(englishDraft ?? '');
  if (!en) return null;
  return { body: en, lang: 'en', original: th || null };
}

/** ADR 0003 · เก็บข้อความแชต 90 วัน (ผูกสัญญาที่ยังเปิด/มีข้อพิพาท = เก็บจนปิดแล้วนับ 90 วัน) */
export const CHAT_RETENTION_DAYS = 90;
/** Messenger ตอบได้ภายในกี่ชั่วโมงหลังลูกค้าทักล่าสุด (ไม่ใช้ message tag) */
export const MESSENGER_WINDOW_HOURS = 24;
/** ส่งตอบรับอัตโนมัติอีกครั้งเมื่อลูกค้าเงียบไปนานกว่านี้ (ชั่วโมง) */
export const AUTO_REPLY_GAP_HOURS = 12;

/** ข้อความตอบรับอัตโนมัติตั้งต้น (ไทย + อังกฤษ) · บอกลูกค้าเรื่องเก็บข้อความ 3 เดือนและการแปล (PDPA) */
export const CHAT_AUTO_REPLY_DEFAULT =
  'ได้รับข้อความแล้ว พนักงานจะตอบโดยเร็วค่ะ\nWe got your message. Our staff will reply soon.\n\nข้อความเก็บไว้ 3 เดือน และอาจแปลอัตโนมัติผ่านบริการแปลภายนอก\nMessages are kept for 3 months and may be machine-translated by an external service.';

/** ควรส่งตอบรับอัตโนมัติไหม: ลูกค้าใหม่ หรือเงียบไปนานกว่า AUTO_REPLY_GAP_HOURS */
export function shouldAutoReply(input: { enabled: boolean; newConversation: boolean; prevInboundAt: Date | null; now: Date }): boolean {
  if (!input.enabled) return false;
  if (input.newConversation || !input.prevInboundAt) return true;
  return input.now.getTime() - input.prevInboundAt.getTime() >= AUTO_REPLY_GAP_HOURS * 3600_000;
}
