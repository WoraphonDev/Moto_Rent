/**
 * ขั้นเตรียมร้านใหม่ให้พร้อมปล่อยรถ · ติ๊กจากข้อมูลจริงของร้าน
 * mock "ร้านเปิดใช้เอง" ส่วนที่ 1 (อนุมัติ 2026-12-03): 7 ขั้น + เวลาโดยประมาณ (ข้อความคงที่ ไม่จับเวลาจริง)
 */
export type SetupKey = 'shop' | 'types' | 'fleet' | 'stickers' | 'totp' | 'staff' | 'release';

export interface SetupFacts {
  typesCount: number;
  assetsCount: number;
  /** รถที่ยังไม่เคยสั่งพิมพ์สติกเกอร์ QR (ของ QR ปัจจุบัน) */
  stickersPending: number;
  totpEnabled: boolean;
  /** พนักงานคนอื่นที่ใช้งานอยู่ + ลิงก์เชิญที่ยังไม่หมดอายุ (นับที่ GET /v1/owner/setup) */
  staffCount: number;
}

export interface SetupStep {
  key: SetupKey;
  title: string;
  detail: string;
  /** เวลาโดยประมาณ เช่น "5 นาที" */
  minutes?: string;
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
      detail: 'เลือกรุ่นรถจากรายการ · ใส่ราคาต่อวัน',
      minutes: '3 นาที',
      done: types,
      ready: true,
      href: '/settings/assets',
      cta: 'ตั้งราคา',
    },
    {
      key: 'fleet',
      title: 'เพิ่มรถทั้งร้านในครั้งเดียว',
      detail: 'วางทะเบียนทีละบรรทัด ระบบตั้งรหัสและทำสติกเกอร์ QR ให้',
      minutes: '5 นาที',
      done: fleet,
      ready: types || fleet,
      waitFor: 'ทำหลังตั้งราคา',
      href: '/fleet?add=bulk',
      cta: 'เพิ่มรถ',
    },
    {
      key: 'stickers',
      title: 'พิมพ์สติกเกอร์ QR แล้วติดรถ',
      detail: fleet && f.stickersPending > 0 ? `ยังไม่ได้พิมพ์ ${f.stickersPending} คัน · ติดใต้เบาะหรือข้างบังโคลน` : 'พิมพ์บนกระดาษสติกเกอร์ A4 แล้วติดรถทุกคัน',
      minutes: '15 นาที',
      done: fleet && f.stickersPending === 0,
      ready: fleet,
      waitFor: 'ทำหลังเพิ่มรถ',
      href: '/fleet/stickers',
      cta: 'พิมพ์สติกเกอร์',
    },
    {
      key: 'totp',
      title: 'เปิดยืนยันตัวตน 2 ชั้น',
      detail: 'ต้องเปิดก่อนเชิญพนักงาน · ใช้แอปยืนยันตัวตนในมือถือ',
      minutes: '3 นาที',
      done: f.totpEnabled,
      ready: true,
      // ?2fa=1 = เปิดขั้นตั้งค่า 2 ชั้นให้เลย (mock ฐ)
      href: '/settings/staff?2fa=1',
      cta: 'เปิด 2 ชั้น',
    },
    {
      key: 'staff',
      title: 'เชิญพนักงาน แล้วให้ฝึกปล่อยรถในโหมดฝึก',
      detail: 'ส่งลิงก์ให้พนักงานตั้งรหัสเอง อนุมัติเครื่อง แล้วพนักงานฝึกเองได้จากเมนูผู้ใช้ (ไม่บังคับ)',
      minutes: '10 นาที/คน',
      done: staff,
      ready: f.totpEnabled || staff,
      waitFor: 'ทำหลังเปิด 2 ชั้น',
      href: '/settings/staff',
      cta: 'เชิญพนักงาน',
    },
    {
      // ปล่อยรถจริงคันแรกแล้ว การ์ดหายไปเอง (ร้านใช้งานแล้ว) จึงไม่มีสถานะ "เสร็จ" ให้เห็น
      key: 'release',
      title: 'ปล่อยรถคันแรกจริง',
      detail: 'ปล่อยรถคันแรกแล้วการ์ดนี้หายไปเอง',
      done: false,
      ready: fleet,
      waitFor: 'ทำหลังเพิ่มรถ',
      href: '/checkout',
      cta: 'ปล่อยเช่า',
    },
  ];
}

/** ที่เก็บว่าเจ้าของกดซ่อนการ์ดในเครื่องนี้ (แยกตามร้าน) */
export const setupHiddenKey = (orgId: string) => `rental.setupHidden.${orgId}`;
/** ร้านเคยปล่อยรถแล้ว → เครื่องนี้ไม่ต้องถามสถานะเตรียมร้านอีก */
export const setupDoneKey = (orgId: string) => `rental.setupDone.${orgId}`;
