// QA (เจ้ไก่ · 27 พ.ย.) · S5 CSV กันสูตร Excel ครบ · U4 สัญญาที่รถยังไม่ออกจากร้านต้องบอกได้ (releasedAt)
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvCell } from '../src/p2/common.js';
import { json, releaseRental, signupShop, startApp, suffix, type Agent } from './helpers.js';

describe('csvCell', () => {
  it('ค่าที่ขึ้นต้นด้วย tab / CR / = + - @ ถูกกันไม่ให้เป็นสูตร · ตัวเลขติดลบยังเป็นตัวเลข', () => {
    expect(csvCell('\t=HYPERLINK("x")')).toMatch(/^"?'/);
    expect(csvCell('\r=1+1')).toMatch(/^"?'/);
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-500')).toBe('-500');
    expect(csvCell('Anna')).toBe('Anna');
  });
});

let app: INestApplication;
let owner: Agent;
const ids: Record<string, string> = {};

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, `qafx${suffix()}`);
  const t = await owner.post('/v1/asset-types').set(json).send({ name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000 });
  const a = await owner.post('/v1/assets').set(json).send({ assetTypeId: t.body.id });
  const c = await owner.post('/v1/customers').set(json).send({ fullName: 'QA Release', nationality: 'DK' });
  ids.rental = randomUUID();
  const r = await owner.post('/v1/rentals').set(json).send({ id: ids.rental, customerId: c.body.id, days: 1, items: [{ assetId: a.body.id }] });
  if (r.status !== 201) throw new Error(`rental ${r.status} ${JSON.stringify(r.body)}`);
}, 60_000);
afterAll(async () => {
  await app?.close();
});

describe('U4 · releasedAt ในรายการสัญญาและหน้าแรก', () => {
  it('ยังไม่ปล่อยรถ → releasedAt = null ทั้ง /v1/rentals และ /v1/today', async () => {
    const list = await owner.get('/v1/rentals');
    expect(list.body.find((x: { id: string }) => x.id === ids.rental)).toMatchObject({ releasedAt: null });
    const t = await owner.get('/v1/today');
    // รถยังไม่ออกจากร้าน = ไม่อยู่ใน "เลยกำหนด" / "คืนวันนี้" · นับเป็นรอปล่อยรถแทน
    expect([...t.body.overdue, ...t.body.dueToday].some((x: { id: string }) => x.id === ids.rental)).toBe(false);
    expect(t.body.awaitingRelease).toBe(1);
  });

  it('ปล่อยรถแล้ว → releasedAt มีค่า', async () => {
    await releaseRental(owner, ids.rental);
    const list = await owner.get('/v1/rentals');
    expect(list.body.find((x: { id: string }) => x.id === ids.rental)?.releasedAt).toBeTruthy();
    const t = await owner.get('/v1/today');
    expect(t.body.awaitingRelease).toBe(0);
  });
});
