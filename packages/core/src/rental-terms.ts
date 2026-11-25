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

/* ===================================================================================
 * หน้าตาใหม่ ช่วง 2a (เจ้าของอนุมัติ 25 พ.ย. 2569 · docs/ui-redesign/README.md "ข้อมูลที่ตกลงแล้ว")
 * เงื่อนไขเช่าตัดสินจาก "พักที่พักคู่ค้า" (ร้านตั้งเองว่าที่ไหนจ่ายภายหลังได้ / ไม่ต้องมัดจำ) ไม่ใช่การมีเลขห้อง
 * ฟังก์ชันเดิมด้านบน (hotelRoom) = กฎเดิมที่เทียบเท่าคู่ค้าที่ตั้งทั้งสองข้อ · ใช้กับคำขอจากเครื่องรุ่นเก่า
 * =================================================================================== */

/** สิทธิ์ของที่พักคู่ค้า · null = ไม่ได้พักที่พักคู่ค้า (พิมพ์ชื่อเอง หรือไม่ระบุ) */
export interface PartnerStay {
  payLater: boolean;
  noDeposit: boolean;
}

/** ที่พักแบบเดิม (มีเลขห้อง = แขกโรงแรม) เทียบเท่าคู่ค้าที่จ่ายภายหลังได้และไม่ต้องมัดจำ */
export function legacyPartner(c: { hotelRoom: string | null | undefined }): PartnerStay | null {
  return isHotelGuest(c) ? { payLater: true, noDeposit: true } : null;
}

/** ค่าเริ่มต้นการจ่าย/มัดจำ ตามสิทธิ์ที่พักคู่ค้า · พนักงานเปลี่ยนได้ */
export function defaultTermsForStay(partner: PartnerStay | null, s: { depositNonGuest: Minor | null | undefined }): RentalTerms {
  const paymentMode: PaymentMode = partner?.payLater ? 'at_checkout' : 'pay_now';
  if (partner?.noDeposit) return { paymentMode, depositMethod: 'none', depositAmount: null };
  const dep = s.depositNonGuest ?? null;
  return dep && dep > 0 ? { paymentMode, depositMethod: 'cash', depositAmount: dep } : { paymentMode, depositMethod: 'none', depositAmount: null };
}

/**
 * รายการเสี่ยง = จ่ายภายหลัง + ไม่มีมัดจำ ทั้งที่ที่พักไม่ได้รับสิทธิ์ทั้งสองข้อ
 * (คู่ค้าที่จ่ายภายหลังได้และไม่ต้องมัดจำ = ไม่เสี่ยง · เท่ากับแขกโรงแรมในกฎเดิม)
 */
export function isRiskyTermsForStay(partner: PartnerStay | null, t: Pick<RentalTerms, 'paymentMode' | 'depositMethod'>): boolean {
  if (t.paymentMode !== 'at_checkout' || t.depositMethod !== 'none') return false;
  return !(partner?.payLater && partner?.noDeposit);
}

export type CustomerKind = 'thai' | 'foreign';

/**
 * วิธีมัดจำที่ใช้ได้ตามกลุ่มลูกค้า · ไม่ยึดบัตรประชาชนเป็นมัดจำ (ต้องให้ทนายดูก่อนถ้าจะเพิ่ม)
 * คนไทย: เงินสด หรือไม่มัดจำ · ต่างชาติ: พาสปอร์ต เงินสด หรือไม่มัดจำ
 */
export function allowedDepositMethods(kind: CustomerKind): DepositMethod[] {
  return kind === 'thai' ? ['cash', 'none'] : ['passport', 'cash', 'none'];
}
