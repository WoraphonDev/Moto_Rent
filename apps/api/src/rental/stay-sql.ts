import { customers, rentals } from '@rental/db';
import { sql } from 'drizzle-orm';

/** ชื่อที่พักคู่ค้าที่ migration 0057/0058 สร้างจากข้อมูลเดิม (เลขห้องของลูกค้า) */
export const LEGACY_STAY_NAME = 'โรงแรมคู่ค้า (ย้ายจากข้อมูลเดิม)';

/**
 * ห้อง/วันเช็คเอาท์ของสัญญา (ช่วง 2a: อยู่ที่สัญญา)
 * สัญญาที่ไม่มีข้อมูลที่พัก หรือมาจากข้อมูลเดิม ใช้ค่าของลูกค้าแบบเดิม (ผลบนจอเท่าเดิม)
 * สัญญาใหม่ที่ระบุที่พักแล้ว ไม่ดึงห้องเก่าของลูกค้ามาปน
 */
const legacyRow = sql`(${rentals.stayName} is null or ${rentals.stayName} = ${LEGACY_STAY_NAME})`;
export const stayRoomSql = sql<string | null>`coalesce(${rentals.stayRoom}, case when ${legacyRow} then ${customers.hotelRoom} end)`;
export const stayCheckoutSql = sql<string | null>`coalesce(${rentals.stayCheckoutDate}::text, case when ${legacyRow} then ${customers.checkoutDate}::text end)`;

/**
 * ห้อง/วันเช็คเอาท์ของบิล = จากสัญญาในบิล (สัญญาล่าสุด · เช็คเอาท์วันที่ช้าสุด) · บิลที่ไม่มีสัญญาใช้ค่าของลูกค้าแบบเดิม
 * ใช้คู่กับ from(bills).innerJoin(customers)
 */
const billRentalRows = (pick: string) =>
  sql.raw(`(select ${pick} from bill_lines bl join rentals r on r.id = bl.rental_id join customers c2 on c2.id = r.customer_id
     where bl.bill_id = "bills"."id" and r.status <> 'cancelled'`);
const legacyR = `(r.stay_name is null or r.stay_name = '${LEGACY_STAY_NAME}')`;
const hasRental = sql`exists (select 1 from bill_lines bl where bl.bill_id = ${sql.raw('"bills"."id"')} and bl.rental_id is not null)`;
export const billCheckoutSql = sql<string | null>`coalesce(${billRentalRows(`max(coalesce(r.stay_checkout_date::text, case when ${legacyR} then c2.checkout_date::text end))`)}), case when not ${hasRental} then ${customers.checkoutDate}::text end)`;
export const billRoomSql = sql<string | null>`coalesce(${billRentalRows(`coalesce(r.stay_room, case when ${legacyR} then c2.hotel_room end)`)} order by r.start_at desc limit 1), case when not ${hasRental} then ${customers.hotelRoom} end)`;
