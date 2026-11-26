import { describe, expect, it } from 'vitest';
import {
  chargeableChars,
  composePlan,
  incomingNeedsTranslation,
  isForeignConversation,
  outgoingBody,
  textScript,
  translationBudget,
  TRANSLATE_MAX_CHARS,
} from '../src/index.ts';

describe('textScript', () => {
  it('ไทย / อังกฤษ / อ่านไม่ออก', () => {
    expect(textScript('รถว่างไหมคะ')).toBe('th');
    expect(textScript('Is the scooter available tomorrow?')).toBe('other');
    expect(textScript('Мне нужен скутер')).toBe('other');
    expect(textScript('👍')).toBe('unknown');
    expect(textScript('ok')).toBe('unknown');
    expect(textScript('500')).toBe('unknown');
  });
  it('ไทยปนรหัสรถ/ยี่ห้อ ยังเป็นไทย', () => {
    expect(textScript('คืน Honda Click C-07 ที่ร้านได้ไหม')).toBe('th');
  });
});

describe('isForeignConversation', () => {
  it('พนักงานตั้งเองชนะเสมอ', () => {
    expect(isForeignConversation({ override: 'thai', recentIncoming: ['Hello there', 'Need a bike'] })).toBe(false);
    expect(isForeignConversation({ override: 'foreign', recentIncoming: ['สวัสดีครับ'] })).toBe(true);
  });
  it('ดูจากข้อความลูกค้าล่าสุด · อีโมจิไม่นับ · ยังไม่รู้ = ไม่ใช่ต่างชาติ', () => {
    expect(isForeignConversation({ override: null, recentIncoming: ['Hello', '👍', 'How much per day?'] })).toBe(true);
    expect(isForeignConversation({ override: null, recentIncoming: ['สวัสดีค่ะ', 'Hello'] })).toBe(false);
    expect(isForeignConversation({ override: null, recentIncoming: ['👍', 'ok'] })).toBe(false);
    expect(isForeignConversation({ override: null, recentIncoming: [] })).toBe(false);
  });
  it('ใช้แค่ 5 ข้อความล่าสุด', () => {
    const old = Array(6).fill('สวัสดีครับ');
    expect(isForeignConversation({ override: null, recentIncoming: [...old, 'Hi', 'Thanks', 'See you', 'Bye bye', 'Where?'] })).toBe(true);
  });
});

describe('translationBudget', () => {
  it('ปกติ / ใกล้เต็ม 80% / เต็ม', () => {
    expect(translationBudget(0, 100, 1000)).toEqual({ allowed: true, used: 0, remaining: 1000, level: 'ok' });
    expect(translationBudget(750, 100, 1000)).toMatchObject({ allowed: true, level: 'warn' });
    expect(translationBudget(950, 100, 1000)).toMatchObject({ allowed: false, remaining: 50, level: 'warn' });
    expect(translationBudget(1000, 1, 1000)).toMatchObject({ allowed: false, remaining: 0, level: 'full' });
  });
  it('ค่าติดลบ/ขอ 0 ไม่ผ่าน', () => {
    expect(translationBudget(-5, 0, 1000)).toMatchObject({ allowed: false, used: 0 });
  });
});

describe('composePlan', () => {
  const base = { enabled: true, foreign: true, usedChars: 0 };
  it('ลูกค้าต่างชาติ + พิมพ์ไทย = ขอร่างอังกฤษ ปุ่มตั้งต้นส่งอังกฤษ', () => {
    expect(composePlan({ ...base, staffText: '  รถว่างครับ  พรุ่งนี้ 9 โมง ' })).toEqual({ translate: true, defaultSend: 'en', text: 'รถว่างครับ พรุ่งนี้ 9 โมง', chars: chargeableChars('รถว่างครับ พรุ่งนี้ 9 โมง') });
  });
  it('ลูกค้าไทย = ไม่แปล ส่งไทย', () => {
    expect(composePlan({ ...base, foreign: false, staffText: 'รถว่างครับ' })).toEqual({ translate: false, defaultSend: 'th', reason: 'not_foreign' });
  });
  it('พนักงานพิมพ์อังกฤษเอง = ไม่เสียโควตา ส่งตามที่พิมพ์', () => {
    expect(composePlan({ ...base, staffText: 'Yes, available tomorrow' })).toEqual({ translate: false, defaultSend: 'en', reason: 'already_english' });
  });
  it('ปิดแปล / โควตาเต็ม / ยาวเกิน = ส่งไทยได้ ไม่บล็อก', () => {
    expect(composePlan({ ...base, enabled: false, staffText: 'รถว่างครับ' })).toMatchObject({ translate: false, defaultSend: 'th', reason: 'disabled' });
    expect(composePlan({ ...base, usedChars: 100_000, staffText: 'รถว่างครับ' })).toMatchObject({ translate: false, defaultSend: 'th', reason: 'quota_full' });
    expect(composePlan({ ...base, staffText: 'ก'.repeat(TRANSLATE_MAX_CHARS + 1) })).toMatchObject({ translate: false, reason: 'too_long' });
    expect(composePlan({ ...base, staffText: '   ' })).toMatchObject({ translate: false, reason: 'empty' });
  });
});

describe('incomingNeedsTranslation', () => {
  it('เฉพาะข้อความที่ไม่ใช่ไทย', () => {
    expect(incomingNeedsTranslation('Can I return the bike at the pier?')).toBe(true);
    expect(incomingNeedsTranslation('คืนรถที่ท่าเรือได้ไหม')).toBe(false);
    expect(incomingNeedsTranslation('👍')).toBe(false);
  });
});

describe('outgoingBody', () => {
  it('เลือกอังกฤษ = ส่งร่าง (ที่พนักงานแก้แล้ว) และเก็บต้นฉบับไทย', () => {
    expect(outgoingBody('en', 'รถว่างครับ', ' Yes, the bike is free. ')).toEqual({ body: 'Yes, the bike is free.', lang: 'en', original: 'รถว่างครับ' });
  });
  it('เลือกไทย = ส่งไทย ไม่มีต้นฉบับ', () => {
    expect(outgoingBody('th', 'รถว่างครับ', 'Yes')).toEqual({ body: 'รถว่างครับ', lang: 'th', original: null });
  });
  it('เลือกอังกฤษแต่แปลไม่สำเร็จ / ข้อความว่าง = null', () => {
    expect(outgoingBody('en', 'รถว่างครับ', null)).toBeNull();
    expect(outgoingBody('th', '  ', null)).toBeNull();
  });
});

describe('shouldAutoReply', () => {
  const now = new Date('2026-11-27T10:00:00Z');
  it('ลูกค้าใหม่ = ตอบ · ทักต่อเนื่อง = ไม่ตอบซ้ำ · เงียบเกิน 12 ชม. = ตอบอีกครั้ง · ปิด = ไม่ตอบ', async () => {
    const { shouldAutoReply } = await import('../src/index.ts');
    expect(shouldAutoReply({ enabled: true, newConversation: true, prevInboundAt: null, now })).toBe(true);
    expect(shouldAutoReply({ enabled: true, newConversation: false, prevInboundAt: new Date('2026-11-27T09:50:00Z'), now })).toBe(false);
    expect(shouldAutoReply({ enabled: true, newConversation: false, prevInboundAt: new Date('2026-11-26T21:00:00Z'), now })).toBe(true);
    expect(shouldAutoReply({ enabled: false, newConversation: true, prevInboundAt: null, now })).toBe(false);
  });
});

// QA (เจ้ไก่ · 27 พ.ย.) · bug ที่เจอตอนทดสอบ
describe('QA regressions', () => {
  const base = { enabled: true, foreign: true, usedChars: 0 };

  it('ข้อความหลายบรรทัด (ที่อยู่/รายการ) ไม่ถูกรวมเป็นบรรทัดเดียว ทั้งส่งไทยและส่งอังกฤษ', () => {
    expect(outgoingBody('th', 'ที่อยู่:\n12 ถ.หาดทรายรี\nเกาะเต่า', null)?.body).toBe('ที่อยู่:\n12 ถ.หาดทรายรี\nเกาะเต่า');
    expect(outgoingBody('en', 'x', 'Address:\r\n12 Sairee  \n\n\n\nKoh Tao ')?.body).toBe('Address:\n12 Sairee\n\nKoh Tao');
    const plan = composePlan({ ...base, staffText: 'รถว่าง\nมารับได้เลย' });
    expect(plan).toMatchObject({ translate: true, text: 'รถว่าง\nมารับได้เลย' });
  });

  it('อีโมจิ ตัวเลข เวลา "ok" ไม่ส่งไปแปล (ไม่เสียโควตา) และปุ่มตั้งต้นส่งตามที่พิมพ์', () => {
    for (const t of ['👍', '555', 'ok', '12:30', '฿500', '๑๒๓']) {
      expect(composePlan({ ...base, staffText: t }), t).toEqual({ translate: false, defaultSend: 'th', reason: 'no_thai' });
    }
  });

  it('ไทยปนชื่อรุ่นอังกฤษยังแปลตามเดิม', () => {
    expect(composePlan({ ...base, staffText: 'รถ Honda Click 125 ว่าง' }).translate).toBe(true);
  });

  it('เลขไทยและ ฿ ไม่นับเป็นตัวอักษรไทย', () => {
    expect(textScript('๑๒๓')).toBe('unknown');
    expect(textScript('฿฿฿')).toBe('unknown');
  });

  it('ยอดใช้อ่านไม่ได้ = เต็ม (แถบโควตาตรงกับที่แปลไม่ได้) · จำนวนตัวอักษรต้องเป็นจำนวนเต็ม', () => {
    expect(translationBudget(Number.NaN, 10, 1000)).toEqual({ allowed: false, used: 1000, remaining: 0, level: 'full' });
    expect(translationBudget(Number.POSITIVE_INFINITY, 10, 1000).level).toBe('full');
    expect(translationBudget(0, 10.5, 1000).allowed).toBe(false);
  });
});
