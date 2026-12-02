// ADR 0004 ขั้น 2 · ย้ายรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (migration 0091 · app.import_legacy_vehicle_models) · ผู้ตรวจอิสระรอบ 2
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let app: Db;
let owner: Db;
let t: { orgId: string; userId: string };
type Row = { code: string; model: string | null; model_id: string | null; model_request_id: string | null; legacy_model: string | null; color: string | null; model_year: number | null };
let rows: Map<string, Row>;
let result: { linked: number; queued: number; left_as_text: number };
let shopReq: string;

beforeAll(async () => {
  app = createDb(APP_URL, 1);
  owner = createDb(OWNER_URL, 1);
  const o = (await app.execute<{ org_id: string; user_id: string }>(sql`select * from auth.create_org(${`lg-${s}`}, 'lg', ${`lg.o.${s}`}, 'o', null, 'h')`)).rows[0]!;
  t = { orgId: o.org_id, userId: o.user_id };
  await withTenant(app, t, async (tx) => {
    const bike = (await tx.execute<{ id: string }>(sql`insert into asset_types (org_id, name, tracking, price_per_day, service_interval_km) values (${t.orgId}, 'Bike', 'unit', 25000, 3000) returning id`)).rows[0]!.id;
    const gear = (await tx.execute<{ id: string }>(sql`insert into asset_types (org_id, name, tracking, price_per_day) values (${t.orgId}, 'Gear', 'unit', 5000) returning id`)).rows[0]!.id;
    const honda = (await tx.execute<{ brand_id: string }>(sql`select brand_id from app.vehicle_brands() where brand = 'Honda'`)).rows[0]!.brand_id;
    const add = (code: string, type: string, model: string, color: string | null = null) =>
      tx.execute(sql`insert into assets (org_id, asset_type_id, code, model, color) values (${t.orgId}, ${type}, ${code}, ${model}, ${color})`);
    await add('A1', bike, 'Click125i ขาว 2019', ''); // จับคู่ได้ · สี/ปีย้ายไปช่องของมัน (สีว่าง '' นับเป็นว่าง)
    await add('A2', bike, 'PCX 160 มือสอง'); // มีคำไทยอื่น → เข้าคิว
    await add('A3', bike, 'Moto Q9 ดำ'); // 2 คันชื่อเดียวกันต่างสี → คำขอเดียว ชื่อไม่มีสี
    await add('A4', bike, 'moto q9 แดง', 'เขียว'); // สีเดิมมีแล้ว ไม่ทับ
    await add('A5', bike, 'Honda Dream X'); // เดาแบรนด์ได้ · ชนคำขอเดิมของร้าน → ใช้คำขอเดิม
    await add('A6', gear, 'Suunto Zoop'); // อุปกรณ์ดำน้ำ → ไม่แตะ
    await add('A7', bike, 'Click 125'); // ปลดระวางแล้ว → ไม่แตะ
    await add('A8', bike, 'CUV e: ไฟฟ้า'); // มีในรายการ Honda · "ไฟฟ้า" ไม่ใช่สีฟ้า
    await tx.execute(sql`update assets set status = 'retired' where org_id = ${t.orgId} and code = 'A7'`);
    shopReq = (
      await tx.execute<{ id: string }>(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by) values (${t.orgId}, ${honda}, 'honda dream x', ${t.userId}) returning id`)
    ).rows[0]!.id;
  });
  result = (await owner.execute<typeof result>(sql`select * from app.import_legacy_vehicle_models(${t.orgId})`)).rows[0]!;
  const all = await withTenant(app, t, (tx) => tx.execute<Row>(sql`select code, model, model_id, model_request_id, legacy_model, color, model_year from assets order by code`));
  rows = new Map(all.rows.map((r) => [r.code, r]));
});
afterAll(async () => {
  await Promise.all([app.$client.end(), owner.$client.end()]);
});

describe('import_legacy_vehicle_models', () => {
  it('นับ: จับคู่ 2 · เข้าคิว 4 · คงข้อความ 1 (ปลดระวางไม่นับ)', () => {
    expect(result).toEqual({ linked: 2, queued: 4, left_as_text: 1 });
  });
  it('จับคู่ได้: ชื่อจากรายการ · ข้อความเดิมเก็บไว้ · สี/ปีย้ายไปช่องที่ว่าง', () => {
    expect(rows.get('A1')).toMatchObject({ model: 'Click 125', legacy_model: 'Click125i ขาว 2019', color: 'ขาว', model_year: 2019 });
    expect(rows.get('A1')!.model_id).not.toBeNull();
  });
  it('มีคำไทยอื่น ("มือสอง") ไม่จับคู่เอง เข้าคิวให้คนดู', () => {
    expect(rows.get('A2')).toMatchObject({ model_id: null, legacy_model: 'PCX 160 มือสอง' });
    expect(rows.get('A2')!.model_request_id).not.toBeNull();
  });
  it('ชื่อเดียวกันต่างสี = คำขอเดียว ชื่อไม่มีสี · สีเดิมที่มีแล้วไม่ทับ', async () => {
    const a3 = rows.get('A3')!;
    const a4 = rows.get('A4')!;
    expect(a3.model_request_id).toBe(a4.model_request_id);
    expect([a3.color, a4.color]).toEqual(['ดำ', 'เขียว']);
    const r = (await withTenant(app, t, (tx) => tx.execute<{ model_name: string; note: string; from_legacy: boolean }>(sql`select model_name, note, from_legacy from vehicle_model_requests where id = ${a3.model_request_id}`))).rows[0]!;
    expect(r).toMatchObject({ model_name: 'Moto Q9', from_legacy: true });
    expect(r.note).toContain('Moto Q9 ดำ');
  });
  it('ชนคำขอที่ร้านขอไว้แล้ว = ใช้คำขอเดิม', () => {
    expect(rows.get('A5')!.model_request_id).toBe(shopReq);
  });
  it('อุปกรณ์ที่ไม่ใช่รถ · รถปลดระวาง: ไม่แตะ', () => {
    expect(rows.get('A6')).toMatchObject({ model: 'Suunto Zoop', model_request_id: null, legacy_model: null });
    expect(rows.get('A7')).toMatchObject({ model: 'Click 125', model_id: null, legacy_model: null });
  });
  it('"CUV e: ไฟฟ้า" จับคู่รุ่นได้ · "ไฟฟ้า" ไม่ถูกอ่านเป็นสีฟ้า', () => {
    expect(rows.get('A8')).toMatchObject({ color: null, legacy_model: 'CUV e: ไฟฟ้า' });
    expect(rows.get('A8')!.model_id).not.toBeNull();
  });
  it('ร้าน (rental_app) เรียกฟังก์ชันย้ายข้อมูลเองไม่ได้', async () => {
    await expect(withTenant(app, t, (tx) => tx.execute(sql`select * from app.import_legacy_vehicle_models(${t.orgId})`))).rejects.toThrow();
  });
});
