/**
 * เพิ่มประเภทแบบเลือกรุ่นรถ (mock "เพิ่มประเภท: เลือกรุ่นจากรายการ" เจ้าของอนุมัติ 3 ธ.ค. 2569)
 * ระบบเติมชื่อประเภทและรหัสนำหน้าให้ · ร้านแก้ได้ทั้งสองช่อง · ฟังก์ชันล้วน
 */

/** ชื่อประเภทยาวสุด (ตรงกับ API) */
export const TYPE_NAME_MAX = 60;

/** ชื่อประเภทตั้งต้นจากแบรนด์ + รุ่น เช่น "Honda Click 125" · รุ่นที่ขึ้นต้นด้วยชื่อแบรนด์อยู่แล้วไม่ใส่ซ้ำ */
export function typeNameFromModel(brand: string, model: string): string {
  const b = brand.trim();
  const m = model.trim();
  const name = !b || m.toLowerCase().startsWith(b.toLowerCase()) ? m : `${b} ${m}`;
  return name.slice(0, TYPE_NAME_MAX).trim();
}

/** รหัสนำหน้าในรูปเทียบซ้ำ: ตัวใหญ่ ไม่มีขีดท้าย ("c-" = "C") */
export function prefixKey(prefix: string | null | undefined): string {
  return (prefix ?? '').trim().toUpperCase().replace(/-+$/, '');
}

/**
 * รหัสนำหน้าที่ไม่ซ้ำกับประเภทอื่นของร้าน (A–Z/0–9 1–4 ตัว + "-" ตรงกับกฎ API)
 * ลำดับที่ลอง: ตัวแรกของรุ่น → 2, 3, 4 ตัวแรก → ตัวแรก + เลข 2…99
 * ชื่อรุ่นไม่มี A–Z/0–9 เลย (เช่น ชื่อไทยล้วน) = "" (ร้านกรอกเอง)
 */
export function suggestCodePrefix(model: string, used: Iterable<string | null | undefined>): string {
  const taken = new Set([...used].map(prefixKey).filter(Boolean));
  const chars = model.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!chars) return '';
  const tries: string[] = [];
  for (let n = 1; n <= Math.min(4, chars.length); n++) tries.push(chars.slice(0, n));
  for (let k = 2; k <= 99; k++) tries.push(`${chars[0]}${k}`);
  const hit = tries.find((t) => !taken.has(t));
  return hit ? `${hit}-` : '';
}
