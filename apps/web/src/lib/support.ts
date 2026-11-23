/** SUP-01 / PLT-05 · ป้ายเรื่องช่วยเหลือ (B8) */
export type SupportTopic = 'usage' | 'billing' | 'billing_dispute' | 'account' | 'other';
export type SupportStatus = 'new' | 'in_progress' | 'waiting_shop' | 'answered' | 'closed';

export const TOPIC_LABEL: Record<SupportTopic, string> = {
  usage: 'การใช้งานระบบ',
  billing: 'ค่าบริการระบบ',
  billing_dispute: 'โต้แย้งยอดบิล',
  account: 'บัญชี / เข้าระบบ',
  other: 'อื่น ๆ',
};

export const STATUS_LABEL: Record<SupportStatus, string> = {
  new: 'เรื่องใหม่',
  in_progress: 'กำลังดู',
  waiting_shop: 'รอร้านตอบ',
  answered: 'ตอบแล้ว',
  closed: 'ปิดแล้ว',
};

export const STATUS_BADGE: Record<SupportStatus, string> = {
  new: 'badge-warn',
  in_progress: 'badge-info',
  waiting_shop: 'badge-warn',
  answered: 'badge-ok',
  closed: 'badge-neutral',
};

export interface SupportMessage {
  id: string;
  from: 'shop' | 'operator' | string;
  author: string | null;
  body: string;
  createdAt: string;
}

export const RESOLUTION_LABEL: Record<string, string> = { accepted: 'ยอมรับ · ปรับยอดในบิลถัดไป/บิลนี้', rejected: 'ไม่ยอมรับ' };

/** คำเตือนที่ต้องเห็นก่อนส่งข้อความ (Q8 · ไม่รับรหัสผ่าน/รูปพาสปอร์ตผ่านช่องนี้) */
export const SAFETY_NOTE = 'อย่าส่งรหัสผ่าน รหัส 6 หลัก หรือรูปพาสปอร์ตลูกค้าในช่องนี้ · ทีมงานจะไม่ขอข้อมูลเหล่านี้';
