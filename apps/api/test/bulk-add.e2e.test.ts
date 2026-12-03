// ร้านเปิดใช้เอง ส่วนที่ 1–2: เพิ่มรถหลายคัน (POST /v1/assets/bulk) + จดการสั่งพิมพ์สติกเกอร์ (POST /v1/assets/qr-printed)
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
let typeId: string;
let click125: string;
const s = suffix();

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, `ba${s}`);
  staff = await addStaff(app, owner, `ba.staff.${s}`);
  other = await signupShop(app, `bo${s}`);
  typeId = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 })).body.id;
  const cat = (await owner.get('/v1/vehicle-catalog')).body as { brands: Array<{ id: string; name: string }>; models: Array<{ id: string; brandId: string; name: string }> };
  const honda = cat.brands.find((b) => b.name === 'Honda')!.id;
  click125 = cat.models.find((m) => m.brandId === honda && m.name === 'Click 125')!.id;
});
afterAll(async () => {
  await app.close();
});

describe('POST /v1/assets/bulk', () => {
  it('วางทะเบียน: เพิ่มคันที่ถูกต้อง · ข้ามคันซ้ำ (กันเอง/กับรถในร้าน) · รหัสรันต่อ · ประวัติ 1 รายการ', async () => {
    const one = await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId, plate: '1กข 1234' });
    expect(one.body.code).toBe('C-01');

    const r = await owner
      .post('/v1/assets/bulk')
      .set(json)
      .send({ assetTypeId: typeId, modelId: click125, modelYear: 2023, color: 'ดำ', plates: ['1กข 1235', '  1กข   1236 ', '1กข-1234', '1กข 1235', '', '1กค 5501 สุราษฎร์ธานี ยาวเกิน'] });
    expect(r.status).toBe(201);
    expect(r.body.created.map((x: { code: string; plate: string }) => [x.code, x.plate])).toEqual([
      ['C-02', '1กข 1235'],
      ['C-03', '1กข 1236'],
    ]);
    expect(r.body.skipped).toEqual([
      { plate: '1กข-1234', issue: 'dup_existing' },
      { plate: '1กข 1235', issue: 'dup_line' },
      { plate: '1กค 5501 สุราษฎร์ธานี ยาวเกิน', issue: 'too_long' },
    ]);

    const list = (await owner.get('/v1/assets')).body as Array<{ code: string; modelId: string; modelYear: number; color: string; qrPrintedAt: string | null }>;
    const c3 = list.find((a) => a.code === 'C-03')!;
    expect(c3).toMatchObject({ modelId: click125, modelYear: 2023, color: 'ดำ', qrPrintedAt: null });

    const audit = await owner.get('/v1/audit?action=asset.bulk_created');
    expect(audit.body.items).toHaveLength(1);
    expect(JSON.stringify(audit.body.items[0])).toContain('C-03');
    expect((await owner.get('/v1/audit?action=asset.created')).body.items).toHaveLength(1);
  });

  it('ยังไม่มีทะเบียน: ใส่จำนวนคัน → ได้รหัสต่อเนื่อง ทะเบียนว่าง', async () => {
    const r = await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 3 });
    expect(r.status).toBe(201);
    expect(r.body.created.map((x: { code: string; plate: string | null }) => [x.code, x.plate])).toEqual([
      ['C-04', null],
      ['C-05', null],
      ['C-06', null],
    ]);
  });

  it('ทุกบรรทัดซ้ำ → 400 nothing_to_add บอกเหตุผล · ไม่มีรถเพิ่ม', async () => {
    const before = (await owner.get('/v1/assets')).body.length;
    const r = await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, plates: ['1กข1234', '1กข 1235'] });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('nothing_to_add');
    expect((await owner.get('/v1/assets')).body.length).toBe(before);
  });

  it('ข้อมูลผิด → 400: เกิน 100 คัน · ส่งทั้งทะเบียนและจำนวน · ไม่ส่งทั้งสองอย่าง · ประเภทนับจำนวน', async () => {
    const plates = Array.from({ length: 101 }, (_, i) => `X ${i}`);
    expect((await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, plates })).status).toBe(400);
    expect((await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 101 })).status).toBe(400);
    expect((await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 2, plates: ['A 1'] })).status).toBe(400);
    expect((await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId })).status).toBe(400);
    const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Fins', tracking: 'quantity', pricePerDay: 5_000 })).body.id;
    const r = await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: gear, count: 2 });
    expect(r.body.error).toBe('type_not_unit');
  });

  it('พนักงานเพิ่มไม่ได้ · ร้านอื่นใช้ประเภทของร้านนี้ไม่ได้', async () => {
    expect((await staff.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 1 })).status).toBe(403);
    expect((await other.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 1 })).status).toBe(404);
  });

  it('สองคำขอพร้อมกัน → รหัสไม่ชนกัน', async () => {
    const [a, b] = await Promise.all([
      owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 2 }),
      owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: typeId, count: 2 }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const codes = [...a.body.created, ...b.body.created].map((x: { code: string }) => x.code).sort();
    expect(codes).toEqual(['C-07', 'C-08', 'C-09', 'C-10']);
  });
});

describe('รหัสไม่ชนกันทั้งร้าน', () => {
  it('อีกประเภทใช้รหัสนำหน้าเดียวกัน → รันต่อจากรหัสสูงสุดทั้งร้าน · รหัสตัวอย่าง (GET codes) รวมรถที่ปลดระวาง', async () => {
    const t2 = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click ใหม่', tracking: 'unit', codePrefix: 'C-', pricePerDay: 30_000 })).body.id;
    const r = await owner.post('/v1/assets/bulk').set(json).send({ assetTypeId: t2, count: 1 });
    expect(r.status).toBe(201);
    expect(r.body.created[0].code).toBe('C-11');
    // ปลดระวาง C-11 แล้ว: ยังนับในรหัสที่ใช้ไปแล้ว
    await owner.patch(`/v1/assets/${r.body.created[0].id}`).set(json).send({ status: 'retired' });
    const codes = await owner.get(`/v1/asset-types/${typeId}/codes`);
    expect(codes.body.prefix).toBe('C-');
    expect(codes.body.codes).toContain('C-11');
    expect((await owner.post('/v1/assets').set(json).send({ assetTypeId: typeId })).body.code).toBe('C-12');
    expect((await other.get(`/v1/asset-types/${typeId}/codes`)).status).toBe(404);
  });
});

describe('สติกเกอร์ที่สั่งพิมพ์แล้ว + ขั้นเตรียมร้าน', () => {
  it('ยังไม่พิมพ์นับใน stickersPending · กดพิมพ์แล้วลด · ออก QR ใหม่แล้วกลับมานับ', async () => {
    const list = (await owner.get('/v1/assets')).body as Array<{ id: string; code: string; qrToken: string }>;
    let setup = (await owner.get('/v1/owner/setup')).body;
    expect(setup).toMatchObject({ assetsCount: list.length, stickersPending: list.length });

    const r = await owner.post('/v1/assets/qr-printed').set(json).send({ items: list.map((a) => ({ id: a.id, qrToken: a.qrToken })) });
    expect(r.status).toBe(200);
    expect(r.body.marked).toBe(list.length);
    setup = (await owner.get('/v1/owner/setup')).body;
    expect(setup.stickersPending).toBe(0);
    expect((await owner.get('/v1/audit?action=asset.qr_printed')).body.items).toHaveLength(1);

    expect((await owner.post(`/v1/assets/${list[0]!.id}/qr-token/rotate`).set(nobody)).status).toBe(200);
    setup = (await owner.get('/v1/owner/setup')).body;
    expect(setup.stickersPending).toBe(1);

    // แผ่นที่พิมพ์ด้วย token เก่า (มีคนออก QR ใหม่ระหว่างเปิดหน้าสติกเกอร์) → ไม่ถูกจด
    const stale = await owner.post('/v1/assets/qr-printed').set(json).send({ items: [{ id: list[0]!.id, qrToken: list[0]!.qrToken }] });
    expect(stale.body.marked).toBe(0);
    expect((await owner.get('/v1/owner/setup')).body.stickersPending).toBe(1);
  });

  it('พนักงานจดไม่ได้ · ร้านอื่นส่ง id รถของร้านนี้มา = ไม่มีผล', async () => {
    const list = (await owner.get('/v1/assets')).body as Array<{ id: string; qrToken: string; qrPrintedAt: string | null }>;
    const pending = list.find((a) => !a.qrPrintedAt)!;
    const item = { id: pending.id, qrToken: pending.qrToken };
    expect((await staff.post('/v1/assets/qr-printed').set(json).send({ items: [item] })).status).toBe(403);
    const r = await other.post('/v1/assets/qr-printed').set(json).send({ items: [item] });
    expect(r.body.marked).toBe(0);
    expect((await owner.get('/v1/owner/setup')).body.stickersPending).toBe(1);
    expect((await owner.post('/v1/assets/qr-printed').set(json).send({ items: [] })).status).toBe(400);
  });
});
