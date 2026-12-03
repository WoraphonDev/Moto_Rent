/**
 * เพิ่มรถหลายคันในครั้งเดียว (mock "ร้านเปิดใช้เอง" ส่วนที่ 2)
 * ใช้ร่วมกันทั้งหน้าเว็บ (ตัวอย่างก่อนเพิ่ม) และ API (ตรวจซ้ำตอนบันทึก) · ฟังก์ชันล้วน
 */

/** ทะเบียนยาวสุด (ตรงกับช่องทะเบียนของรถรายคัน) */
export const PLATE_MAX = 20;
/** เพิ่มได้ครั้งละไม่เกิน */
export const BULK_ADD_MAX = 100;

/** ทะเบียนที่จะบันทึก: ตัดช่องว่างหัวท้าย · ช่องว่างหลายตัวเหลือตัวเดียว */
export function cleanPlate(input: string | null | undefined): string {
  return (input ?? '').replace(/\s+/g, ' ').trim();
}

/** กุญแจเทียบทะเบียนซ้ำ: ไม่สนช่องว่าง ขีด จุด และตัวพิมพ์เล็ก/ใหญ่ ("1กข-1234" = "1กข 1234") */
export function plateKey(input: string | null | undefined): string {
  return cleanPlate(input).replace(/[\s\-.]/g, '').toUpperCase();
}

export type PlateIssue = 'too_long' | 'dup_line' | 'dup_existing';

export interface PlateItem {
  /** ลำดับในรายการที่วาง (เริ่ม 1 · ไม่นับบรรทัดว่าง) */
  no: number;
  plate: string;
  issue: PlateIssue | null;
  /** dup_line: ซ้ำกับรายการลำดับที่เท่าไร */
  dupOf?: number;
}

/**
 * แยกรายการทะเบียนที่วางมา (สมุด/LINE/Excel): หนึ่งบรรทัดหรือคั่นด้วย , ; = หนึ่งคัน
 * ตัดเลขข้อ ("1. " "2) ") และจุดนำ ("- " "• ") ออก · บรรทัดว่างข้าม
 * existing = ทะเบียนของรถที่มีในร้านอยู่แล้ว
 */
export function parsePlateList(text: string, existing: Iterable<string | null | undefined> = []): PlateItem[] {
  return parsePlateLines(text, existing).flat();
}

/**
 * แยกเหมือน parsePlateList แต่คืนตามบรรทัดที่พิมพ์ (บรรทัดละ 0..n คัน) · หน้าเว็บใช้แสดงผลข้างแต่ละบรรทัด (mock ช 3 ธ.ค. 2569)
 * ลำดับ no นับต่อกันทั้งรายการ เหมือน parsePlateList
 */
export function parsePlateLines(text: string, existing: Iterable<string | null | undefined> = []): PlateItem[][] {
  const have = new Set<string>();
  for (const p of existing) {
    const k = plateKey(p);
    if (k) have.add(k);
  }
  const seen = new Map<string, number>();
  let n = 0;
  return text.split(/\r?\n|\r/).map((line) => {
    const items: PlateItem[] = [];
    for (const raw of line.split(/[,;]+/)) {
      const plate = cleanPlate(raw.replace(/^\s*(?:\d{1,3}[.)]\s+|[-•*·]\s*)/, ''));
      if (!plate) continue;
      const no = ++n;
      const key = plateKey(plate);
      let issue: PlateIssue | null = null;
      let dupOf: number | undefined;
      if (plate.length > PLATE_MAX) issue = 'too_long';
      else if (have.has(key)) issue = 'dup_existing';
      else if (seen.has(key)) {
        issue = 'dup_line';
        dupOf = seen.get(key);
      } else seen.set(key, no);
      items.push(dupOf ? { no, plate, issue, dupOf } : { no, plate, issue });
    }
    return items;
  });
}

/** "ลบบรรทัดที่ซ้ำ": เหลือเฉพาะคันที่เพิ่มได้ บรรทัดละคัน (ตัวแรกของทะเบียนที่ซ้ำยังอยู่) */
export function dropPlateIssues(text: string, existing: Iterable<string | null | undefined> = []): string {
  return parsePlateList(text, existing)
    .filter((i) => !i.issue)
    .map((i) => i.plate)
    .join('\n');
}

/**
 * รหัสถัดไป n รหัส เช่น มี C-01..C-12 → C-13, C-14 …
 * existing = รหัสของรถทั้งร้าน (รวมที่ปลดระวาง) · รหัสไม่ซ้ำทั้งร้าน จึงนับทุกคันที่ขึ้นต้นด้วยรหัสนำหน้าเดียวกัน แม้อยู่คนละประเภท
 */
export function nextCodes(existing: Iterable<string>, prefix: string, n: number): string[] {
  const pre = prefix.toUpperCase();
  let max = 0;
  for (const code of existing) {
    if (!code.toUpperCase().startsWith(pre)) continue;
    const num = Number(code.slice(prefix.length));
    if (Number.isInteger(num) && num > max) max = num;
  }
  return Array.from({ length: Math.max(0, n) }, (_, i) => `${prefix}${String(max + i + 1).padStart(2, '0')}`);
}
