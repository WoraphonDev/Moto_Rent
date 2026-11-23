/**
 * B9 · ข้อกำหนด/ความเป็นส่วนตัว (Q8) ฝั่งหน้าเว็บ
 * ต้องตรงกับ packages/core/src/legal.ts (เทสต์ test/b9-web.test.tsx ตรวจให้) · เว็บไม่ import core ตรง
 */
export const LEGAL_VERSION = 'draft-1';
export const LEGAL_DRAFTED_AT = '2026-11-23';
export const LEGAL_IS_DRAFT = true;
export const RETENTION = {
  passportPhotoDays: 30,
  passportMaskDays: 30,
  otherDocsDefaultDays: 90,
  signupAttemptDays: 90,
  /** สำรองฐานข้อมูลรายวัน เก็บล่าสุด (วัน) · infra/vps/backup.sh */
  backupDbDays: 14,
  /** สำรองรูปบนดิสก์ (ช่วงยังไม่ใช้ R2) เก็บล่าสุด (วัน) */
  backupUploadsDays: 7,
} as const;
export const legalVersionLabel = (v: string = LEGAL_VERSION) => (v.startsWith('draft-') ? `ฉบับร่าง ${v.slice(6)}` : `ฉบับที่ ${v}`);
