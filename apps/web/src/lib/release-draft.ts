import type { Unit } from '@/components/release-camera';

/** ข้อมูลที่หน้าปล่อยเช่าทิ้งไว้ให้หน้าปล่อยรถ (ใช้ตอนสัญญายังไม่ถึงเซิร์ฟเวอร์เพราะเน็ตหลุด) */
export interface ReleaseDraft {
  units: Unit[];
  customerName: string;
  deposit: string;
  /** ไปหน้าไหนต่อหลังกดปล่อย (เช่น บิล ถ้าเลือก "จ่ายเลย") */
  next: string | null;
}

const key = (id: string) => `release-draft:${id}`;

export function saveDraft(id: string, d: ReleaseDraft) {
  try {
    sessionStorage.setItem(key(id), JSON.stringify(d));
  } catch {
    /* ไม่มี storage */
  }
}

export function readDraft(id: string): ReleaseDraft | null {
  try {
    const raw = sessionStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as ReleaseDraft) : null;
  } catch {
    return null;
  }
}

export function clearDraft(id: string) {
  try {
    sessionStorage.removeItem(key(id));
  } catch {
    /* ไม่มี storage */
  }
}
