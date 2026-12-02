// หน้าตาใหม่ ช่วง 2e: ภาพรวมร้าน "เงินเข้าวันนี้ทางไหนบ้าง" · ชุดเดียวกับหน้าหลัก · แถวรวมกันเท่ายอด
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addStaff, json, signupShop, startApp, suffix, type Agent, payRef } from './helpers.js';

let app: INestApplication;
let owner: Agent;
let staff: Agent;
let other: Agent;
const s = suffix();
let gearM = '';

beforeAll(async () => {
  app = await startApp();
  owner = await signupShop(app, s);
  staff = await addStaff(app, owner, `in.${s}`);
  other = await signupShop(app, `z${s}`);
  const gear = (await owner.post('/v1/asset-types').set(json).send({ name: 'Snorkel', tracking: 'quantity', pricePerDay: 50_000 })).body.id;
  gearM = (await owner.post(`/v1/asset-types/${gear}/variants`).set(json).send({ label: 'M', quantity: 50 })).body.id;
});
afterAll(async () => {
  await app.close();
});

type Income = { total: number; channels: Array<{ method: string; total: number; count: number }>; rows: Array<{ kind: string; method: string; amount: number; by: string | null; customer: string | null }> };

describe('เงินเข้าวันนี้แยกช่องทาง', () => {
  it('4 ช่องทางเสมอ · แถวรวมกัน = ยอดช่องทาง = ยอดหน้าหลัก · คืนเงินหักออก', async () => {
    const pay = async (methods: Array<[string, number]>) => {
      const c = (await staff.post('/v1/customers').set(json).send({ fullName: `I ${randomUUID().slice(0, 5)}` })).body.id;
      const r = (await staff.post('/v1/rentals').set(json).send({ id: randomUUID(), customerId: c, days: 1, items: [{ variantId: gearM, quantity: 1 }], paymentMode: 'pay_now' })).body;
      const p = await staff.post(`/v1/bills/${r.billId}/payments`).set(json).send({ payments: methods.map(([method, amount]) => ({ method, amount, clientId: randomUUID(), ...(method === 'cash' ? {} : { reference: payRef() }) })) });
      expect(p.body).not.toHaveProperty('error');
      return { rental: r.id as string, customer: c as string };
    };
    await pay([['cash', 30_000], ['promptpay', 20_000]]);
    const second = await pay([['card', 50_000]]);
    // ยกเลิกหลังจ่าย → คืนเงินสดบางส่วน (หักจากเงินสด)
    await owner.post(`/v1/rentals/${second.rental}/cancel`).set(json).send({ reason: 'ลูกค้าเปลี่ยนใจ' });
    const open = ((await owner.get('/v1/bills?status=open')).body as Array<{ id: string; customerId: string }>).find((b) => b.customerId === second.customer)!;
    expect((await owner.post(`/v1/bills/${open.id}/refunds`).set(json).send({ method: 'cash', amount: 10_000, reason: 'คืนเงิน', clientId: randomUUID() })).body).not.toHaveProperty('error');

    const inc = (await owner.get('/v1/owner/now')).body.incomeToday as Income;
    expect(inc.channels.map((c) => c.method)).toEqual(['cash', 'promptpay', 'transfer', 'card']);
    expect(inc.channels.find((c) => c.method === 'cash')).toMatchObject({ total: 20_000, count: 1 });
    expect(inc.channels.find((c) => c.method === 'transfer')).toMatchObject({ total: 0, count: 0 });
    expect(inc.total).toBe(90_000);
    for (const ch of inc.channels) expect(inc.rows.filter((r) => r.method === ch.method).reduce((t, r) => t + r.amount, 0)).toBe(ch.total);
    expect(inc.rows.find((r) => r.kind === 'refund')).toMatchObject({ amount: -10_000, method: 'cash' });
    expect(inc.rows.every((r) => r.by && r.customer)).toBe(true);
    const home = (await staff.get('/v1/today')).body.moneyToday as Array<{ method: string; total: number }>;
    for (const h of home) expect(inc.channels.find((c) => c.method === h.method)!.total).toBe(h.total);
  });

  it('พนักงานเปิดภาพรวมร้านไม่ได้ · ร้านอื่นไม่เห็นเงินของร้านนี้', async () => {
    expect((await staff.get('/v1/owner/now')).status).toBe(403);
    expect(((await other.get('/v1/owner/now')).body.incomeToday as Income).total).toBe(0);
  });
});
