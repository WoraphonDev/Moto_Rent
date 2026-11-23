import { PASSPORT_RETENTION_DAYS } from './owner-control.ts';

/**
 * B9 · ข้อกำหนดการใช้งาน + นโยบายความเป็นส่วนตัว (Q8)
 * เนื้อหาเป็น "ร่าง" ที่ Claude เขียน รอ Zo ตรวจ · เปลี่ยนเนื้อหาเมื่อไร → เปลี่ยนเลขฉบับ (ยินยอมเก็บเลขฉบับที่ผู้สมัครเห็นจริง)
 */
export const LEGAL_VERSION = 'draft-1';
/** วันที่ร่างฉบับนี้ (ยังไม่มีผลจนกว่า Zo อนุมัติ) */
export const LEGAL_DRAFTED_AT = '2026-11-23';
export const LEGAL_IS_DRAFT = true;

/** ตัวเลขที่ระบบทำจริง · ข้อความในหน้า privacy อ่านจากที่นี่ เพื่อให้ตรงกับโค้ดเสมอ */
export const RETENTION = {
  /** รูปพาสปอร์ตลบหลังคืนรถหรือยกเลิกสัญญา (วัน) */
  passportPhotoDays: PASSPORT_RETENTION_DAYS,
  /** เลข/ชื่อพาสปอร์ตแบบข้อความ เหลือ 4 ตัวท้ายหลังคืนรถ (วัน) */
  passportMaskDays: PASSPORT_RETENTION_DAYS,
  /** เอกสารอื่น ค่าเริ่ม (ร้านตั้งเองได้) */
  otherDocsDefaultDays: 90,
  /** คำขอสมัครร้าน (ใช้กันการสร้างร้านซ้ำ) ลบหลัง (วัน) · Q12 */
  signupAttemptDays: 90,
  /** สำรองฐานข้อมูลรายวัน เก็บล่าสุด (วัน) · infra/vps/backup.sh */
  backupDbDays: 14,
  /** สำรองรูปบนดิสก์ (ช่วงยังไม่ใช้ R2) เก็บล่าสุด (วัน) */
  backupUploadsDays: 7,
} as const;

export const legalVersionLabel = (v: string = LEGAL_VERSION) => (v.startsWith('draft-') ? `ฉบับร่าง ${v.slice(6)}` : `ฉบับที่ ${v}`);
