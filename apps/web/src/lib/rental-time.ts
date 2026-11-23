/** ยกเลิกฟรีได้ภายใน 15 นาทีหลังกดปล่อยรถ (ADR 0002) · หลังจากนั้นเจ้าของเท่านั้น (ฐานข้อมูลบังคับเอง) */
export const FREE_CANCEL_MS = 15 * 60_000;

/** นาฬิกาเครื่องต่างจากระบบเท่าไร (ms) · ไม่มีเวลาจากระบบ = 0 */
export function clockOffset(serverNow: string | null | undefined, localNow = Date.now()): number {
  const t = serverNow ? Date.parse(serverNow) : NaN;
  return Number.isFinite(t) ? t - localNow : 0;
}

/**
 * หน้าต่างยกเลิกฟรี นับจากเวลาของระบบ (ไม่ใช่นาฬิกาเครื่อง) · FIX-DAY-05b
 * ยังไม่ปล่อย = ยกเลิกได้เสมอ
 */
export function cancelWindow(releasedAt: string | null, offset: number, localNow = Date.now()) {
  if (!releasedAt) return { free: true, until: null as string | null, minutesSince: null as number | null };
  const rel = Date.parse(releasedAt);
  const now = localNow + offset;
  return { free: now - rel <= FREE_CANCEL_MS, until: new Date(rel + FREE_CANCEL_MS).toISOString(), minutesSince: Math.max(0, Math.floor((now - rel) / 60_000)) };
}
