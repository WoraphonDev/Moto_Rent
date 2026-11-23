import { describe, expect, it } from 'vitest';
import { changedFromDefault, defaultTerms, isHotelGuest, isRiskyTerms } from '../src/index.ts';

describe('Q2-A ค่าเริ่มต้นการจ่าย/มัดจำตามประเภทลูกค้า', () => {
  it('แขกโรงแรม: จ่ายตอนเช็คเอาท์ ไม่มัดจำ', () => {
    expect(defaultTerms({ hotelRoom: '305' }, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'at_checkout', depositMethod: 'none', depositAmount: null });
  });
  it('คนนอก: จ่ายเลย + มัดจำเงินสดตามร้าน', () => {
    expect(defaultTerms({ hotelRoom: null }, { depositNonGuest: 100_000 })).toEqual({ paymentMode: 'pay_now', depositMethod: 'cash', depositAmount: 100_000 });
  });
  it('คนนอก แต่ร้านไม่ได้ตั้งมัดจำ: จ่ายเลย ไม่มัดจำ', () => {
    expect(defaultTerms({ hotelRoom: '  ' }, { depositNonGuest: null })).toEqual({ paymentMode: 'pay_now', depositMethod: 'none', depositAmount: null });
    expect(defaultTerms({ hotelRoom: undefined }, { depositNonGuest: 0 })).toMatchObject({ depositMethod: 'none' });
  });
  it('ห้องว่าง/ช่องว่าง ไม่นับเป็นแขก', () => {
    expect(isHotelGuest({ hotelRoom: '' })).toBe(false);
    expect(isHotelGuest({ hotelRoom: ' 12 ' })).toBe(true);
  });
  it('เสี่ยง = คนนอก + ไม่มัดจำ + จ่ายทีหลัง เท่านั้น', () => {
    expect(isRiskyTerms({ hotelRoom: null }, { paymentMode: 'at_checkout', depositMethod: 'none' })).toBe(true);
    expect(isRiskyTerms({ hotelRoom: null }, { paymentMode: 'pay_now', depositMethod: 'none' })).toBe(false);
    expect(isRiskyTerms({ hotelRoom: null }, { paymentMode: 'at_checkout', depositMethod: 'passport' })).toBe(false);
    expect(isRiskyTerms({ hotelRoom: '305' }, { paymentMode: 'at_checkout', depositMethod: 'none' })).toBe(false);
  });
  it('บอกได้ว่าเปลี่ยนจากค่าเริ่มต้นช่องไหน', () => {
    const def = defaultTerms({ hotelRoom: null }, { depositNonGuest: 100_000 });
    expect(changedFromDefault(def, { paymentMode: 'at_checkout', depositMethod: 'cash' })).toEqual({ payment: true, deposit: false });
  });
});
