import { describe, expect, it } from 'vitest';
import { billLabelEn, chatQuickReplies, quickMoney, type QuickInput } from '../src/index.ts';

const base: QuickInput = {
  lang: 'en',
  shopName: 'Koh Tao Rentals',
  timezone: 'Asia/Bangkok',
  shopAddress: null,
  mapUrl: null,
  rental: null,
  bill: null,
  prices: [],
};
const keys = (i: QuickInput) => chatQuickReplies(i).map((q) => q.key);

describe('chatQuickReplies', () => {
  it('ไม่มีข้อมูลอะไร = ไม่มีปุ่ม (ไม่โชว์ปุ่มที่กดแล้วว่าง)', () => {
    expect(chatQuickReplies(base)).toEqual([]);
  });

  it('ตำแหน่งร้าน: มีที่อยู่หรือลิงก์แผนที่อย่างใดอย่างหนึ่งก็ขึ้น', () => {
    const q = chatQuickReplies({ ...base, mapUrl: 'https://maps.app.goo.gl/abc' });
    expect(q).toEqual([{ key: 'location', label: 'ตำแหน่งร้าน', text: 'Koh Tao Rentals location\nhttps://maps.app.goo.gl/abc' }]);
    expect(chatQuickReplies({ ...base, lang: 'th', shopAddress: '12 หาดทรายรี' })[0]!.text).toBe('ที่ตั้งร้าน Koh Tao Rentals\n12 หาดทรายรี');
  });

  it('ยอดบิล: ค้างชำระ / จ่ายครบ · ภาษาตามลูกค้า', () => {
    const bill = { lines: [{ label: 'Honda Click 2 days', amount: 50000 }, { label: 'Fuel', amount: 10000 }], total: 60000, paid: 20000, refunded: 0 };
    const en = chatQuickReplies({ ...base, bill })[0]!;
    expect(en.key).toBe('bill');
    expect(en.text).toBe('Your bill from Koh Tao Rentals\n• Honda Click 2 days  THB 500\n• Fuel  THB 100\nTotal THB 600\nPaid THB 200\nBalance due THB 400 · you can pay at the shop.');
    const th = chatQuickReplies({ ...base, lang: 'th', bill: { ...bill, paid: 60000 } })[0]!;
    expect(th.text).toContain('รวม ฿600');
    expect(th.text).toContain('ชำระครบแล้ว');
    expect(th.text).not.toContain('ค้างชำระ');
  });

  it('บิลไม่มีรายการ = ไม่มีปุ่ม · รายการยาวเกิน 12 สรุปท้าย', () => {
    expect(keys({ ...base, bill: { lines: [], total: 0, paid: 0, refunded: 0 } })).toEqual([]);
    const lines = Array.from({ length: 15 }, (_, i) => ({ label: `Item ${i}`, amount: 100 }));
    expect(chatQuickReplies({ ...base, bill: { lines, total: 1500, paid: 0, refunded: 0 } })[0]!.text).toContain('• and 3 more');
  });

  it('แจ้งเวลาคืน: เฉพาะสัญญาที่ยังเช่าอยู่ · เวลาตามเขตเวลาร้าน', () => {
    const rental = { status: 'active', vehicles: ['Honda Click C-07'], dueAt: new Date('2026-11-28T03:00:00Z'), returnedAt: null };
    const q = chatQuickReplies({ ...base, rental }).find((x) => x.key === 'return')!;
    expect(q.text).toMatch(/^Reminder from Koh Tao Rentals: please return Honda Click C-07 by .*10:00/);
    expect(keys({ ...base, rental: { ...rental, status: 'closed', returnedAt: new Date() } })).not.toContain('return');
  });

  it('รถว่าง + ราคา: เฉพาะแชตที่ยังไม่ผูกสัญญา และเฉพาะรุ่นที่ว่าง', () => {
    const prices = [
      { name: 'Honda Click', pricePerDay: 25000, available: 3 },
      { name: 'ATV', pricePerDay: 120000, available: 0 },
    ];
    const q = chatQuickReplies({ ...base, prices })[0]!;
    expect(q.text).toBe('Available now at Koh Tao Rentals\n• Honda Click  THB 250/day\nReply here to book, or come by the shop.');
    expect(keys({ ...base, prices, rental: { status: 'active', vehicles: [], dueAt: new Date(), returnedAt: null } })).not.toContain('prices');
  });

  it('ชื่อร้าน/รายการยาวหรือมีขึ้นบรรทัด ถูกตัดเป็นบรรทัดเดียว', () => {
    const q = chatQuickReplies({ ...base, shopName: 'A\nB', mapUrl: 'https://maps.apple.com/?q=x' })[0]!;
    expect(q.text.split('\n')[0]).toBe('A B location');
  });
});

describe('quickMoney', () => {
  it('สตางค์ → บาท', () => {
    expect(quickMoney(125050, 'th')).toBe('฿1,250.5');
    expect(quickMoney(100000, 'en')).toBe('THB 1,000');
  });
});

describe('billLabelEn', () => {
  it('หน่วยไทยของระบบเป็นอังกฤษ · ยังมีไทย = ชื่อตามชนิด', () => {
    expect(billLabelEn('Honda Click C-01 · 2 วัน', 'rental')).toBe('Honda Click C-01 · 2 days');
    expect(billLabelEn('ต่อ 1 วัน', 'extension')).toBe('Extension');
    expect(billLabelEn('คืนช้า 3 ชม.', 'late_fee')).toBe('Late return fee');
    expect(billLabelEn('ค่าน้ำมัน', 'fuel')).toBe('Fuel');
    expect(billLabelEn('Helmet x2', 'gear')).toBe('Helmet x2');
    expect(billLabelEn('อะไรสักอย่าง')).toBe('Item');
  });
});
