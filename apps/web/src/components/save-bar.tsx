'use client';

import styles from './save-bar.module.css';
import { Busy } from '@/components/busy';

/**
 * แถบบันทึกจุดเดียวของหน้าตั้งค่า (mock settings แบบ 1): แก้ช่องไหนก็ได้ แถบขึ้นด้านล่าง "แก้ N ช่อง · ยกเลิก · บันทึก"
 * ปุ่มบันทึกส่งฟอร์มของหน้า (form=formId) · ไม่ได้แก้ = ไม่แสดงแถบ
 */
export function SaveBar({ dirty, busy, formId, onReset }: { dirty: number; busy?: boolean; formId: string; onReset: () => void }) {
  if (dirty <= 0 && !busy) return null;
  return (
    <div className={styles.bar} role="region" aria-label="บันทึกการแก้ไข">
      <span className={styles.count}>แก้ {dirty} ช่อง</span>
      <button type="button" className={`btn ${styles.ghost}`} onClick={onReset} disabled={busy}>
        ยกเลิก
      </button>
      <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
      </button>
    </div>
  );
}

/** นับช่องที่ต่างจากค่าเดิม */
export function countDirty<T extends Record<string, unknown>>(draft: T, initial: T): number {
  return (Object.keys(initial) as Array<keyof T>).filter((k) => String(draft[k] ?? '') !== String(initial[k] ?? '')).length;
}
