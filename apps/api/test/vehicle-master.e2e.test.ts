// ADR 0004 ขั้น 2 · ข้อมูลหลักรุ่นรถ: ร้านเลือกแบรนด์→รุ่น · ขอเพิ่มรุ่นแล้วบันทึกรถได้ทันที · ทีมงาน (admin/support) อนุมัติ/จับคู่/ไม่เพิ่ม
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { createOperator } from '../src/ops/operators.js';
import { addStaff, json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

process.env.DATABASE_PLATFORM_URL ??= 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';

let app: INestApplication;
let pdb: Db;
let owner: Agent;
let other: Agent;
let staff: Agent;
let sup: Agent;
let bill: Agent;
const s = suffix();
let typeId = '';
let honda = '';
let click125 = '';
let pcx160 = '';

async function ops(u: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username: u, displayName: u, password: 'Ops-harbour-2026', roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username: u, password: 'Ops-harbour-2026' });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  other = await signupShop(app, `${s}o`);
  staff = await addStaff(app, owner, `vm.${s}`);
  sup = await ops(`vms.${s}`, ['support']);
  bill = await ops(`vmb.${s}`, ['billing']);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Scooter', tracking: 'unit', codePrefix: 'S-', pricePerDay: 25_000 })).body.id;
  const cat = (await owner.get('/v1/vehicle-catalog')).body as { brands: Array<{ id: string; name: string }>; models: Array<{ id: string; brandId: string; name: string }> };
  honda = cat.brands.find((b) => b.name === 'Honda')!.id;
  click125 = cat.models.find((m) => m.brandId === honda && m.name === 'Click 125')!.id;
  pcx160 = cat.models.find((m) => m.brandId === honda && m.name === 'PCX 160')!.id;
});
afterAll(async () => {
  await pdb.$client.end();
  await app.close();
});

describe('ประเภทเลือกรุ่นรถ (mock เพิ่มประเภท 3 ธ.ค. 2569)', () => {
  let typed = '';
  it('เพิ่มประเภทพร้อมรุ่น → รถที่เพิ่มโดยไม่เลือกรุ่นได้รุ่นของประเภท · เลือกรุ่นเองได้', async () => {
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Honda Click 125', tracking: 'unit', codePrefix: 'CK-', pricePerDay: 25_000, modelId: click125 });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ modelId: click125, modelRequestId: null });
    typed = t.body.id;
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typed, plate: `T1${s}` })).body).toMatchObject({ modelId: click125, model: 'Click 125' });
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typed, modelId: pcx160 })).body).toMatchObject({ modelId: pcx160 });
    const bulk = await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typed, count: 2 });
    expect(bulk.status).toBe(201);
    const rows = (await owner.get('/v1/assets')).body as Array<{ id: string; modelId: string | null }>;
    for (const c of bulk.body.created as Array<{ id: string }>) expect(rows.find((r) => r.id === c.id)?.modelId).toBe(click125);
    // เลือก "ไม่มีรุ่น" เอง (null) = ไม่ใช้รุ่นตามประเภท
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typed, modelId: null })).body).toMatchObject({ modelId: null, model: null });
    // ประเภทไม่ผูกรุ่น = รถไม่มีรุ่น (เหมือนเดิม)
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId })).body).toMatchObject({ modelId: null });
  });
  it('ของนับจำนวนผูกรุ่นไม่ได้ · ส่งทั้งรุ่นและคำขอไม่ได้ · พนักงานแก้รุ่นของประเภทไม่ได้', async () => {
    expect((await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 5_000, modelId: click125 })).body).toMatchObject({ error: 'type_not_unit' });
    expect((await owner.post('/v1/asset-types').set(json).send({ name: 'X', tracking: 'unit', codePrefix: 'XX-', pricePerDay: 1, modelId: click125, newModel: { brandId: honda, name: 'Y' } })).status).toBe(400);
    expect((await staff.patch(`/v1/asset-types/${typed}`).set(json).send({ modelId: pcx160 })).status).toBe(403);
  });
  it('ขอเพิ่มรุ่นตอนเพิ่มประเภท → รอทีมงานตรวจ · รถใหม่ผูกคำขอเดียวกัน · ทีมงานจับคู่แล้วประเภทชี้รุ่นจริง', async () => {
    const t = await owner.post('/v1/asset-types').set(json).send({ name: 'ATV 300', tracking: 'unit', codePrefix: 'AT-', pricePerDay: 120_000, newModel: { brandName: `Linhai ${s}`, name: 'ATV 300' } });
    expect(t.status).toBe(201);
    expect(t.body.modelRequestId).toBeTruthy();
    const listed = ((await owner.get('/v1/asset-types')).body as Array<{ id: string; modelRequestStatus: string | null; modelRequestName: string | null }>).find((x) => x.id === t.body.id);
    expect(listed).toMatchObject({ modelRequestStatus: 'pending', modelRequestName: 'ATV 300' });
    const v = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
    expect(v.body).toMatchObject({ model: 'ATV 300', modelRequestId: t.body.modelRequestId });
    expect((await sup.post(`/v1/ops/master/requests/${t.body.modelRequestId}`).set(json).send({ action: 'match', modelId: pcx160 })).status).toBeLessThan(300);
    const after = ((await owner.get('/v1/asset-types')).body as Array<{ id: string; modelId: string | null; modelRequestId: string | null; name: string }>).find((x) => x.id === t.body.id);
    expect(after).toMatchObject({ name: 'ATV 300', modelId: pcx160, modelRequestId: null });
  });
  it('ประเภทเดิมที่รถทุกคันเป็นรุ่นเดียวกัน → ระบบเสนอรุ่น · เจ้าของกดใช้ · เลิกผูกได้', async () => {
    const t = (await owner.post('/v1/asset-types').set(json).send({ name: 'Old', tracking: 'unit', codePrefix: 'OL-', pricePerDay: 1 })).body.id;
    await owner.post('/v1/assets').set(json).send({ assetTypeId: t, modelId: pcx160 });
    await owner.post('/v1/assets').set(json).send({ assetTypeId: t, modelId: pcx160 });
    const find = async () => ((await owner.get('/v1/asset-types')).body as Array<{ id: string; suggestedModelId: string | null; modelId: string | null }>).find((x) => x.id === t)!;
    expect((await find()).suggestedModelId).toBe(pcx160);
    expect((await owner.patch(`/v1/asset-types/${t}`).set(json).send({ modelId: pcx160 })).status).toBe(200);
    expect(await find()).toMatchObject({ modelId: pcx160, suggestedModelId: null });
    // ส่งรุ่นเดิมซ้ำ = ไม่เปลี่ยน · null = เลิกผูก
    expect((await owner.patch(`/v1/asset-types/${t}`).set(json).send({ modelId: pcx160 })).status).toBe(200);
    expect((await owner.patch(`/v1/asset-types/${t}`).set(json).send({ modelId: null })).body).toMatchObject({ modelId: null });
  });
});

describe('ร้าน: แบรนด์ → รุ่นจากข้อมูลหลัก', () => {
  it('ทุกคนในร้านอ่านรายการได้ · มีข้อมูลตั้งต้นจากผู้ผลิต', async () => {
    const cat = (await staff.get('/v1/vehicle-catalog')).body;
    expect(cat.brands.map((b: { name: string }) => b.name)).toEqual(expect.arrayContaining(['Honda', 'Yamaha', 'Vespa']));
    expect(cat.models.length).toBeGreaterThan(100);
  });
  it('เพิ่มรถด้วยรุ่นจากรายการ → ชื่อรุ่นมาจากข้อมูลหลัก · ปีรุ่นเก็บที่คัน', async () => {
    const r = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: click125, modelYear: 2023, color: 'ขาว' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ modelId: click125, model: 'Click 125', modelYear: 2023 });
  });
  it('รุ่นที่ไม่มี / ปีรุ่นเกินปีหน้า / ส่งทั้งรุ่นและคำขอ = 400', async () => {
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: '00000000-0000-7000-8000-000000000000' })).body).toMatchObject({ error: 'model_not_found' });
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelYear: new Date().getFullYear() + 2 })).status).toBe(400);
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: click125, newModel: { brandId: honda, name: 'X' } })).status).toBe(400);
  });
  it('พนักงานเปลี่ยนรุ่นของรถไม่ได้', async () => {
    const id = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: click125 })).body.id;
    expect((await staff.patch(`/v1/assets/${id}`).set(json).send({ modelId: pcx160 })).status).toBe(403);
  });
  it('เจ้าของเปลี่ยนรุ่น/ปีรุ่น · ส่งรุ่นเดิมกลับมาพร้อมแก้ช่องอื่นได้', async () => {
    const id = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: click125 })).body.id;
    expect((await owner.patch(`/v1/assets/${id}`).set(json).send({ modelId: pcx160, modelYear: 2024 })).body).toMatchObject({ model: 'PCX 160', modelYear: 2024 });
    expect((await owner.patch(`/v1/assets/${id}`).set(json).send({ modelId: pcx160, plate: 'กข 4321' })).status).toBe(200);
  });
});

describe('ร้านขอเพิ่มรุ่น → ทีมงานตัดสิน', () => {
  it('ขอเพิ่มรุ่นแล้วบันทึกรถได้ทันที · รุ่นแสดงชื่อที่ขอ + สถานะรอตรวจ · ขอชื่อเดิมซ้ำใช้คำขอเดิม', async () => {
    const a1 = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: `Click 110i ${s}`, note: 'รุ่นเก่า 2015' } });
    expect(a1.status).toBe(201);
    expect(a1.body).toMatchObject({ model: `Click 110i ${s}`, modelId: null });
    const a2 = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: `click 110I ${s.toUpperCase()}` } });
    expect(a2.body.modelRequestId).toBe(a1.body.modelRequestId);
    const list = (await owner.get('/v1/assets')).body as Array<{ id: string; modelRequestStatus: string | null }>;
    expect(list.find((x) => x.id === a1.body.id)?.modelRequestStatus).toBe('pending');
    expect((await owner.get('/v1/vehicle-catalog')).body.pendingRequests).toEqual([expect.objectContaining({ modelName: `Click 110i ${s}`, status: 'pending' })]);
  });
  it('แก้แค่ปีรุ่น = รุ่นและคำขอเดิมคงอยู่ · ส่งรุ่นเดิมอย่างเดียว = ไม่เปลี่ยน (ไม่ใช่ 500)', async () => {
    const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: `Year ${s}` } })).body;
    const y = await owner.patch(`/v1/assets/${a.id}`).set(json).send({ modelYear: 2020 });
    expect(y.body).toMatchObject({ model: `Year ${s}`, modelRequestId: a.modelRequestId, modelYear: 2020 });
    const b = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: click125 })).body;
    const same = await owner.patch(`/v1/assets/${b.id}`).set(json).send({ modelId: click125 });
    expect(same.status).toBe(200);
    expect(same.body).toMatchObject({ modelId: click125, model: 'Click 125' });
  });
  it('ร้านอื่นไม่เห็นคำขอ · พนักงานขอเพิ่มรุ่นไม่ได้ (เพิ่มรถไม่ได้อยู่แล้ว)', async () => {
    expect((await other.get('/v1/vehicle-catalog')).body.pendingRequests).toEqual([]);
    expect((await staff.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: 'Y' } })).status).toBe(403);
  });
  it('ทีมงานฝ่ายบิลเข้าหน้าข้อมูลหลักไม่ได้ · ซัพพอร์ตเห็นคิว (ชื่อร้าน + จำนวนรถที่รอ)', async () => {
    expect((await bill.get('/v1/ops/master/requests')).status).toBe(403);
    const q = (await sup.get('/v1/ops/master/requests?status=pending')).body.rows as Array<{ modelName: string; assets: number; brand: string }>;
    expect(q.find((r) => r.modelName === `Click 110i ${s}`)).toMatchObject({ brand: 'Honda', assets: 2 });
  });
  it('อนุมัติเป็นรุ่นใหม่ → รุ่นเข้าข้อมูลหลัก · รถทั้ง 2 คันชี้รุ่นจริง · ตัดสินซ้ำไม่ได้', async () => {
    const q = (await sup.get('/v1/ops/master/requests?status=pending')).body.rows as Array<{ id: string; modelName: string }>;
    const req = q.find((r) => r.modelName === `Click 110i ${s}`)!;
    const r = await sup.post(`/v1/ops/master/requests/${req.id}`).set(json).send({ action: 'approve', name: `Click 110 ${s}`, category: 'scooter', ccClass: 110 });
    expect(r.body).toMatchObject({ status: 'approved', assets: 2 });
    const list = (await owner.get('/v1/assets')).body as Array<{ model: string; modelId: string | null; modelRequestStatus: string | null }>;
    expect(list.filter((x) => x.modelId === r.body.modelId).map((x) => x.model)).toEqual([`Click 110 ${s}`, `Click 110 ${s}`]);
    expect((await owner.get('/v1/vehicle-catalog')).body.models.some((m: { id: string }) => m.id === r.body.modelId)).toBe(true);
    expect((await sup.post(`/v1/ops/master/requests/${req.id}`).set(json).send({ action: 'reject' })).status).toBe(409);
  });
  it('แบรนด์ที่ร้านพิมพ์ใหม่ + จับคู่กับรุ่นที่มี · ไม่เพิ่ม = รถคงชื่อที่ขอ สถานะไม่เพิ่ม', async () => {
    const m = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandName: `Linhai-${s}`, name: `ATV 300 ${s}` } });
    const n = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: `PCX160 ABS ${s}` } });
    const q = (await sup.get('/v1/ops/master/requests?status=pending')).body.rows as Array<{ id: string; modelName: string; brand: string }>;
    const atv = q.find((r) => r.modelName === `ATV 300 ${s}`)!;
    expect(atv.brand).toBe(`Linhai-${s}`);
    expect((await sup.post(`/v1/ops/master/requests/${atv.id}`).set(json).send({ action: 'reject' })).body).toMatchObject({ status: 'rejected' });
    const pcx = q.find((r) => r.modelName === `PCX160 ABS ${s}`)!;
    expect((await sup.post(`/v1/ops/master/requests/${pcx.id}`).set(json).send({ action: 'match', modelId: pcx160 })).body).toMatchObject({ status: 'matched', assets: 1 });
    const list = (await owner.get('/v1/assets')).body as Array<{ id: string; model: string; modelId: string | null; modelRequestStatus: string | null }>;
    expect(list.find((x) => x.id === m.body.id)).toMatchObject({ model: `ATV 300 ${s}`, modelId: null, modelRequestStatus: 'rejected' });
    expect(list.find((x) => x.id === n.body.id)).toMatchObject({ model: 'PCX 160', modelId: pcx160, modelRequestStatus: null });
  });
});

describe('ทีมงานดูแลข้อมูลหลัก', () => {
  it('เพิ่มรุ่น · เปลี่ยนชื่อรุ่นแล้วชื่อบนรถของร้านเปลี่ยนตาม · ปิดใช้แล้วร้านเลือกไม่ได้ (รถเดิมยังอยู่)', async () => {
    const add = await sup.post('/v1/ops/master/models').set(json).send({ brandId: honda, name: `Test ${s}`, category: 'scooter', ccClass: 125 });
    expect(add.status).toBe(201);
    const id = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: add.body.id })).body.id;
    await sup.patch(`/v1/ops/master/models/${add.body.id}`).set(json).send({ name: `Test ${s} R` });
    expect(((await owner.get('/v1/assets')).body as Array<{ id: string; model: string }>).find((x) => x.id === id)?.model).toBe(`Test ${s} R`);
    await sup.patch(`/v1/ops/master/models/${add.body.id}`).set(json).send({ active: false });
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, modelId: add.body.id })).body).toMatchObject({ error: 'model_not_found' });
    const m = (await sup.get('/v1/ops/master/models')).body.models.find((x: { id: string }) => x.id === add.body.id);
    expect(m).toMatchObject({ active: false, assets: 1, shops: 1 });
  });
  it('รุ่น/แบรนด์ที่ไม่มีหรือปิดใช้ = 400 (ไม่ใช่ 500)', async () => {
    const ghost = '00000000-0000-7000-8000-000000000000';
    expect((await sup.post('/v1/ops/master/models').set(json).send({ brandId: ghost, name: `G ${s}`, category: 'scooter' })).body).toMatchObject({ error: 'brand_not_found' });
    await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, newModel: { brandId: honda, name: `Ghost ${s}` } });
    const q = (await sup.get('/v1/ops/master/requests?status=pending')).body.rows as Array<{ id: string; modelName: string }>;
    const req = q.find((r) => r.modelName === `Ghost ${s}`)!;
    expect((await sup.post(`/v1/ops/master/requests/${req.id}`).set(json).send({ action: 'match', modelId: ghost })).body).toMatchObject({ error: 'model_not_found' });
    expect((await sup.post(`/v1/ops/master/requests/${req.id}`).set(json).send({ action: 'approve', name: 'G', category: 'scooter', brandId: ghost })).body).toMatchObject({ error: 'brand_not_found' });
  });
  it('คำขอที่ย้ายจากข้อมูลเดิม (ไม่รู้แบรนด์): อนุมัติต้องเลือกแบรนด์ · ทีมงานเลือกแบรนด์ได้', async () => {
    const assetId = (await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId })).body.id as string;
    const odb = createDb(process.env.DATABASE_OWNER_URL!, 1);
    try {
      const { org_id, user_id } = (await odb.execute<{ org_id: string; user_id: string }>(
        sql`select a.org_id, m.user_id from assets a join memberships m on m.org_id = a.org_id and m.role = 'owner' where a.id = ${assetId}`,
      )).rows[0]!;
      const reqId = (await odb.execute<{ id: string }>(
        sql`insert into vehicle_model_requests (org_id, model_name, from_legacy, requested_by) values (${org_id}, ${`ATV ${s}`}, true, ${user_id}) returning id`,
      )).rows[0]!.id;
      await odb.execute(sql`select set_config('app.org_id', ${org_id}, false)`);
      await odb.execute(sql`update assets set model = ${`ATV ${s}`}, model_request_id = ${reqId} where id = ${assetId}`);
      const q = (await sup.get('/v1/ops/master/requests?status=pending')).body.rows as Array<{ id: string; brand: string | null }>;
      expect(q.find((r) => r.id === reqId)).toMatchObject({ brand: null });
      expect((await sup.post(`/v1/ops/master/requests/${reqId}`).set(json).send({ action: 'approve', name: `ATV ${s}`, category: 'atv' })).body).toMatchObject({ error: 'brand_required' });
      const ok = await sup.post(`/v1/ops/master/requests/${reqId}`).set(json).send({ action: 'approve', name: `ATV ${s}`, category: 'atv', ccClass: 150, brandId: honda });
      expect(ok.body).toMatchObject({ status: 'approved', assets: 1 });
      expect(((await owner.get('/v1/assets')).body as Array<{ id: string; modelId: string | null }>).find((x) => x.id === assetId)?.modelId).toBe(ok.body.modelId);
    } finally {
      await odb.$client.end();
    }
  });
  it('ชื่อรุ่นซ้ำในแบรนด์เดียวกัน = 409', async () => {
    expect((await sup.post('/v1/ops/master/models').set(json).send({ brandId: honda, name: 'click 125', category: 'scooter' })).status).toBe(409);
  });
});
