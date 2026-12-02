'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';

/** จอกว้างพอเห็นรายการซ้าย + รายละเอียดขวาพร้อมกัน (ตรงกับจุดตัดใน rentals/bills/customers.module.css) */
export const WIDE_MD = '(min-width: 1001px)';

/** จอกว้างพอเห็นรายการ + รายละเอียดพร้อมกันหรือไม่ (ฝั่งเซิร์ฟเวอร์/jsdom ที่ไม่มี matchMedia = ไม่กว้าง) */
function subscribeWide(cb: () => void) {
  const m = typeof window !== 'undefined' ? window.matchMedia?.(WIDE_MD) : undefined;
  m?.addEventListener?.('change', cb);
  return () => m?.removeEventListener?.('change', cb);
}
const wideNow = () => !!window.matchMedia?.(WIDE_MD).matches;
const wideOnServer = () => false;

export function useWideMd(): boolean {
  return useSyncExternalStore(subscribeWide, wideNow, wideOnServer);
}

/**
 * นุ่ม v2 ข้อ 2.5: หน้ารายการ-รายละเอียด (สัญญา · บิล · ลูกค้า) บนคอม เปิดเมนูแล้วฝั่งขวาไม่ปล่อยโล่ง
 * อยู่ที่หน้ารายการ (เช่น /rentals) + จอกว้าง + มีรายการ = เปิดรายการแรกให้เอง
 * ใช้ replace (ปุ่มย้อนกลับไม่วนกลับมาที่หน้าว่าง) · มือถือ/แท็บเล็ตแนวตั้งไม่เปลี่ยน URL (ยังเห็นรายการก่อนเหมือนเดิม)
 */
export function useAutoSelectFirst(indexPath: string, firstHref: string | null) {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (pathname !== indexPath || !firstHref) return;
    if (typeof window === 'undefined' || !window.matchMedia?.(WIDE_MD).matches) return;
    router.replace(firstHref, { scroll: false });
  }, [pathname, indexPath, firstHref, router]);
}
