import { useEffect } from 'react';

export type FleetIntent = { edit: string } | { asset: string; scan: boolean };

/** อ่าน ?edit / ?asset(&scan=1) จาก URL ของหน้ารถ */
export function fleetIntent(params: { get(key: string): string | null }): FleetIntent | null {
  const edit = params.get('edit');
  if (edit) return { edit };
  const asset = params.get('asset');
  if (asset) return { asset, scan: params.get('scan') === '1' };
  return null;
}

/**
 * ลิงก์จาก popup (?edit / ?asset) → เปิด editor/รายละเอียด แล้วล้าง query
 * ต้องทำงานทุกครั้งที่ query เปลี่ยน (Link ไปหน้าเดิมไม่ mount ใหม่) ไม่ใช่แค่ตอนเปิดหน้า
 */
export function useFleetQuery(params: { get(key: string): string | null }, apply: (i: FleetIntent) => void, clear: () => void) {
  const i = fleetIntent(params);
  const key = i ? JSON.stringify(i) : '';
  useEffect(() => {
    if (!i) return;
    apply(i);
    clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
