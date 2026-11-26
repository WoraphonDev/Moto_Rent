import type { Asset } from './api';

/** สัดส่วนเวลาเช่าที่ใช้ไปแล้ว (0–1) · เลยกำหนด = เต็ม · ไม่มีสัญญา/ไม่มีเวลาเริ่ม = ไม่มีแถบ */
export function rentalProgress(a: Pick<Asset, 'rentalId' | 'startAt' | 'dueAt' | 'state'>, now: number): number | null {
  if (!a.rentalId || !a.dueAt) return null;
  if (a.state === 'overdue') return 1;
  if (!a.startAt) return null;
  const start = new Date(a.startAt).getTime();
  const due = new Date(a.dueAt).getTime();
  if (!(due > start)) return null;
  return Math.min(1, Math.max(0, (now - start) / (due - start)));
}
