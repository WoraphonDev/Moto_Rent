import { customers, rentals } from '@rental/db';
import { sql } from 'drizzle-orm';

/** ชื่อที่พักคู่ค้าที่ migration 0057/0058 สร้างจากข้อมูลเดิม (เลขห้องของลูกค้า) */
export const LEGACY_STAY_NAME = 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)';

/**
 * ห้อง/วันเช็คเอาท์ของสัญญา (ช่วง 2a: อยู่ที่สัญญา)
 * สัญญาก่อนช่วง 2a (stay_recorded = false) ใช้ค่าของลูกค้าแบบเดิม (ผลบนจอเท่าเดิม)
 * สัญญาที่บันทึกที่พักแล้ว (ระบุหรือไม่ระบุก็ตาม) ไม่ดึงห้องเก่าของลูกค้ามาปน
 */
export const stayRoomSql = sql<string | null>`coalesce(${rentals.stayRoom}, case when not ${rentals.stayRecorded} then ${customers.hotelRoom} end)`;
export const stayCheckoutSql = sql<string | null>`coalesce(${rentals.stayCheckoutDate}::text, case when not ${rentals.stayRecorded} then ${customers.checkoutDate}::text end)`;

/**
 * ห้อง/วันเช็คเอาท์ของบิล = ของสัญญาในบิลที่ยังเปิดอยู่ (ถ้าไม่มี ใช้สัญญาล่าสุดที่ไม่ยกเลิก) · บิลที่ไม่มีสัญญาใช้ค่าของลูกค้าแบบเดิม
 * ใช้คู่กับ from(bills).innerJoin(customers) · ข้อความ SQL ด้านในเป็นค่าคงที่ ไม่มีค่าจากผู้ใช้
 */
const fromBillRental = (value: string) =>
  sql.raw(`(select ${value} from bill_lines bl join rentals r on r.id = bl.rental_id join customers c2 on c2.id = r.customer_id
     where bl.bill_id = "bills"."id" and r.status <> 'cancelled'
     order by (r.status = 'active') desc, r.start_at desc limit 1)`);
const hasRental = sql.raw(`exists (select 1 from bill_lines bl join rentals r on r.id = bl.rental_id where bl.bill_id = "bills"."id" and r.status <> 'cancelled')`);
export const billCheckoutSql = sql<string | null>`coalesce(${fromBillRental(`coalesce(r.stay_checkout_date::text, case when not r.stay_recorded then c2.checkout_date::text end)`)}, case when not ${hasRental} then ${customers.checkoutDate}::text end)`;
export const billRoomSql = sql<string | null>`coalesce(${fromBillRental(`coalesce(r.stay_room, case when not r.stay_recorded then c2.hotel_room end)`)}, case when not ${hasRental} then ${customers.hotelRoom} end)`;
