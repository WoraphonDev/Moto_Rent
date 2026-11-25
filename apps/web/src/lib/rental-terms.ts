/**
 * Q2-A (อนุมัติ 2026-11-23) · กฎเดียวกับ packages/core/src/rental-terms.ts (server ตัดสินจริง · หน้าเว็บใช้ตั้งค่าเริ่มต้น/เตือน)
 * แขกโรงแรม: จ่ายตอนเช็คเอาท์ · ไม่มัดจำ · คนนอก: จ่ายเลย · มัดจำเงินสดตามที่ร้านตั้ง (ไม่ได้ตั้ง = ไม่มัดจำ)
 * คนนอก + ไม่มัดจำ + จ่ายทีหลัง = รายการเสี่ยง (ขึ้นหน้าภาพรวมร้าน)
 */
export type PaymentMode = 'at_checkout' | 'pay_now';
export type DepositMethod = 'passport' | 'cash' | 'none';

export const isHotelGuest = (c: { hotelRoom: string | null | undefined }) => !!c.hotelRoom && c.hotelRoom.trim().length > 0;

export function defaultTerms(c: { hotelRoom: string | null | undefined }, depositNonGuest: number | null | undefined) {
  if (isHotelGuest(c)) return { paymentMode: 'at_checkout' as PaymentMode, depositMethod: 'none' as DepositMethod, depositAmount: null as number | null };
  return depositNonGuest && depositNonGuest > 0
    ? { paymentMode: 'pay_now' as PaymentMode, depositMethod: 'cash' as DepositMethod, depositAmount: depositNonGuest as number | null }
    : { paymentMode: 'pay_now' as PaymentMode, depositMethod: 'none' as DepositMethod, depositAmount: null as number | null };
}

export const isRiskyTerms = (c: { hotelRoom: string | null | undefined }, t: { paymentMode: PaymentMode; depositMethod: DepositMethod }) =>
  !isHotelGuest(c) && t.depositMethod === 'none' && t.paymentMode === 'at_checkout';

/* ช่วง 2a/3 · กฎเดียวกับ packages/core (defaultTermsForStay / isRiskyTermsForStay / allowedDepositMethods) · server ตัดสินจริง */
export interface PartnerStay {
  payLater: boolean;
  noDeposit: boolean;
}

export function defaultTermsForStay(partner: PartnerStay | null, depositNonGuest: number | null | undefined) {
  const paymentMode: PaymentMode = partner?.payLater ? 'at_checkout' : 'pay_now';
  if (partner?.noDeposit) return { paymentMode, depositMethod: 'none' as DepositMethod, depositAmount: null as number | null };
  return depositNonGuest && depositNonGuest > 0
    ? { paymentMode, depositMethod: 'cash' as DepositMethod, depositAmount: depositNonGuest as number | null }
    : { paymentMode, depositMethod: 'none' as DepositMethod, depositAmount: null as number | null };
}

export const isRiskyTermsForStay = (partner: PartnerStay | null, t: { paymentMode: PaymentMode; depositMethod: DepositMethod }) =>
  t.paymentMode === 'at_checkout' && t.depositMethod === 'none' && !(partner?.payLater && partner?.noDeposit);

/** คนไทย: เงินสด หรือไม่มัดจำ (ไม่ยึดบัตรประชาชน) */
export const allowedDeposit = (kind: 'thai' | 'foreign', confirmed: boolean): DepositMethod[] =>
  kind === 'thai' && confirmed ? ['cash', 'none'] : ['passport', 'cash', 'none'];
