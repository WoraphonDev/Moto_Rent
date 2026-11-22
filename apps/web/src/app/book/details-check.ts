/** ตรวจข้อมูลลูกค้าบนหน้าจอง (กฎเดิมของปุ่ม Send) · บอกทีละช่องว่าขาด/ผิดอะไร (F05) */
export type DetailField = 'fullName' | 'whatsapp' | 'hotelRoom' | 'hasLicense';
export interface DetailIssue {
  field: DetailField;
  /** สั้น ๆ สำหรับรายการ “Still needed” ใต้ปุ่ม */
  short: string;
  /** ข้อความใต้ช่อง */
  message: string;
}

export const PHONE_RE = /^\+?[0-9 ()-]{8,20}$/;

export function detailIssues(f: { fullName: string; whatsapp: string; hotel: string; hotelRoom: string; hasLicense: boolean }): DetailIssue[] {
  const out: DetailIssue[] = [];
  if (f.fullName.trim().length < 2) out.push({ field: 'fullName', short: 'full name', message: 'Enter your full name (at least 2 letters).' });
  const p = f.whatsapp.trim();
  if (!p) out.push({ field: 'whatsapp', short: 'WhatsApp number', message: 'Enter your WhatsApp number with country code.' });
  else if (!PHONE_RE.test(p)) out.push({ field: 'whatsapp', short: 'a valid WhatsApp number', message: 'Use digits only, with country code, e.g. +66 81 234 5678 (8–20 characters).' });
  if (f.hotel === 'yes' && !f.hotelRoom.trim()) out.push({ field: 'hotelRoom', short: 'room number (or choose “No” for the hotel)', message: 'Hotel guests need a room number. Not staying at the hotel? Choose “No” above.' });
  if (!f.hasLicense) out.push({ field: 'hasLicense', short: 'licence confirmation', message: 'Tick this box to confirm your driving licence.' });
  return out;
}
