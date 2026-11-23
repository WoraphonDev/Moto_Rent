import { useEffect } from 'react';
import { clearUnresolved, type Unresolved } from './offline';

/**
 * บิลถูกยกเลิก / สัญญาจบแล้ว → ล้างรายการค้างในเครื่องของบิล/สัญญานั้น (B1 Codex รอบ 3 ข้อ 7)
 * ปลอดภัย: คำขอเดิมที่มาทีหลังจะถูกปฏิเสธเอง (bill_closed / สัญญาไม่ active) · กันที่เก็บในเครื่องค่อย ๆ เต็ม
 */
export function useForgetWhenClosed(kind: Unresolved['kind'], targetId: string, closed: boolean) {
  useEffect(() => {
    if (closed) clearUnresolved(kind, targetId);
  }, [kind, targetId, closed]);
}
