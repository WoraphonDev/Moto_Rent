import { describe, expect, it } from 'vitest';
import { cancelCharge, closeNeedsReason, expectedCash, fleetResult, missingSlots, USAGE_FEE_PER_RELEASE, usageTotal } from '../src/index.ts';

const released = new Date('2026-12-14T09:00:00+07:00');
const after = (min: number) => new Date(released.getTime() + min * 60_000);

describe('ค่าบริการ', () => {
  it('คันละ 6 บาท', () => {
    expect(USAGE_FEE_PER_RELEASE).toBe(600);
  });
  it('ยังไม่ปล่อย = ไม่คิด', () => {
    expect(cancelCharge(null, after(60))).toBe('not_released');
  });
  it('ยกเลิกภายใน 15 นาที = ไม่คิด (ครบ 15 นาทีพอดียังไม่คิด)', () => {
    expect(cancelCharge(released, after(6))).toBe('within_grace');
    expect(cancelCharge(released, after(15))).toBe('within_grace');
  });
  it('เลย 15 นาที = คิด', () => {
    expect(cancelCharge(released, after(16))).toBe('charged');
  });
  it('ยอดเดือน = ปล่อย − ยกเลิกคืน', () => {
    expect(usageTotal([{ amount: 600 }, { amount: 600 }, { amount: -600 }])).toBe(600);
  });
});

describe('รูปก่อนปล่อยรถ', () => {
  it('ขาดมุมไหนบอกมุมนั้น', () => {
    expect(missingSlots(['front', 'left', 'damage', 'front'])).toEqual(['right', 'back', 'odometer']);
  });
  it('ครบ 5 มุม = ไม่ขาด', () => {
    expect(missingSlots(['front', 'right', 'left', 'back', 'odometer', 'damage'])).toEqual([]);
  });
});

describe('ปิดยอดกะ', () => {
  it('ตัวอย่างใน mock: ควรมี 4,350 บาท', () => {
    // เงินทอน 1,000 + เงินสดรับ (500+700+750+250+500+400 = 3,100) + มัดจำรับ 2,000 − มัดจำคืน 2,000 + ค่าเสียหายรับ 250 = 4,350
    expect(expectedCash({ openingFloat: 100_000, cashPayments: 335_000, depositsIn: 200_000, depositsOut: 200_000 })).toBe(435_000);
  });
  it('คืนเงินลูกค้าเป็นเงินสด (Q9) หักออกจากเงินที่ควรมี', () => {
    expect(expectedCash({ openingFloat: 100_000, cashPayments: 335_000, depositsIn: 0, depositsOut: 0, refundsOut: 70_000 })).toBe(365_000);
  });
  it('ยอดไม่ตรงต้องมีเหตุผล', () => {
    expect(closeNeedsReason(435_000, 425_000)).toBe(true);
    expect(closeNeedsReason(435_000, 435_000)).toBe(false);
  });
});

describe('นับรถ', () => {
  it('ไม่เจอ ไม่มีสัญญา ไม่ได้ซ่อม = หาย', () => {
    expect(fleetResult(false, false, 'available')).toBe('missing');
  });
  it('ไม่เจอแต่มีสัญญา = ออกไปแล้ว', () => {
    expect(fleetResult(false, true, 'available')).toBe('out');
  });
  it('ไม่เจอ ตั้งเป็นซ่อม = ข้าม', () => {
    expect(fleetResult(false, false, 'maintenance')).toBe('maintenance');
  });
  it('เจอในลานแต่สัญญายังเปิด = ลืมกดรับคืน', () => {
    expect(fleetResult(true, true, 'available')).toBe('seen_but_rented');
  });
  it('เจอ = อยู่', () => {
    expect(fleetResult(true, false, 'available')).toBe('seen');
  });
});
