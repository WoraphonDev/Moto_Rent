/**
 * ลูกค้าไทย/ต่างชาติ และทริป (หน้าตาใหม่ ช่วง 2a · เจ้าของอนุมัติ 25 พ.ย. 2569)
 * - หาลูกค้าซ้ำจากเลขเอกสาร (พาสปอร์ต/บัตรประชาชน) และเบอร์โทร
 * - เลขเอกสารบนจอแสดงแค่ 4 ตัวท้าย (ข้อมูลส่วนบุคคล)
 * - ทริป: สัญญาที่ห่างกันไม่เกิน 7 วัน = ทริปเดียว · "กลับมาเช่า" = มากกว่า 1 ทริป
 */

/** เลขเอกสารเทียบกันได้: ตัวอักษรใหญ่ ตัดช่องว่าง/ขีด · ว่าง = null */
export function normalizeDocNo(no: string | null | undefined): string | null {
  const v = (no ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return v.length >= 4 ? v : null;
}

/**
 * เบอร์โทรเทียบกันได้: เหลือแต่ตัวเลข · เบอร์ไทยขึ้นต้น 0 แปลงเป็น 66 (0812345678 = +66812345678)
 * สั้นกว่า 8 หลัก = ไม่ใช้เทียบ (กันจับคู่ผิด)
 */
export function normalizePhone(phone: string | null | undefined): string | null {
  let d = (phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^0\d{8,9}$/.test(d)) d = `66${d.slice(1)}`;
  else if (/^660\d{8,9}$/.test(d)) d = `66${d.slice(3)}`;
  return d.length >= 8 ? d : null;
}

/** แสดงเลขเอกสารแค่ 4 ตัวท้าย */
export function maskDocNo(no: string | null | undefined): string | null {
  const v = normalizeDocNo(no);
  return v ? `••••${v.slice(-4)}` : null;
}

export const TRIP_GAP_DAYS = 7;

export interface TripRental {
  id: string;
  startAt: Date;
  /** วันคืนจริง หรือวันครบกำหนดถ้ายังไม่คืน */
  endAt: Date;
}

export interface Trip {
  startAt: Date;
  endAt: Date;
  rentalIds: string[];
}

/** รวมสัญญาเป็นทริป: เริ่มสัญญาใหม่ห่างจากจบทริปก่อนไม่เกิน 7 วัน = ทริปเดียวกัน (สัญญายกเลิกไม่ต้องส่งมา) */
export function groupTrips(rentals: TripRental[], gapDays = TRIP_GAP_DAYS): Trip[] {
  const gap = gapDays * 86_400_000;
  const sorted = [...rentals].sort((a, b) => a.startAt.getTime() - b.startAt.getTime() || a.id.localeCompare(b.id));
  const trips: Trip[] = [];
  for (const r of sorted) {
    const last = trips[trips.length - 1];
    if (last && r.startAt.getTime() - last.endAt.getTime() <= gap) {
      last.rentalIds.push(r.id);
      if (r.endAt > last.endAt) last.endAt = r.endAt;
    } else {
      trips.push({ startAt: r.startAt, endAt: r.endAt, rentalIds: [r.id] });
    }
  }
  return trips;
}

/** กลับมาเช่า = มีมากกว่า 1 ทริป */
export function isReturning(trips: Trip[]): boolean {
  return trips.length > 1;
}
