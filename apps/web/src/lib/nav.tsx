import type { ReactNode } from 'react';
import type { Role } from '@/lib/api';

/**
 * เมนูของแอปหลังเข้าระบบ (mock home-layout 2+3 · settings แบบ 1)
 * - เมนูหลักเป็นแถบไอคอนแบ่งกลุ่ม · ตั้งค่าทุกหน้ารวมเป็นปุ่มเดียวล่างสุด
 * - สิทธิ์เห็นเมนูเท่าเดิมทุกข้อ (ไม่เพิ่มสิทธิ์ผู้จัดการ/พนักงาน)
 */
export interface NavItem {
  href: string;
  /** ชื่อเต็ม (หน้าเมนูบนมือถือ · คำอ่านของปุ่ม) */
  label: string;
  /** ชื่อสั้นใต้ไอคอนในแถบเมนู */
  short: string;
  icon: ReactNode;
  roles?: Role[];
  group: 'top' | 'shop' | 'fleet' | 'money';
  /** แสดงเฉพาะร้านที่ใช้ฟีเจอร์นี้ (เช่น หน้าจองออนไลน์เปิดอยู่) */
  feature?: 'booking';
}

export const icon = (d: string) => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const P = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  plus: 'M12 5v14M5 12h14',
  ret: 'M9 14l-5-5 5-5M4 9h11a5 5 0 0 1 0 10h-3',
  bike: 'M6 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 17h6l-3-8H9M15 9h3l2 8',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  user: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 21c0-3.5 2.7-6 6-6s6 2.5 6 6',
  cash: 'M4 7h16v10H4zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4M7 10v.01M17 14v.01',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  wrench: 'M14 6a4 4 0 0 0 5 5l-9 9-3-3 9-9a4 4 0 0 1-2-2z',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 7.5 4 7 3 10l2 1v2l-2 1 1 3 2-.5L7.5 18 7 20l3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01',
  menu: 'M4 6h16M4 12h16M4 18h16',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  out: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.5 16.5 21 21',
  x: 'M6 6l12 12M18 6 6 18',
  chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  practice: 'M3 9l9-4 9 4-9 4zM7 11v4c0 1.5 2.2 3 5 3s5-1.5 5-3v-4M21 9v5',
};

export const ICONS = {
  gear: icon(P.gear),
  help: icon(P.help),
  practice: icon(P.practice),
  menu: icon(P.menu),
  lock: icon(P.lock),
  out: icon(P.out),
  plus: icon(P.plus),
  home: icon(P.home),
  bike: icon(P.bike),
  bill: icon(P.bill),
  search: icon(P.search),
  x: icon(P.x),
  user: icon(P.user),
};

export const NAV: NavItem[] = [
  { href: '/', label: 'หน้าหลัก', short: 'หน้าหลัก', icon: icon(P.home), group: 'top' },
  { href: '/owner', label: 'ภาพรวมร้าน', short: 'ภาพรวม', icon: icon(P.eye), roles: ['owner', 'manager'], group: 'top' },
  { href: '/checkout', label: 'ปล่อยเช่า', short: 'ปล่อยเช่า', icon: icon(P.plus), group: 'shop' },
  { href: '/rentals', label: 'สัญญา / รับคืน', short: 'สัญญา', icon: icon(P.ret), group: 'shop' },
  { href: '/bills', label: 'บิล', short: 'บิล', icon: icon(P.bill), group: 'shop' },
  { href: '/customers', label: 'ลูกค้า', short: 'ลูกค้า', icon: icon(P.user), group: 'shop' },
  { href: '/inbox', label: 'แชตลูกค้า', short: 'แชต', icon: icon(P.chat), group: 'shop' },
  { href: '/bookings', label: 'การจอง', short: 'จอง', icon: icon(P.cal), group: 'shop', feature: 'booking' },
  { href: '/fleet', label: 'รถและของ', short: 'รถ', icon: icon(P.bike), group: 'fleet' },
  { href: '/fleet-count', label: 'นับรถเช้า/เย็น', short: 'นับรถ', icon: icon(P.grid), group: 'fleet' },
  { href: '/maintenance', label: 'ซ่อมบำรุง', short: 'ซ่อม', icon: icon(P.wrench), group: 'fleet' },
  { href: '/shift', label: 'ปิดยอดเงินสด', short: 'ปิดยอด', icon: icon(P.cash), group: 'money' },
  { href: '/reports', label: 'รายงาน', short: 'รายงาน', icon: icon(P.chart), roles: ['owner', 'manager'], group: 'money' },
  { href: '/audit', label: 'ประวัติการใช้งาน', short: 'ประวัติ', icon: icon(P.shield), roles: ['owner', 'manager'], group: 'money' },
];

export const NAV_GROUP_LABEL: Record<NavItem['group'], string | null> = {
  top: null,
  shop: 'หน้าร้าน',
  fleet: 'รถ',
  money: 'เงินและบันทึก',
};

/** แถบล่างบนมือถือ 5 ปุ่ม: หน้าหลัก · ปล่อยเช่า (ปุ่มหลัก) · รถ · บิล · เมนู */
export const BOTTOM_NAV: Array<{ href: string; label: string; icon: ReactNode; primary?: boolean }> = [
  { href: '/', label: 'หน้าหลัก', icon: icon(P.home) },
  { href: '/checkout', label: 'ปล่อยเช่า', icon: icon(P.plus), primary: true },
  { href: '/fleet', label: 'รถ', icon: icon(P.bike) },
  { href: '/bills', label: 'บิล', icon: icon(P.bill) },
  { href: '/more', label: 'เมนู', icon: icon(P.menu) },
];

/**
 * หน้าย่อยของ "ตั้งค่า" (mock settings แบบ 1 · 5 กลุ่ม)
 * ช่วง 1 ใช้เนื้อหาหน้าเดิม · หน้าใหม่ 3 หน้า (เหตุผลจ่ายภายหลัง · ที่พักคู่ค้า · เกณฑ์ความเสี่ยง) มาในช่วง 5
 * roles = ตาม mock settings (ผู้จัดการ: ประเภทและราคา · พนักงานและเครื่อง · ข้อความถึงลูกค้า · การแจ้งเตือน · ค่าบริการระบบ) · ห้ามขยาย
 */
export interface SettingsItem {
  href: string;
  label: string;
  hint: string;
  roles: Role[];
  group: 'shop' | 'veh' | 'ppl' | 'cust' | 'sys';
  /** เห็นเฉพาะเจ้าของ (แสดงป้าย "เจ้าของ") */
  ownerOnly?: boolean;
  /** แสดงเฉพาะร้านที่ใช้ฟีเจอร์นี้ */
  feature?: 'booking';
}

export const SETTINGS_GROUP_LABEL: Record<SettingsItem['group'], string> = {
  shop: 'ร้านและกฎ',
  veh: 'รถและของ',
  ppl: 'คนและเครื่อง',
  cust: 'คุยกับลูกค้า',
  sys: 'ระบบ',
};

export const SETTINGS_NAV: SettingsItem[] = [
  // ช่วง 5 (mock settings แบบ 1): 5 กลุ่ม · 3 หน้าใหม่เจ้าของเท่านั้น · ไม่เพิ่มหน้าให้ผู้จัดการ
  { href: '/settings/shop', label: 'ข้อมูลร้าน', hint: 'ชื่อร้าน · เวลาเปิด · ช่องทางติดต่อ', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/rules', label: 'กฎเช่าและเงิน', hint: 'ค่าคืนช้า · มัดจำ · ส่วนลด · เงินสดในลิ้นชัก', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/pay-later', label: 'เหตุผลจ่ายภายหลัง', hint: 'ตัวเลือกตอนปล่อยเช่า', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/reasons', label: 'เหตุผล', hint: 'ยกเลิก · คืนเงิน · ส่วนลด · กะ ฯลฯ 8 ชนิด', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/drawer-slots', label: 'ช่องลิ้นชักพาสปอร์ต', hint: 'ตั้งช่อง A1–A20 · เลือกตอนปล่อยเช่า', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/stays', label: 'ที่พักคู่ค้า', hint: 'จ่ายภายหลังได้ · ไม่ต้องมัดจำ', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/risk', label: 'เกณฑ์ความเสี่ยง', hint: '19 เรื่อง · ระดับกลาง/สูง', roles: ['owner'], group: 'shop', ownerOnly: true },
  { href: '/settings/assets', label: 'ประเภทและราคา', hint: 'ประเภทรถ/ของ · ราคาต่อวัน', roles: ['owner', 'manager'], group: 'veh' },
  { href: '/settings/staff', label: 'พนักงานและเครื่อง', hint: 'เชิญ · สิทธิ์ · อนุมัติเครื่อง', roles: ['owner', 'manager'], group: 'ppl' },
  { href: '/settings/account', label: 'บัญชีของฉัน', hint: 'รหัสผ่าน · 2 ชั้น · อีเมล', roles: ['owner'], group: 'ppl', ownerOnly: true },
  { href: '/settings/chat', label: 'ช่องทางแชต', hint: 'เชื่อม LINE OA · Messenger · แปลภาษา', roles: ['owner'], group: 'cust', ownerOnly: true },
  { href: '/settings/messages', label: 'ข้อความถึงลูกค้า', hint: 'ข้อความสำเร็จรูป ไทย/อังกฤษ · LINE อีเมล WhatsApp', roles: ['owner', 'manager'], group: 'cust' },
  { href: '/settings/poster', label: 'โปสเตอร์ QR หน้าจอง', hint: 'พิมพ์ QR ให้ลูกค้าจองเอง', roles: ['owner'], group: 'cust', ownerOnly: true, feature: 'booking' },
  { href: '/settings/notifications', label: 'การแจ้งเตือน', hint: 'เรื่องที่แจ้งเจ้าของ', roles: ['owner', 'manager'], group: 'sys' },
  { href: '/settings/security', label: 'เอกสารและความปลอดภัย', hint: 'ลบรูปเอกสาร · ล็อกหน้าจอ', roles: ['owner'], group: 'sys', ownerOnly: true },
  { href: '/settings/billing', label: 'ค่าบริการระบบ', hint: 'บิลรายเดือน · ชำระเงิน', roles: ['owner', 'manager'], group: 'sys' },
];

export function navFor(role: Role, opts: { booking?: boolean } = {}): NavItem[] {
  return NAV.filter((n) => (!n.roles || n.roles.includes(role)) && (n.feature !== 'booking' || opts.booking));
}

export function settingsFor(role: Role, opts: { booking?: boolean } = {}): SettingsItem[] {
  return SETTINGS_NAV.filter((s) => s.roles.includes(role) && (s.feature !== 'booking' || opts.booking));
}

/** เมนูที่ถืออยู่: "/" ต้องตรงทุกตัว · อื่นๆ ตรงหรือเป็นหน้าลูก (ไม่ให้ /fleet ติด /fleet-count) */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}
