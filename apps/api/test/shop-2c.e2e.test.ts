// หน้าตาใหม่ ช่วง 2c: ค่าร้านใหม่ (เวลาเปิด–ปิด · เพดานเงินสด · เตือน พ.ร.บ. · LINE/Messenger/Instagram) + จุดสังเกตรถ
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();
let assetId = '';
let qrToken = '';

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `c2.${s}`);
  other = await signupShop(app, `x${s}`);
  const type = (await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C', pricePerDay: 25_000 })).body.id;
  const a = (await owner.post('/v1/assets').set(json).send({ assetTypeId: type, plate: 'กข 4211', color: 'ขาว', marks: 'สติกเกอร์ฉลามข้างซ้าย' })).body;
  assetId = a.id;
  qrToken = a.qrToken;
});
afterAll(async () => {
  await app.close();
});

describe('ค่าร้านใหม่', () => {
  it('ค่าตั้งต้น: ไม่ตั้งเวลา/เพดาน/ช่องทาง · เตือนล่วงหน้า 30 วัน (เท่าค่าเดิมของระบบ)', async () => {
    const st = (await owner.get('/v1/settings')).body.settings;
    expect(st).toMatchObject({ openTime: null, closeTime: null, cashDrawerCap: null, expiryWarnDays: 30, contactLine: null, contactMessenger: null, contactInstagram: null });
  });

  it('เจ้าของตั้งได้ · ว่าง = ไม่ใช้ · Instagram ตัด @ ให้ · เข้าประวัติ', async () => {
    const r = await owner.patch('/v1/settings').set(json).send({ openTime: '08:00', closeTime: '20:00', cashDrawerCap: 2_000_000, expiryWarnDays: 45, contactLine: '@kohtaotest', contactMessenger: 'kohtaotestrental', contactInstagram: '@koh.tao_test' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ openTime: '08:00', closeTime: '20:00', cashDrawerCap: 2_000_000, expiryWarnDays: 45, contactLine: '@kohtaotest', contactInstagram: 'koh.tao_test' });
    expect((await owner.patch('/v1/settings').set(json).send({ contactMessenger: '' })).body.contactMessenger).toBeNull();
    const log = (await owner.get('/v1/audit?action=settings.updated')).body.items as Array<{ after: Record<string, unknown> }>;
    expect(log.some((x) => x.after?.cashDrawerCap === 2_000_000)).toBe(true);
  });

  it('ตรวจรูปแบบ: เวลาผิด · เปิด/ปิดต้องคู่กัน · ชื่อบัญชีผิด · เพดาน 0', async () => {
    expect((await owner.patch('/v1/settings').set(json).send({ openTime: '25:00' })).status).toBe(400);
    expect((await owner.patch('/v1/settings').set(json).send({ closeTime: null })).body).toEqual({ error: 'hours_pair_required' });
    expect((await owner.patch('/v1/settings').set(json).send({ contactLine: 'มีช่องว่าง ไทย' })).status).toBe(400);
    expect((await owner.patch('/v1/settings').set(json).send({ cashDrawerCap: 0 })).status).toBe(400);
    expect((await owner.patch('/v1/settings').set(json).send({ openTime: null, closeTime: null })).body).toMatchObject({ openTime: null, closeTime: null });
  });

  it('พนักงานแก้ไม่ได้ · ร้านอื่นไม่เห็นค่าของร้านนี้', async () => {
    expect((await staff.patch('/v1/settings').set(json).send({ cashDrawerCap: 1 })).status).toBe(403);
    expect((await other.get('/v1/settings')).body.settings.expiryWarnDays).toBe(30);
  });

  it('เตือน พ.ร.บ. ล่วงหน้าตามค่าร้าน', async () => {
    const today = (await staff.get('/v1/today')).body.date as string;
    const in40 = new Date(Date.parse(`${today}T00:00:00Z`) + 40 * 86_400_000).toISOString().slice(0, 10);
    const rec = await owner.post('/v1/maintenance').set(json).send({ assetId, kind: 'insurance', description: 'ต่อ พ.ร.บ.', performedOn: today, newExpiry: in40 });
    expect(rec.status).toBeLessThan(300);
    await owner.patch('/v1/settings').set(json).send({ expiryWarnDays: 30 });
    const urgencyAt = async () => ((await staff.get('/v1/maintenance/due')).body.assets as Array<{ id: string; items: Array<{ kind: string; urgency: string }> }>).find((x) => x.id === assetId)?.items.find((i) => i.kind === 'insurance')?.urgency;
    expect(await urgencyAt()).toBe('ok');
    await owner.patch('/v1/settings').set(json).send({ expiryWarnDays: 45 });
    expect(await urgencyAt()).toBe('soon');
  });
});

describe('จุดสังเกตรถ', () => {
  it('ใส่ตอนเพิ่มรถ · แสดงใน popup รถ', async () => {
    expect((await staff.get(`/v1/assets/${assetId}/detail`)).body.asset.marks).toBe('สติกเกอร์ฉลามข้างซ้าย');
  });
  it('เจ้าของแก้/ล้างได้ · พนักงานแก้ไม่ได้ (แก้ไมล์ได้เหมือนเดิม)', async () => {
    expect((await staff.patch(`/v1/assets/${assetId}`).set(json).send({ marks: 'พนักงานแก้' })).status).toBe(403);
    expect((await staff.patch(`/v1/assets/${assetId}`).set(json).send({ odometer: 1234 })).status).toBe(200);
    expect((await owner.patch(`/v1/assets/${assetId}`).set(json).send({ marks: 'เบาะดำขาด' })).body.marks).toBe('เบาะดำขาด');
    expect((await owner.patch(`/v1/assets/${assetId}`).set(json).send({ marks: '' })).body.marks).toBeNull();
  });
  it('Codex 2c: ช่องว่างล้วน = ล้าง · ประวัติเก็บจุดสังเกตเดิม', async () => {
    await owner.patch(`/v1/assets/${assetId}`).set(json).send({ marks: 'กระจกขวาทรงกลม' });
    expect((await owner.patch(`/v1/assets/${assetId}`).set(json).send({ marks: '   ' })).body.marks).toBeNull();
    const log = (await owner.get('/v1/audit?action=asset.updated')).body.items as Array<{ entityId: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>;
    expect(log.some((x) => x.entityId === assetId && x.before?.marks === 'กระจกขวาทรงกลม' && x.after?.marks === null)).toBe(true);
  });
});

describe('หน้าสแกน QR ติดรถ', () => {
  it('มีช่องทาง LINE/Messenger/Instagram · ไม่มีทะเบียน/จุดสังเกต/ข้อมูลลูกค้า', async () => {
    await owner.patch('/v1/settings').set(json).send({ contactLine: '@kohtaotest', contactInstagram: 'kohtao' });
    const r = await request(app.getHttpServer()).get(`/v1/public/q/${qrToken}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ contactLine: '@kohtaotest', contactInstagram: 'kohtao' });
    const body = JSON.stringify(r.body);
    expect(body).not.toContain('กข 4211');
    expect(body).not.toContain('marks');
  });
});
