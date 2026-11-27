'use client';

import { useEffect } from 'react';
import { useLoad } from '@/components/ui';
import { api } from './api';
import type { SettingsResponse } from './api-p2';

/** เมนูที่เกี่ยวกับหน้าจองออนไลน์ (การจอง · โปสเตอร์ QR) แสดงเฉพาะร้านที่เปิดหน้าจองอยู่ · เจ้าของ 27 พ.ย.: ของที่ไม่ได้ใช้ไม่ต้องแสดง */
export const BOOKING_CHANGED = 'motocycle:booking-changed';

export function useBookingOn(orgId: string | null | undefined): boolean {
  const s = useLoad(
    () => (orgId ? api.get<SettingsResponse>('/v1/settings').then((r) => r.data.settings.publicBookingEnabled === true) : Promise.resolve(false)),
    [orgId],
    orgId ? `booking-on:${orgId}` : undefined,
  );
  const reload = s.reload;
  useEffect(() => {
    const on = () => void reload();
    window.addEventListener(BOOKING_CHANGED, on);
    return () => window.removeEventListener(BOOKING_CHANGED, on);
  }, [reload]);
  return s.data === true;
}
