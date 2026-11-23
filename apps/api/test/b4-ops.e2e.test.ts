// B4 · ทีมแพลตฟอร์ม (PLT-01/02/03/04/12 · Q4-A)
// - บัญชีทีมงานแยกจากบัญชีร้าน · cookie แยก (`os`) · ต้องเปิด 2 ชั้นก่อนใช้งาน · ใส่รหัส 6 หลักทุกครั้งที่เข้า
// - cookie ร้านเรียก /v1/ops/* ไม่ได้ และ cookie ทีมงานเรียก /v1/* ของร้านไม่ได้
// - ทีมงานเห็นเฉพาะข้อมูลระดับร้าน · ทุกคำขอมีแถวในประวัติการกระทำ · ไม่มีปุ่มระงับร้าน
import type { INestApplication } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { createOperator } from '../src/ops/operators.js';
import { json, nobody, signupShop, startApp, suffix, type Agent } from './helpers.js';

process.env.DATABASE_PLATFORM_URL ??= 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';

let app: INestApplication;
let pdb: Db;
let owner: Agent;
const s = suffix();
const PASS = 'Ops-harbour-2026';
const secrets = new Map<string, string>();

/** เข้าระบบทีมงานครบ (รหัสผ่าน + 2 ชั้น) · ครั้งแรกตั้ง 2 ชั้นให้
 * ระบบไม่รับรหัสช่วงเวลาเดิมซ้ำ · เทสต์ล้างช่วงที่ใช้แล้วก่อน เพื่อไม่ต้องรอ 30 วินาทีต่อการเข้าแต่ละครั้ง */
async function opsLogin(username: string, password = PASS): Promise<Agent> {
  const a = request.agent(app.getHttpServer());
  const r = await a.post('/v1/ops/auth/login').set(json).send({ username, password });
  if (r.body.status === 'enroll_required') {
    const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
    expect(st.status).toBe(200);
    secrets.set(username, st.body.secret);
    const ok = await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('ok');
    return a;
  }
  expect(r.body.status).toBe('totp_required');
  await pdb.execute(sql`update platform.operators set totp_last_step = null where lower(username) = lower(${username})`);
  const ok = await a.post('/v1/ops/auth/totp').set(json).send({ code: totpCode(secrets.get(username)!, currentStep()) });
  expect(ok.status).toBe(200);
  return a;
}
async function auditCount(): Promise<number> {
  const r = await pdb.execute<{ n: string }>(sql`select count(*) as n from platform.audit_log`);
  return Number(r.rows[0]!.n);
}

let admin: Agent;

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  owner = await signupShop(app, s);
  await createOperator(pdb, { username: `adm.${s}`, displayName: 'ผู้ดูแล', password: PASS, roles: ['admin'] });
});
afterAll(async () => {
  await pdb.$client.end();
  await app.close();
});

describe('PLT-01 เข้าระบบทีมงาน', () => {
  it('บัญชีใหม่: รหัสผ่านถูก → ต้องตั้ง 2 ชั้นก่อน · ระหว่างนั้นเปิดหน้าร้านของทีมงานไม่ได้', async () => {
    const a = request.agent(app.getHttpServer());
    const r = await a.post('/v1/ops/auth/login').set(json).send({ username: `adm.${s}`, password: PASS });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ status: 'enroll_required' });
    expect(String(r.headers['set-cookie'])).toMatch(/^os=/);
    expect((await a.get('/v1/ops/auth/me')).body).toMatchObject({ stage: 'enroll', operator: { username: `adm.${s}`, roles: ['admin'] } });
    expect((await a.get('/v1/ops/shops')).status).toBe(403);
    expect((await a.get('/v1/ops/shops')).body.error).toBe('ops_totp_required');
    const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
    expect(st.body.uri).toMatch(/^otpauth:\/\/totp\//);
    const bad = await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: '000000' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('totp_invalid');
    const ok = await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
    expect(ok.body).toEqual({ status: 'ok' });
    secrets.set(`adm.${s}`, st.body.secret);
    expect((await a.get('/v1/ops/auth/me')).body.stage).toBe('full');
    admin = a;
  });

  it('เข้าครั้งต่อไปต้องใส่รหัส 6 หลัก · รหัสเดิมซ้ำไม่ได้ · ผิดได้ 5 ครั้ง', async () => {
    const a = request.agent(app.getHttpServer());
    const r = await a.post('/v1/ops/auth/login').set(json).send({ username: `ADM.${s}`, password: PASS });
    expect(r.body).toEqual({ status: 'totp_required' });
    expect((await a.get('/v1/ops/shops')).body.error).toBe('ops_totp_required');
    // รหัสของช่วงเวลาที่ใช้ไปแล้ว ใช้ซ้ำไม่ได้
    const now = currentStep();
    await pdb.execute(sql`update platform.operators set totp_last_step = ${now} where username = ${`adm.${s}`}`);
    const reuse = await a.post('/v1/ops/auth/totp').set(json).send({ code: totpCode(secrets.get(`adm.${s}`)!, now) });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error).toBe('totp_invalid');
    const ok = await a.post('/v1/ops/auth/totp').set(json).send({ code: totpCode(secrets.get(`adm.${s}`)!, now + 1) });
    expect(ok.status).toBe(200);
    expect((await a.get('/v1/ops/auth/me')).body.stage).toBe('full');
  });

  it('รหัสผ่านผิด = ข้อความรวม · ไม่บอกว่ามีชื่อผู้ใช้นี้ไหม', async () => {
    const a = request.agent(app.getHttpServer());
    const wrong = await a.post('/v1/ops/auth/login').set(json).send({ username: `adm.${s}`, password: 'wrong-password-1' });
    const none = await a.post('/v1/ops/auth/login').set(json).send({ username: `nobody.${s}`, password: 'wrong-password-1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'invalid_credentials' });
    expect(none.body).toEqual({ error: 'invalid_credentials' });
  });

  it('ผิด 5 ครั้ง → ล็อก (รหัสถูกก็ยังเข้าไม่ได้)', async () => {
    await createOperator(pdb, { username: `lock.${s}`, displayName: 'ล็อก', password: PASS, roles: ['support'] });
    const a = request.agent(app.getHttpServer());
    for (let i = 0; i < 5; i++) await a.post('/v1/ops/auth/login').set(json).send({ username: `lock.${s}`, password: 'wrong-password-1' });
    const r = await a.post('/v1/ops/auth/login').set(json).send({ username: `lock.${s}`, password: PASS });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('invalid_credentials');
  });

  it('ไม่ใช้งาน 30 นาที → session หมด · ออกจากระบบแล้ว cookie เดิมใช้ไม่ได้', async () => {
    const a = await opsLogin(`adm.${s}`);
    expect((await a.get('/v1/ops/auth/me')).status).toBe(200);
    await pdb.execute(sql`update platform.operator_sessions set last_seen_at = now() - interval '31 minutes'
      where revoked_at is null and stage = 'full' and last_seen_at > now() - interval '1 minute'
        and operator_id = (select id from platform.operators where username = ${`adm.${s}`})
        and id = (select id from platform.operator_sessions where operator_id = (select id from platform.operators where username = ${`adm.${s}`}) order by created_at desc limit 1)`);
    expect((await a.get('/v1/ops/auth/me')).status).toBe(401);
    const b = await opsLogin(`adm.${s}`);
    expect((await b.post('/v1/ops/auth/logout').set(nobody)).status).toBe(204);
    expect((await b.get('/v1/ops/auth/me')).status).toBe(401);
  });
});

describe('แยก cookie ร้านกับทีมงาน', () => {
  it('เจ้าของร้านเรียก /v1/ops/* ไม่ได้', async () => {
    for (const p of ['/v1/ops/auth/me', '/v1/ops/shops', '/v1/ops/overview', '/v1/ops/team', '/v1/ops/audit']) {
      expect((await owner.get(p)).status).toBe(401);
    }
  });
  it('ทีมงานเรียก API ของร้านไม่ได้', async () => {
    for (const p of ['/v1/auth/me', '/v1/rentals', '/v1/customers', '/v1/owner/now', '/v1/audit']) {
      expect((await admin.get(p)).status).toBe(401);
    }
  });
});

describe('PLT-02/03/04 ข้อมูลร้าน', () => {
  let orgId = '';

  it('รายชื่อร้าน: เห็นร้านที่สมัครเอง · ความพร้อม x/5 · เบอร์ถูกปิดบางส่วน · ค้นด้วยชื่อย่อได้', async () => {
    const r = await admin.get(`/v1/ops/shops?q=shop-${s}`);
    expect(r.status).toBe(200);
    expect(r.body.rows).toHaveLength(1);
    const row = r.body.rows[0];
    orgId = row.orgId;
    expect(row).toMatchObject({ name: `Shop ${s}`, slug: `shop-${s}`, status: 'active', owner: { username: `own.${s}`, totp: true } });
    // ขั้นที่ทำแล้ว: สร้างร้าน + 2 ชั้น (ยังไม่มีประเภท/รถ/พนักงาน)
    expect(row.readiness).toEqual({ done: 2, total: 5, missing: ['types', 'fleet', 'staff'] });
    expect(row.releasesMonth).toBe(0);
    const none = await admin.get(`/v1/ops/shops?q=zz-no-such-${s}`);
    expect(none.body.rows).toEqual([]);
  });

  it('ภาพรวม: นับร้านตามสถานะ · ไม่มี MRR/แพ็กเกจ', async () => {
    const r = await admin.get('/v1/ops/overview');
    expect(r.status).toBe(200);
    expect(r.body.shops.active).toBeGreaterThanOrEqual(1);
    expect(r.body).toHaveProperty('notReady');
    expect(r.body).toHaveProperty('releasesMonth');
    expect(JSON.stringify(r.body)).not.toMatch(/mrr|plan|trial/i);
  });

  it('รายละเอียดร้าน: ข้อมูลระดับร้าน · ไม่มีรหัสผ่าน/รหัสสำรอง/ลูกค้า · บันทึกว่าเปิดดู', async () => {
    const before = await auditCount();
    const r = await admin.get(`/v1/ops/shops/${orgId}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ orgId, name: `Shop ${s}`, owner: { username: `own.${s}`, totp: true, backupCodesLeft: 8 } });
    expect(JSON.stringify(r.body)).not.toMatch(/password|secret|customer|passport|token/i);
    expect(await auditCount()).toBe(before + 1);
    const [row] = (await pdb.execute<{ action: string; org_id: string }>(sql`select action, org_id from platform.audit_log order by id desc limit 1`)).rows;
    expect(row).toEqual({ action: 'shop.view', org_id: orgId });
  });

  it('ร้านที่ไม่มี → 404 · id ผิดรูป → 400', async () => {
    expect((await admin.get('/v1/ops/shops/00000000-0000-7000-8000-000000000000')).status).toBe(404);
    expect((await admin.get('/v1/ops/shops/not-a-uuid')).status).toBe(400);
  });

  it('การใช้งานรายเดือน: ไม่มีราคาเช่า/รายได้ร้าน', async () => {
    const r = await admin.get(`/v1/ops/shops/${orgId}/usage?months=3`);
    expect(r.status).toBe(200);
    expect(r.body.months).toHaveLength(3);
    expect(r.body.months[0]).toEqual({ month: expect.stringMatching(/^\d{4}-\d{2}$/), releases: 0, reversals: 0, extensions: 0, amount: 0 });
  });

  it('โน้ตภายใน: ผู้ดูแล/ซัพพอร์ตเพิ่มได้ · ว่างไม่ได้ · ร้านไม่เห็น', async () => {
    const bad = await admin.post(`/v1/ops/shops/${orgId}/notes`).set(json).send({ body: '   ' });
    expect(bad.status).toBe(400);
    const ok = await admin.post(`/v1/ops/shops/${orgId}/notes`).set(json).send({ body: 'โทรคุยเรื่องเริ่มใช้งานแล้ว' });
    expect(ok.status).toBe(201);
    const list = await admin.get(`/v1/ops/shops/${orgId}/notes`);
    expect(list.body.rows[0]).toMatchObject({ body: 'โทรคุยเรื่องเริ่มใช้งานแล้ว', by: 'ผู้ดูแล' });
  });

  it('ไม่มี endpoint เปลี่ยนสถานะร้าน (Q4-A ไม่มีปุ่มระงับ)', async () => {
    for (const p of [`/v1/ops/shops/${orgId}/status`, `/v1/ops/shops/${orgId}/suspend`]) {
      const r = await admin.post(p).set(json).send({ status: 'suspended' });
      expect(r.status).toBe(404);
    }
  });

  it('บทบาทออกบิล: ไม่เห็นข้อมูลติดต่อเจ้าของ · เพิ่มโน้ตไม่ได้ · ดูการใช้งานได้', async () => {
    await createOperator(pdb, { username: `bill.${s}`, displayName: 'ออกบิล', password: PASS, roles: ['billing'] });
    const b = await opsLogin(`bill.${s}`);
    const d = await b.get(`/v1/ops/shops/${orgId}`);
    expect(d.status).toBe(200);
    expect(d.body.owner).toBeNull();
    expect((await b.get(`/v1/ops/shops/${orgId}/usage`)).status).toBe(200);
    expect((await b.post(`/v1/ops/shops/${orgId}/notes`).set(json).send({ body: 'x' })).status).toBe(403);
    const list = await b.get(`/v1/ops/shops?q=shop-${s}`);
    expect(list.body.rows[0].owner).toBeNull();
  });

  it('บทบาทตรวจรับชำระ: ดูการใช้งานไม่ได้', async () => {
    await createOperator(pdb, { username: `pay.${s}`, displayName: 'ตรวจเงิน', password: PASS, roles: ['payments'] });
    const p = await opsLogin(`pay.${s}`);
    expect((await p.get(`/v1/ops/shops/${orgId}/usage`)).status).toBe(403);
    expect((await p.get(`/v1/ops/shops/${orgId}`)).status).toBe(200);
  });
});

describe('PLT-12 ทีมงาน', () => {
  it('ผู้ดูแลเชิญ → ลิงก์ใช้ครั้งเดียว → ตั้งรหัส → เข้าระบบแล้วต้องตั้ง 2 ชั้น', async () => {
    const inv = await admin.post('/v1/ops/team/invitations').set(json).send({ username: `sup.${s}`, displayName: 'เบน', roles: ['support'] });
    expect(inv.status).toBe(201);
    expect(inv.body.url).toMatch(/\/ops\/invite\//);
    const token = String(inv.body.url).split('/').pop()!;
    const anon = request.agent(app.getHttpServer());
    expect((await anon.get(`/v1/ops/auth/invite/${token}`)).body).toMatchObject({ username: `sup.${s}`, displayName: 'เบน', roles: ['support'] });
    const weak = await anon.post(`/v1/ops/auth/invite/${token}/accept`).set(json).send({ password: 'short' });
    expect(weak.status).toBe(400);
    const ok = await anon.post(`/v1/ops/auth/invite/${token}/accept`).set(json).send({ password: PASS });
    expect(ok.status).toBe(201);
    const again = await anon.post(`/v1/ops/auth/invite/${token}/accept`).set(json).send({ password: PASS });
    expect(again.status).toBe(404);
    const login = await anon.post('/v1/ops/auth/login').set(json).send({ username: `sup.${s}`, password: PASS });
    expect(login.body.status).toBe('enroll_required');
  });

  it('ชื่อผู้ใช้ซ้ำเชิญไม่ได้', async () => {
    const r = await admin.post('/v1/ops/team/invitations').set(json).send({ username: `bill.${s}`, displayName: 'x', roles: ['support'] });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('username_taken');
  });

  it('ไม่ใช่ผู้ดูแล: ดูทีม/เชิญไม่ได้', async () => {
    const sup = await opsLogin(`sup.${s}`);
    expect((await sup.get('/v1/ops/team')).status).toBe(403);
    expect((await sup.post('/v1/ops/team/invitations').set(json).send({ username: `x.${s}`, displayName: 'x', roles: ['admin'] })).status).toBe(403);
  });

  it('ถอดบทบาทผู้ดูแลหรือปิดบัญชีผู้ดูแลคนสุดท้ายไม่ได้ · ปิดบัญชีตัวเองไม่ได้', async () => {
    const team = await admin.get('/v1/ops/team');
    expect(team.status).toBe(200);
    const admins = (team.body.rows as Array<{ id: string; roles: string[]; disabled: boolean }>).filter((o) => o.roles.includes('admin') && !o.disabled);
    // เทสต์อื่นในฐานเดียวกันอาจมีผู้ดูแลอื่น: ตรวจเฉพาะเมื่อเป็นคนเดียว
    const me = (await admin.get('/v1/ops/auth/me')).body.operator.id as string;
    const self = await admin.post(`/v1/ops/team/${me}/disable`).set(json).send({ reason: 'ทดสอบ' });
    expect(self.status).toBe(409);
    expect(self.body.error).toBe('cannot_disable_self');
    if (admins.length === 1) {
      const r = await admin.patch(`/v1/ops/team/${me}`).set(json).send({ roles: ['support'] });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('last_admin');
    }
  });

  it('แก้บทบาท · ปิดบัญชีแล้ว session ของคนนั้นหลุดทันที และเข้าใหม่ไม่ได้', async () => {
    const sup = await opsLogin(`sup.${s}`);
    const team = (await admin.get('/v1/ops/team')).body.rows as Array<{ id: string; username: string }>;
    const id = team.find((o) => o.username === `sup.${s}`)!.id;
    const patched = await admin.patch(`/v1/ops/team/${id}`).set(json).send({ roles: ['support', 'billing'] });
    expect(patched.status).toBe(200);
    expect(patched.body.roles).toEqual(['support', 'billing']);
    const noReason = await admin.post(`/v1/ops/team/${id}/disable`).set(json).send({});
    expect(noReason.status).toBe(400);
    const off = await admin.post(`/v1/ops/team/${id}/disable`).set(json).send({ reason: 'ย้ายงาน' });
    expect(off.status).toBe(204);
    expect((await sup.get('/v1/ops/shops')).status).toBe(401);
    const again = await request.agent(app.getHttpServer()).post('/v1/ops/auth/login').set(json).send({ username: `sup.${s}`, password: PASS });
    expect(again.status).toBe(403);
    expect(again.body.error).toBe('account_disabled');
  });
});

describe('ประวัติการกระทำ', () => {
  it('ทุกคำขอของทีมงานมีแถว (รวมการเปิดดู) · ผู้ดูแลเห็นทุกคน · คนอื่นเห็นเฉพาะของตัวเอง', async () => {
    const before = await auditCount();
    await admin.get('/v1/ops/shops');
    await admin.get('/v1/ops/overview');
    expect(await auditCount()).toBe(before + 2);
    const all = await admin.get('/v1/ops/audit');
    expect(all.status).toBe(200);
    const actions = (all.body.rows as Array<{ action: string }>).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['shops.list', 'overview.view', 'shop.view', 'team.invite', 'team.disable', 'auth.login']));
    const bill = await opsLogin(`bill.${s}`);
    const mine = await bill.get('/v1/ops/audit');
    const who = new Set((mine.body.rows as Array<{ operator: { username: string } | null }>).map((r) => r.operator?.username));
    expect([...who]).toEqual([`bill.${s}`]);
  });

  it('CSV', async () => {
    const r = await admin.get('/v1/ops/audit?format=csv');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text.split('\n')[0]).toBe('at,operator,shop,action,entity,detail');
  });
});
