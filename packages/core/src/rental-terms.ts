import type { Minor } from './money.ts';

/**
 * Q2-A (อนุมัติ 2026-11-23) · ค่าเริ่มต้นการจ่าย/มัดจำตามประเภทลูกค้า · พนักงานเปลี่ยนได้
 * - แขกโรงแรม (มีห้อง): จ่ายตอนเช็คเอาท์ · ไม่มัดจำ
 * - คนนอก (ไม่มีห้อง): จ่ายเลย · มัดจำเงินสดตามที่ร้านตั้ง (ไม่ได้ตั้ง = ไม่มัดจำ)
 * คนนอก + ไม่มัดจำ + จ่ายทีหลัง = รายการเสี่ยง (ขึ้นหน้าภาพรวมร้าน)
 */
export type PaymentMode = 'at_checkout' | 'pay_now';
export type DepositMethod = 'passport' | 'cash' | 'none';

export interface RentalTerms {
  paymentMode: PaymentMode;
  depositMethod: DepositMethod;
  /** มัดจำเงินสดที่แนะนำ (สตางค์) · null = ไม่มี */
  depositAmount: Minor | null;
}

export function isHotelGuest(c: { hotelRoom: string | null | undefined }): boolean {
  return !!c.hotelRoom && c.hotelRoom.trim().length > 0;
}

export function defaultTerms(c: { hotelRoom: string | null | undefined }, s: { depositNonGuest: Minor | null | undefined }): RentalTerms {
  if (isHotelGuest(c)) return { paymentMode: 'at_checkout', depositMethod: 'none', depositAmount: null };
  const dep = s.depositNonGuest ?? null;
  return dep && dep > 0 ? { paymentMode: 'pay_now', depositMethod: 'cash', depositAmount: dep } : { paymentMode: 'pay_now', depositMethod: 'none', depositAmount: null };
}

/** คนนอกโรงแรม ไม่มีหลักประกัน และยังไม่จ่าย = ร้านเสี่ยงเสียเงิน */
export function isRiskyTerms(c: { hotelRoom: string | null | undefined }, t: Pick<RentalTerms, 'paymentMode' | 'depositMethod'>): boolean {
  return !isHotelGuest(c) && t.depositMethod === 'none' && t.paymentMode === 'at_checkout';
}

/** พนักงานเปลี่ยนจากค่าเริ่มต้นหรือไม่ (ใช้บอกในหน้าจอ) */
export function changedFromDefault(def: RentalTerms, t: Pick<RentalTerms, 'paymentMode' | 'depositMethod'>): { payment: boolean; deposit: boolean } {
  return { payment: def.paymentMode !== t.paymentMode, deposit: def.depositMethod !== t.depositMethod };
}
