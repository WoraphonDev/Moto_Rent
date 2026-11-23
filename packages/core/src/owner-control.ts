/**
 * กฎของ "ตาเจ้าของร้าน" และค่าบริการระบบ (ADR 0002)
 * ฟังก์ชันล้วน ไม่แตะฐานข้อมูล · API เรียกใช้ และมีเทสต์ใน packages/core/test
 */
import type { Minor } from './money.ts';

/** ค่าบริการระบบต่อรถ 1 คันที่ปล่อยออกจริง (สตางค์) */
export const USAGE_FEE_PER_RELEASE: Minor = 600;

/** ยกเลิกภายในกี่นาทีหลังกดปล่อย แล้วไม่คิดค่าบริการ */
export const FREE_CANCEL_MINUTES = 15;

/** มุมรูปที่ต้องมีครบก่อนปล่อยรถ (ต่อรถ 1 คัน) */
export const REQUIRED_RELEASE_SLOTS = ['front', 'right', 'left', 'back', 'odometer'] as const;
export type ReleaseSlot = (typeof REQUIRED_RELEASE_SLOTS)[number];

/** เก็บรูปพาสปอร์ตได้นานสุดกี่วันหลังคืนรถ (PDPA) */
export const PASSPORT_RETENTION_DAYS = 30;

/** มุมที่ยังขาด · ส่งรูปที่มีอยู่ (ซ้ำได้ มุมอื่นได้) */
export function missingSlots(present: Iterable<string>): ReleaseSlot[] {
  const have = new Set(present);
  return REQUIRED_RELEASE_SLOTS.filter((s) => !have.has(s));
}

export type CancelCharge =
  /** ยังไม่กดปล่อย รถยังไม่ออก */
  | 'not_released'
  /** ยกเลิกภายใน 15 นาทีหลังกดปล่อย (ไม่คิด แต่แจ้งเจ้าของ) */
  | 'within_grace'
  /** เลย 15 นาที ค่าบริการยังอยู่ */
  | 'charged';

export function cancelCharge(releasedAt: Date | null, cancelledAt: Date): CancelCharge {
  if (!releasedAt) return 'not_released';
  return cancelledAt.getTime() - releasedAt.getTime() <= FREE_CANCEL_MINUTES * 60_000 ? 'within_grace' : 'charged';
}

/** ยอดค่าบริการของเดือน: รวมรายการปล่อย (+) และรายการยกเลิกคืน (−) */
export function usageTotal(events: ReadonlyArray<{ amount: Minor }>): Minor {
  return events.reduce((s, e) => s + e.amount, 0);
}

export interface CashLedger {
  openingFloat: Minor;
  /** เงินสดที่รับในบิล (ค่าเช่า ค่าเสียหาย ฯลฯ) */
  cashPayments: Minor;
  /** มัดจำเงินสดที่รับตอนปล่อยรถ */
  depositsIn: Minor;
  /** มัดจำเงินสดที่คืนตอนรับคืน/ยกเลิก */
  depositsOut: Minor;
  /** เงินสดที่คืนลูกค้า (Q9 · บิลจ่ายเกิน) · ไม่ใส่ = 0 */
  refundsOut?: Minor;
}

/** เงินสดที่ควรมีในลิ้นชักของกะ */
export function expectedCash(l: CashLedger): Minor {
  return l.openingFloat + l.cashPayments + l.depositsIn - l.depositsOut - (l.refundsOut ?? 0);
}

/** ปิดกะ: ยอดไม่ตรงต้องมีเหตุผล */
export function closeNeedsReason(expected: Minor, counted: Minor): boolean {
  return expected !== counted;
}

export type FleetResult = 'seen' | 'out' | 'maintenance' | 'missing' | 'seen_but_rented';

/**
 * ผลนับรถ 1 คัน
 * - สแกนเจอ + ไม่มีสัญญาเปิด = seen
 * - สแกนเจอ + มีสัญญาเปิด = seen_but_rented (คืนแล้วแต่ยังไม่กดรับคืน)
 * - ไม่เจอ + มีสัญญาเปิด = out
 * - ไม่เจอ + ตั้งเป็นซ่อม = maintenance
 * - ไม่เจอ + ไม่มีสัญญา = missing (แจ้งเจ้าของ)
 */
export function fleetResult(scanned: boolean, onActiveRental: boolean, status: string): FleetResult {
  if (scanned) return onActiveRental ? 'seen_but_rented' : 'seen';
  if (onActiveRental) return 'out';
  if (status === 'maintenance') return 'maintenance';
  return 'missing';
}
