// หน้าตาใหม่ ช่วง 2a: เงื่อนไขจากที่พักคู่ค้า · มัดจำคนไทย · ทริป · เลขเอกสาร/เบอร์
import { describe, expect, it } from 'vitest';
import {
  allowedDepositMethods,
  defaultTerms,
  defaultTermsForStay,
  groupTrips,
  isReturning,
  isRiskyTerms,
  isRiskyTermsForStay,
  legacyPartner,
  maskDocNo,
  normalizeDocNo,
  normalizePhone,
} from '../src/index.ts';

const both = { payLater: true, noDeposit: true };
describe('เงื่อนไขเช่าจากที่พักคู่ค้า', () => {
  it('คู่ค้าที่ตั้งทั้งสองข้อ = จ่ายภายหลัง ไม่มัดจำ', () => {
    expect(defaultTermsForStay(both, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'at_checkout', depositMethod: 'none', depositAmount: null });
  });
  it('คู่ค้าจ่ายภายหลังได้แต่ต้องมัดจำ', () => {
    expect(defaultTermsForStay({ payLater: true, noDeposit: false }, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'at_checkout', depositMethod: 'cash', depositAmount: 100_000 });
  });
  it('คู่ค้าไม่ต้องมัดจำแต่จ่ายเลย', () => {
    expect(defaultTermsForStay({ payLater: false, noDeposit: true }, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'pay_now', depositMethod: 'none', depositAmount: null });
  });
  it('ไม่ใช่คู่ค้า (มีเลขห้องก็ไม่นับ) = จ่ายเลย + มัดจำตามร้าน', () => {
    expect(defaultTermsForStay(null, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'pay_now', depositMethod: 'cash', depositAmount: 100_000 });
    expect(defaultTermsForStay(null, { depositNonGuest: null })).toEqual({ paymentMode: 'pay_now', depositMethod: 'none', depositAmount: null });
  });
  it('เสี่ยง = จ่ายภายหลัง + ไม่มัดจำ โดยที่พักไม่ได้สิทธิ์ทั้งสองข้อ', () => {
    const t = { paymentMode: 'at_checkout', depositMethod: 'none' } as const;
    expect(isRiskyTermsForStay(null, t)).toBe(true);
    expect(isRiskyTermsForStay({ payLater: true, noDeposit: false }, t)).toBe(true);
    expect(isRiskyTermsForStay({ payLater: false, noDeposit: true }, t)).toBe(true);
    expect(isRiskyTermsForStay(both, t)).toBe(false);
    expect(isRiskyTermsForStay(null, { paymentMode: 'pay_now', depositMethod: 'none' })).toBe(false);
    expect(isRiskyTermsForStay(null, { paymentMode: 'at_checkout', depositMethod: 'cash' })).toBe(false);
  });
  it('กฎเดิม (เลขห้อง) ให้ผลเท่ากับคู่ค้าที่ตั้งทั้งสองข้อ · เครื่องรุ่นเก่ายังได้ผลเดิม', () => {
    for (const room of ['305', null, '  ']) {
      const c = { hotelRoom: room };
      expect(defaultTermsForStay(legacyPartner(c), { depositNonGuest: 50_000 })).toEqual(defaultTerms(c, { depositNonGuest: 50_000 }));
      for (const paymentMode of ['at_checkout', 'pay_now'] as const)
        for (const depositMethod of ['passport', 'cash', 'none'] as const)
          expect(isRiskyTermsForStay(legacyPartner(c), { paymentMode, depositMethod })).toBe(isRiskyTerms(c, { paymentMode, depositMethod }));
    }
  });
  it('คนไทยมัดจำได้แค่เงินสดหรือไม่มัดจำ (ไม่ยึดบัตรประชาชน/พาสปอร์ต)', () => {
    expect(allowedDepositMethods('thai')).toEqual(['cash', 'none']);
    expect(allowedDepositMethods('foreign')).toEqual(['passport', 'cash', 'none']);
  });
});

describe('ลูกค้า: เลขเอกสาร เบอร์ ทริป', () => {
  it('เลขเอกสารเทียบกันได้ไม่สนช่องว่าง/ขีด/ตัวเล็ก · แสดงแค่ 4 ตัวท้าย', () => {
    expect(normalizeDocNo(' c01-234 567 ')).toBe('C01234567');
    expect(normalizeDocNo('1-2345-67890-12-3')).toBe('1234567890123');
    expect(normalizeDocNo('ab')).toBeNull();
    expect(maskDocNo('C01234567')).toBe('••••4567');
    expect(maskDocNo(null)).toBeNull();
  });
  it('เบอร์ไทยขึ้นต้น 0 = +66 · ต่างประเทศเก็บตัวเลข · สั้นเกินไม่ใช้', () => {
    expect(normalizePhone('081-234-5678')).toBe('66812345678');
    expect(normalizePhone('+66 81 234 5678')).toBe('66812345678');
    expect(normalizePhone('0049 151 2345678')).toBe('491512345678');
    expect(normalizePhone('1234')).toBeNull();
  });
  const d = (s: string) => new Date(`${s}T10:00:00Z`);
  it('ห่างไม่เกิน 7 วัน = ทริปเดียว · เกิน = ทริปใหม่', () => {
    const trips = groupTrips([
      { id: 'b', startAt: d('2026-02-06'), endAt: d('2026-02-08') },
      { id: 'a', startAt: d('2026-02-01'), endAt: d('2026-02-04') },
      { id: 'c', startAt: d('2026-02-15'), endAt: d('2026-02-16') },
      { id: 'e', startAt: d('2026-11-20'), endAt: d('2026-11-22') },
    ]);
    expect(trips.map((t) => t.rentalIds)).toEqual([['a', 'b', 'c'], ['e']]);
    expect(trips[0]!.endAt).toEqual(d('2026-02-16'));
    expect(isReturning(trips)).toBe(true);
  });
  it('ครบ 7 วันพอดียังนับทริปเดิม · 7 วัน 1 ชั่วโมง = ทริปใหม่', () => {
    const base = { id: 'a', startAt: d('2026-03-01'), endAt: d('2026-03-02') };
    expect(groupTrips([base, { id: 'b', startAt: d('2026-03-09'), endAt: d('2026-03-10') }])).toHaveLength(1);
    expect(groupTrips([base, { id: 'b', startAt: new Date(d('2026-03-09').getTime() + 3_600_000), endAt: d('2026-03-10') }])).toHaveLength(2);
    expect(isReturning(groupTrips([base]))).toBe(false);
    expect(groupTrips([])).toEqual([]);
  });
});
