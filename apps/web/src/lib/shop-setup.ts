/** ขั้นเตรียมร้านใหม่ให้พร้อมปล่อยรถ (mock "หน้าหลักหลังสมัคร · เตรียมร้าน 5 ขั้น") · ติ๊กจากข้อมูลจริงของร้าน */
export type SetupKey = 'shop' | 'types' | 'fleet' | 'totp' | 'staff';

export interface SetupFacts {
  typesCount: number;
  assetsCount: number;
  totpEnabled: boolean;
  /** พนักงานคนอื่นที่ใช้งานอยู่ + ลิงก์เชิญที่ยังไม่หมดอายุ (นับที่ GET /v1/owner/setup) */
  staffCount: number;
}

export interface SetupStep {
  key: SetupKey;
  title: string;
  detail: string;
  done: boolean;
  /** ทำได้เลย (ขั้นก่อนหน้าที่ต้องมีเสร็จแล้ว) */
  ready: boolean;
  /** เหตุที่ยังทำไม่ได้ */
  waitFor?: string;
  href?: string;
  cta?: string;
}

export function setupSteps(f: SetupFacts): SetupStep[] {
  const types = f.typesCount > 0;
  const fleet = f.assetsCount > 0;
  const staff = f.staffCount > 0;
  return [
    { key: 'shop', title: 'สร้างร้านและบัญชีเจ้าของ', detail: 'สมัครร้านเรียบร้อย', done: true, ready: true },
    {
      key: 'types',
      title: 'ตั้งประเภทรถและราคา',
      detail: 'เช่น Honda Click 125 · ราคาต่อวัน · มัดจำ',
      done: types,
      ready: true,
      href: '/settings/assets',
      cta: 'ตั้งราคา',
    },
    {
      key: 'fleet',
      title: 'เพิ่มรถและพิมพ์สติกเกอร์ QR',
      detail: 'ใส่ทะเบียนทีละคัน แล้วพิมพ์สติกเกอร์ติดรถ',
      done: fleet,
      ready: types || fleet,
      waitFor: 'ทำหลังตั้งราคา',
      href: '/fleet',
      cta: 'เพิ่มรถ',
    },
    {
      key: 'totp',
      title: 'เปิดยืนยันตัวตน 2 ชั้น',
      detail: 'ต้องเปิดก่อนเชิญพนักงาน · ใช้แอปยืนยันตัวตนในมือถือ',
      done: f.totpEnabled,
      ready: true,
      href: '/settings/staff',
      cta: 'เปิด 2 ชั้น',
    },
    {
      key: 'staff',
      title: 'เชิญพนักงาน',
      detail: 'ส่งลิงก์ให้พนักงานตั้งรหัสเอง แล้วอนุมัติเครื่อง',
      done: staff,
      ready: f.totpEnabled || staff,
      waitFor: 'ทำหลังเปิด 2 ชั้น',
      href: '/settings/staff',
      cta: 'เชิญพนักงาน',
    },
  ];
}

/** ที่เก็บว่าเจ้าของกดซ่อนการ์ดในเครื่องนี้ (แยกตามร้าน) */
export const setupHiddenKey = (orgId: string) => `rental.setupHidden.${orgId}`;
/** ร้านเคยปล่อยรถแล้ว → เครื่องนี้ไม่ต้องถามสถานะเตรียมร้านอีก */
export const setupDoneKey = (orgId: string) => `rental.setupDone.${orgId}`;
