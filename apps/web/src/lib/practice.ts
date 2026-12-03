import type { PracticeStep } from '@rental/core';

/** ความคืบหน้าโหมดฝึกของตัวเอง (GET /v1/practice) */
export interface PracticeProgress {
  done: PracticeStep[];
  complete: boolean;
  completedAt: string | null;
  lastAt: string | null;
}

/** ความคืบหน้าของพนักงานแต่ละคน (GET /v1/practice/staff · เจ้าของ/ผู้จัดการ) */
export interface StaffPractice extends PracticeProgress {
  userId: string;
}

/** ซ่อนการ์ดชวนฝึกบนหน้าหลักในเครื่องนี้ (แยกตามคน) */
export const practiceHiddenKey = (userId: string) => `rental.practiceHidden.${userId}`;
