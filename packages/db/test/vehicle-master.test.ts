// ADR 0004 ขั้น 2 · ข้อมูลหลักรุ่นรถ: ร้านอ่านผ่านฟังก์ชันอย่างเดียว · คำขอเพิ่มรุ่นแยกร้าน · ทีมงานตัดสินผ่าน platform.model_request_*
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const PLATFORM_URL = process.env.DATABASE_PLATFORM_URL ?? 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let app: Db;
let platform: Db;
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
async function rejects(p: Promise<unknown>, pattern: RegExp) {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string } };
    expect(err.cause?.message ?? err.message).toMatch(pattern);
    return;
  }
  throw new Error(`expected rejection matching ${pattern}`);
}
async function shop(tag: string) {
  const o = await one<{ org_id: string; user_id: string }>(app.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  return { orgId: o.org_id, userId: o.user_id };
}
const as = (t: { orgId: string; userId: string }) => ({ orgId: t.orgId, userId: t.userId });

let a: { orgId: string; userId: string };
let b: { orgId: string; userId: string };
let typeId: string;
let honda: string;
let click: string;

beforeAll(async () => {
  app = createDb(APP_URL, 2);
  platform = createDb(PLATFORM_URL, 1);
  a = await shop('vma');
  b = await shop('vmb');
  typeId = (
    await withTenant(app, as(a), (tx) => tx.execute<{ id: string }>(sql`insert into asset_types (org_id, name, tracking, price_per_day) values (${a.orgId}, 'Click', 'unit', 25000) returning id`))
  ).rows[0]!.id;
  const cat = await withTenant(app, as(a), (tx) => tx.execute<{ model_id: string; brand_id: string; brand: string; model: string }>(sql`select * from app.vehicle_catalog()`));
  const c = cat.rows.find((r) => r.brand === 'Honda' && r.model === 'Click 125')!;
  honda = c.brand_id;
  click = c.model_id;
});
afterAll(async () => {
  await Promise.all([app.$client.end(), platform.$client.end()]);
});

describe('ร้านอ่านข้อมูลหลักได้ แก้ไม่ได้', () => {
  it('app.vehicle_catalog() คืนรุ่นที่เปิดใช้ · มี Honda Click 125 (รุ่นซีซี 125)', async () => {
    const rows = (await withTenant(app, as(a), (tx) => tx.execute<{ model: string; cc_class: number }>(sql`select * from app.vehicle_catalog() where model_id = ${click}`))).rows;
    expect(rows[0]).toMatchObject({ model: 'Click 125', cc_class: 125 });
  });
  it('role ของร้านอ่าน/เขียนตาราง platform ตรง ๆ ไม่ได้', async () => {
    await rejects(withTenant(app, as(a), (tx) => tx.execute(sql`select * from platform.vehicle_models limit 1`)), /permission denied/);
    await rejects(withTenant(app, as(a), (tx) => tx.execute(sql`insert into platform.vehicle_brands (name) values ('Fake')`)), /permission denied/);
  });
  it('ทีมงานเพิ่ม/แก้ได้ แต่ลบไม่ได้', async () => {
    const id = (await platform.execute<{ id: string }>(sql`insert into platform.vehicle_brands (name) values (${`T-${s}`}) returning id`)).rows[0]!.id;
    await platform.execute(sql`update platform.vehicle_brands set active = false where id = ${id}`);
    await rejects(platform.execute(sql`delete from platform.vehicle_brands where id = ${id}`), /permission denied/);
  });
  it('รถชี้รุ่นในข้อมูลหลักได้ (FK ข้าม schema) · ปีรุ่นนอกช่วงไม่ได้', async () => {
    await withTenant(app, as(a), (tx) => tx.execute(sql`insert into assets (org_id, asset_type_id, code, model_id, model, model_year) values (${a.orgId}, ${typeId}, ${`M${s}`}, ${click}, 'Click 125', 2023)`));
    await rejects(
      withTenant(app, as(a), (tx) => tx.execute(sql`insert into assets (org_id, asset_type_id, code, model_year) values (${a.orgId}, ${typeId}, ${`Y${s}`}, 1900)`)),
      /assets_model_year_check/,
    );
  });
});

describe('ชื่อรุ่นบนรถ + คีย์จับคู่ข้อมูลเดิม', () => {
  it('รถที่ชี้รุ่นได้ชื่อจากข้อมูลหลักเสมอ (ส่งชื่ออื่นมาก็ไม่ใช้)', async () => {
    const r = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ model: string }>(sql`insert into assets (org_id, asset_type_id, code, model_id, model) values (${a.orgId}, ${typeId}, ${`N${s}`}, ${click}, 'พิมพ์ผิด') returning model`),
      )
    ).rows[0]!;
    expect(r.model).toBe('Click 125');
  });
  it('app.vehicle_model_key ไม่สนตัวพิมพ์ ช่องว่าง สี ปี cc และ i ท้ายตัวเลข', async () => {
    const rows = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ k: string }>(sql`select app.vehicle_model_key(t) as k from unnest(array['Click125i', 'click-125 สีขาว 2019', 'CLICK 125cc black', 'Click 125']) t`),
      )
    ).rows;
    expect(new Set(rows.map((r) => r.k))).toEqual(new Set(['click125']));
  });
});

describe('คำขอเพิ่มรุ่น (org_id + RLS)', () => {
  let reqA: string;
  it('ร้าน A ขอได้ · ร้าน B มองไม่เห็นคำขอของ A', async () => {
    reqA = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ id: string }>(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by) values (${a.orgId}, ${honda}, 'Giorno Test', ${a.userId}) returning id`),
      )
    ).rows[0]!.id;
    const seen = (await withTenant(app, as(b), (tx) => tx.execute(sql`select id from vehicle_model_requests where id = ${reqA}`))).rows;
    expect(seen).toEqual([]);
  });
  it('ร้านใส่คำขอแทนร้านอื่น / ตั้งสถานะเองไม่ได้ · แก้คำขอไม่ได้', async () => {
    await rejects(
      withTenant(app, as(b), (tx) => tx.execute(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by) values (${a.orgId}, ${honda}, 'X', ${b.userId})`)),
      /row-level security/,
    );
    await rejects(
      withTenant(app, as(a), (tx) =>
        tx.execute(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by, status, resolved_at) values (${a.orgId}, ${honda}, 'X', ${a.userId}, 'approved', now())`),
      ),
      /row-level security/,
    );
    await rejects(withTenant(app, as(a), (tx) => tx.execute(sql`update vehicle_model_requests set status = 'rejected' where id = ${reqA}`)), /permission denied/);
  });
  it('รถของร้าน B ผูกคำขอของร้าน A ไม่ได้', async () => {
    const tB = (
      await withTenant(app, as(b), (tx) => tx.execute<{ id: string }>(sql`insert into asset_types (org_id, name, tracking, price_per_day) values (${b.orgId}, 'X', 'unit', 1) returning id`))
    ).rows[0]!.id;
    await rejects(
      withTenant(app, as(b), (tx) => tx.execute(sql`insert into assets (org_id, asset_type_id, code, model_request_id) values (${b.orgId}, ${tB}, ${`B${s}`}, ${reqA})`)),
      /cross_org_reference|violates foreign key/,
    );
  });
  it('ทีมงานจับคู่คำขอกับรุ่นที่มี → รถที่ผูกคำขอชี้รุ่นจริง ชื่อรุ่นเปลี่ยนตาม', async () => {
    const id = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ id: string }>(sql`insert into assets (org_id, asset_type_id, code, model, model_request_id) values (${a.orgId}, ${typeId}, ${`R${s}`}, 'Giorno Test', ${reqA}) returning id`),
      )
    ).rows[0]!.id;
    const queue = (await platform.execute<{ id: string; assets: number; shop: string }>(sql`select * from platform.model_requests('pending', 100)`)).rows;
    expect(queue.find((q) => q.id === reqA)).toMatchObject({ assets: 1 });
    const n = (await platform.execute<{ n: number }>(sql`select platform.model_request_resolve(${reqA}, null, 'matched', ${click}) as n`)).rows[0]!.n;
    expect(n).toBe(1);
    const row = (await withTenant(app, as(a), (tx) => tx.execute<{ model_id: string; model: string; model_request_id: string | null }>(sql`select model_id, model, model_request_id from assets where id = ${id}`))).rows[0];
    expect(row).toEqual({ model_id: click, model: 'Click 125', model_request_id: null });
    // ตัดสินซ้ำไม่ได้
    expect((await platform.execute<{ n: number | null }>(sql`select platform.model_request_resolve(${reqA}, null, 'rejected', null) as n`)).rows[0]!.n).toBeNull();
  });
  it('ขอแบรนด์+รุ่นเดิมซ้ำระหว่างรอตรวจไม่ได้ (ไม่สนตัวพิมพ์/ช่องว่าง) · ร้านสร้างคำขอแบบ "จากข้อมูลเดิม" ไม่ได้', async () => {
    const ins = (name: string) =>
      withTenant(app, as(a), (tx) => tx.execute(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by) values (${a.orgId}, ${honda}, ${name}, ${a.userId})`));
    await ins(`Dup ${s}`);
    await rejects(ins(` dup ${s.toUpperCase()} `), /vehicle_model_requests_pending_uniq/);
    await rejects(
      withTenant(app, as(a), (tx) => tx.execute(sql`insert into vehicle_model_requests (org_id, model_name, from_legacy, requested_by) values (${a.orgId}, 'Old', true, ${a.userId})`)),
      /row-level security/,
    );
  });
  it('ประเภท: ผูกคำขอของร้านอื่นไม่ได้ · ของนับจำนวนผูกรุ่นไม่ได้ · ทีมงานอนุมัติแล้วประเภทชี้รุ่นจริง (ชื่อประเภทไม่เปลี่ยน)', async () => {
    const req = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ id: string }>(sql`insert into vehicle_model_requests (org_id, brand_id, model_name, requested_by) values (${a.orgId}, ${honda}, ${`Type Req ${s}`}, ${a.userId}) returning id`),
      )
    ).rows[0]!.id;
    await rejects(
      withTenant(app, as(b), (tx) => tx.execute(sql`insert into asset_types (org_id, name, tracking, price_per_day, model_request_id) values (${b.orgId}, 'X', 'unit', 1, ${req})`)),
      /cross_org_reference|violates foreign key/,
    );
    await rejects(
      withTenant(app, as(a), (tx) => tx.execute(sql`insert into asset_types (org_id, name, tracking, price_per_day, model_id) values (${a.orgId}, 'Fins', 'quantity', 1, ${click})`)),
      /asset_types_model_unit_check/,
    );
    const t = (
      await withTenant(app, as(a), (tx) =>
        tx.execute<{ id: string }>(sql`insert into asset_types (org_id, name, tracking, code_prefix, price_per_day, model_request_id) values (${a.orgId}, 'ร้านตั้งเอง', 'unit', 'TR-', 1, ${req}) returning id`),
      )
    ).rows[0]!.id;
    expect((await platform.execute<{ n: number }>(sql`select platform.model_request_resolve(${req}, null, 'matched', ${click}) as n`)).rows[0]!.n).toBe(0);
    const row = (await withTenant(app, as(a), (tx) => tx.execute(sql`select name, model_id, model_request_id from asset_types where id = ${t}`))).rows[0];
    expect(row).toEqual({ name: 'ร้านตั้งเอง', model_id: click, model_request_id: null });
  });
  it('ทีมงานเปิดตารางคำขอตรง ๆ ไม่ได้ (ผ่านฟังก์ชันเท่านั้น)', async () => {
    await rejects(platform.execute(sql`select * from public.vehicle_model_requests limit 1`), /permission denied/);
  });
});
