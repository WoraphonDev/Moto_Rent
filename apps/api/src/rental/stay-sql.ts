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
 * ห้อง/วันเช็คเอาท์ของบิล · ใช้คู่กับ from(bills).innerJoin(customers) · ข้อความ SQL ด้านในเป็นค่าคงที่ ไม่มีค่าจากผู้ใช้
 * - มีสัญญาที่ยังเปิด: วันเช็คเอาท์ = วันที่เร็วที่สุดในสัญญาที่เปิด (ต้องเก็บเงินก่อนคนแรกออก) · ห้อง = ของสัญญาเปิดล่าสุด
 * - ไม่มีสัญญาเปิด: ของสัญญาล่าสุดที่ไม่ยกเลิก · บิลที่ไม่มีสัญญาเลย: ค่าของลูกค้าแบบเดิม
 */
const RENTALS_OF_BILL = `from bill_lines bl join rentals r on r.id = bl.rental_id join customers c2 on c2.id = r.customer_id
     where bl.bill_id = "bills"."id" and r.status <> 'cancelled'`;
const CHECKOUT = `coalesce(r.stay_checkout_date::text, case when not r.stay_recorded then c2.checkout_date::text end)`;
const ROOM = `coalesce(r.stay_room, case when not r.stay_recorded then c2.hotel_room end)`;
const hasOpen = sql.raw(`exists (select 1 ${RENTALS_OF_BILL} and r.status = 'active')`);
const hasRental = sql.raw(`exists (select 1 ${RENTALS_OF_BILL})`);
export const billCheckoutSql = sql<string | null>`case
  when ${hasOpen} then ${sql.raw(`(select min(${CHECKOUT}) ${RENTALS_OF_BILL} and r.status = 'active')`)}
  when ${hasRental} then ${sql.raw(`(select ${CHECKOUT} ${RENTALS_OF_BILL} order by r.start_at desc limit 1)`)}
  else ${customers.checkoutDate}::text end`;
export const billRoomSql = sql<string | null>`case
  when ${hasRental} then ${sql.raw(`(select ${ROOM} ${RENTALS_OF_BILL} order by (r.status = 'active') desc, r.start_at desc limit 1)`)}
  else ${customers.hotelRoom} end`;
