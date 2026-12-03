/**
 * บทความช่วยเหลือในแอป (mock "ร้านเปิดใช้เอง" ส่วนที่ 4 · อนุมัติ 2026-12-03)
 * เนื้อหาเก็บในโค้ด (ภาษาไทย) · Claude ร่าง ติดป้าย "ร่าง" จนกว่าเจ้าของจะอ่านผ่าน (draft: false)
 */
export type HelpGroup = 'start' | 'rental' | 'cash' | 'billing' | 'account' | 'fleet';

/** หน้าที่มีปุ่ม ? (เปิดวิธีทำของหน้านั้น) */
export type HelpScreen = 'checkout' | 'release' | 'rental' | 'shift' | 'fleet-count' | 'billing';

export interface HelpArticle {
  slug: string;
  group: HelpGroup;
  title: string;
  /** หนึ่งประโยค (แสดงในผลค้นหา) */
  summary: string;
  /** วิธีทำทีละขั้น 3–5 ข้อ (แสดงในปุ่ม ? ด้วย) */
  steps: string[];
  /** กติกา/ข้อควรรู้เพิ่มเติม (แสดงในหน้าบทความเต็ม) */
  notes?: string[];
  /** คำค้นเพิ่ม (คำที่คนพิมพ์จริง) */
  keywords?: string[];
  /** หน้าที่ปุ่ม ? แสดงบทความนี้ (เรียงตามลำดับในรายการ) */
  screens?: HelpScreen[];
  /** ร่างของ Claude ที่เจ้าของยังไม่ได้อ่านผ่าน */
  draft: boolean;
}

export const HELP_GROUPS: ReadonlyArray<{ key: HelpGroup; title: string }> = [
  { key: 'start', title: 'เริ่มใช้ร้าน' },
  { key: 'rental', title: 'ปล่อยรถและรับคืน' },
  { key: 'cash', title: 'เงินและกะ' },
  { key: 'billing', title: 'ค่าบริการระบบ' },
  { key: 'account', title: 'บัญชีและความปลอดภัย' },
  { key: 'fleet', title: 'นับรถและภาพรวม' },
];
