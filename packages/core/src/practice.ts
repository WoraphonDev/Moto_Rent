/**
 * โหมดฝึกปล่อยรถ (mock "ร้านเปิดใช้เอง" ส่วนที่ 3 · อนุมัติ 2026-12-03)
 * ฝึกด้วยรถฝึกและลูกค้าตัวอย่างในเครื่อง · ไม่สร้างสัญญา/บิล/กะ/รูปจริง · ไม่คิดค่าบริการ
 * ระบบเก็บแค่ว่าใครฝึกขั้นไหนเสร็จเมื่อไร · ไม่บังคับฝึกก่อนปล่อยรถจริง (เจ้าของเห็นสถานะเท่านั้น)
 */
export const PRACTICE_STEPS = ['scan', 'photos', 'deposit', 'return', 'shift'] as const;
export type PracticeStep = (typeof PRACTICE_STEPS)[number];

export const PRACTICE_STEP_LABEL: Readonly<Record<PracticeStep, string>> = {
  scan: 'สแกน QR รถ',
  photos: 'ถ่ายรูป 5 มุม',
  deposit: 'รับมัดจำ',
  return: 'รับรถคืนและออกบิล',
  shift: 'ปิดกะ',
};

export function isPracticeStep(v: unknown): v is PracticeStep {
  return typeof v === 'string' && (PRACTICE_STEPS as readonly string[]).includes(v);
}

/** ฝึกครบเมื่อทำเสร็จทุกขั้นอย่างน้อยครั้งละหนึ่ง */
export function practiceComplete(done: Iterable<string>): boolean {
  const s = new Set(done);
  return PRACTICE_STEPS.every((k) => s.has(k));
}

/** ขั้นถัดไปที่ยังไม่เคยทำ (ทำครบแล้ว = null) */
export function nextPracticeStep(done: Iterable<string>): PracticeStep | null {
  const s = new Set(done);
  return PRACTICE_STEPS.find((k) => !s.has(k)) ?? null;
}
