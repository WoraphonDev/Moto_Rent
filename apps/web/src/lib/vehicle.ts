/**
 * ตัวตนของรถที่แสดงบนป้ายรถ (mock vehicle-chip): รหัส · จุดสี · รุ่น · สี · ทะเบียน
 * สีของรถเป็นข้อความที่ร้านพิมพ์เอง · จุดสีเดาจากคำที่รู้จัก ไม่รู้จัก = ไม่แสดงจุด (ไม่เดาสีผิด)
 */
export interface VehicleRef {
  id: string;
  code: string;
  typeName: string;
  model?: string | null;
  color?: string | null;
  plate?: string | null;
  coverMediaId?: string | null;
  tracking?: 'unit' | 'quantity';
}

const SWATCH: Array<[RegExp, string]> = [
  [/ขาว|white|ครีม|cream/i, '#ffffff'],
  [/ดำ|black/i, '#2a2a2a'],
  [/แดง|red/i, '#c8392b'],
  [/น้ำเงิน|กรม|navy|dark ?blue/i, '#2a4f8f'],
  [/ฟ้า|blue/i, '#5aa3d8'],
  [/เขียว|green/i, '#2f8a57'],
  [/เทา|เงิน|grey|gray|silver/i, '#9a9a9a'],
  [/เหลือง|yellow/i, '#e8c53a'],
  [/ส้ม|orange/i, '#e2793b'],
  [/ชมพู|pink/i, '#e87ba4'],
  [/ม่วง|purple|violet/i, '#7a52b3'],
  [/น้ำตาล|brown/i, '#7a5236'],
];

/** สีของจุดสีจากชื่อสีที่บันทึกไว้ (ไทย/อังกฤษ) · ไม่รู้จัก = null */
export function colorSwatch(color: string | null | undefined): string | null {
  const c = (color ?? '').trim();
  if (!c) return null;
  return SWATCH.find(([re]) => re.test(c))?.[1] ?? null;
}

/** รุ่นที่แสดง: รุ่นของคัน ถ้าไม่มีใช้ชื่อประเภท */
export function vehicleModel(v: Pick<VehicleRef, 'model' | 'typeName'>): string {
  return v.model?.trim() || v.typeName;
}

/** ข้อความอ่านออกเสียงของป้ายรถ เช่น "C03 Click 125 สีขาว ทะเบียน กข 4211" */
export function vehicleLabel(v: VehicleRef): string {
  return [v.code, vehicleModel(v), v.color ? `สี${v.color}` : null, v.plate ? `ทะเบียน ${v.plate}` : null].filter(Boolean).join(' ');
}
