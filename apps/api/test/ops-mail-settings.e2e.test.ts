// ops › ตั้งค่า › อีเมลระบบ (admin) · ทดสอบก่อนบันทึก · รหัสผ่านเข้ารหัสไม่ส่งกลับ · ใช้ทันที · ส่งทดสอบ · เปิด/ปิด · ประวัติ
// ใช้เซิร์ฟเวอร์อีเมลปลอม (STARTTLS + ใบรับรองทำเอง) บนเครื่อง · เครื่องพัฒนา/เทสต์อนุญาตที่อยู่ภายในและพอร์ตใดก็ได้
import { createServer, type Server, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import type { INestApplication } from '@nestjs/common';
import { createDb, mailSettings, type Db } from '@rental/db';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/auth/totp.js';
import { DEV_MAIL_KEY, Mailer } from '../src/mail/mailer.js';
import { createOperator } from '../src/ops/operators.js';
import { TEST_TLS_CERT, TEST_TLS_KEY } from './fixtures/test-tls.js';
import { json, nobody, startApp, suffix, type Agent } from './helpers.js';

process.env.DATABASE_PLATFORM_URL ??= 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';

interface Got {
  from: string;
  to: string[];
  data: string;
}

/** เซิร์ฟเวอร์อีเมลปลอม: STARTTLS บังคับก่อน AUTH · RCPT ที่มีคำว่า reject = ปฏิเสธ */
function fakeSmtp(user: string, pass: string): Promise<{ server: Server; port: number; mails: Got[] }> {
  const mails: Got[] = [];
  const server = createServer((raw: Socket) => {
    let sock: Socket | TLSSocket = raw;
    let secure = false;
    let buf = '';
    let mode: 'cmd' | 'data' | 'plain' | 'user' | 'pass' = 'cmd';
    let who = '';
    let cur: Got = { from: '', to: [], data: '' };
    const send = (s: string) => sock.write(`${s}\r\n`);
    const auth = (u: string | undefined, p: string | undefined) => send(u === user && p === pass ? '235 2.7.0 ok' : '535 5.7.8 bad credentials');
    const plain = (b64: string) => {
      const [, u, p] = Buffer.from(b64, 'base64').toString('utf8').split('\0');
      auth(u, p);
    };
    const handle = (line: string) => {
      if (mode === 'data') {
        if (line === '.') {
          mails.push(cur);
          cur = { from: '', to: [], data: '' };
          mode = 'cmd';
          send('250 2.0.0 OK queued');
        } else cur.data += `${line}\n`;
        return;
      }
      if (mode === 'plain') return ((mode = 'cmd'), plain(line));
      if (mode === 'user') return ((who = Buffer.from(line, 'base64').toString('utf8')), (mode = 'pass'), send('334 UGFzc3dvcmQ6'));
      if (mode === 'pass') return ((mode = 'cmd'), auth(who, Buffer.from(line, 'base64').toString('utf8')));
      const [cmd = '', ...rest] = line.split(' ');
      const arg = rest.join(' ');
      switch (cmd.toUpperCase()) {
        case 'EHLO':
        case 'HELO':
          return sock.write(secure ? '250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n' : '250-fake\r\n250-STARTTLS\r\n250 OK\r\n');
        case 'STARTTLS': {
          send('220 2.0.0 go ahead');
          raw.removeListener('data', onData);
          const t = new TLSSocket(raw, { isServer: true, key: TEST_TLS_KEY, cert: TEST_TLS_CERT });
          t.on('data', onData);
          t.on('error', () => undefined);
          sock = t;
          secure = true;
          buf = '';
          return;
        }
        case 'AUTH': {
          if (!secure) return send('530 5.7.0 must issue STARTTLS first');
          const [m = '', ini] = arg.split(' ');
          if (m.toUpperCase() === 'PLAIN') return ini ? plain(ini) : ((mode = 'plain'), send('334 '));
          return (mode = 'user'), send('334 VXNlcm5hbWU6');
        }
        case 'MAIL':
          cur.from = arg;
          return send('250 ok');
        case 'RCPT':
          if (/reject/.test(arg)) return send('550 5.1.1 no such user');
          cur.to.push(arg);
          return send('250 ok');
        case 'DATA':
          mode = 'data';
          return send('354 go');
        case 'RSET':
          cur = { from: '', to: [], data: '' };
          return send('250 ok');
        case 'NOOP':
          return send('250 ok');
        case 'QUIT':
          send('221 bye');
          return void sock.end();
        default:
          return send('502 unknown');
      }
    };
    function onData(chunk: Buffer) {
      buf += chunk.toString('utf8');
      for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        handle(line);
      }
    }
    raw.on('data', onData);
    raw.on('error', () => undefined);
    send('220 fake ESMTP');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port, mails })));
}

let app: INestApplication;
let pdb: Db;
let valkey: Redis;
let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
let admin: Agent;
let sup: Agent;
const s = suffix();
const PASS = `app-pass-${s}`;
const USER = `sender.${s}@example.test`;

async function ops(u: string, roles: Array<'admin' | 'support' | 'billing' | 'payments'>) {
  await createOperator(pdb, { username: u, displayName: `ทีม ${u}`, password: 'Ops-harbour-2026', roles });
  const a = request.agent(app.getHttpServer());
  await a.post('/v1/ops/auth/login').set(json).send({ username: u, password: 'Ops-harbour-2026' });
  const st = await a.post('/v1/ops/auth/enroll/start').set(nobody);
  await a.post('/v1/ops/auth/enroll/confirm').set(json).send({ code: totpCode(st.body.secret, currentStep()) });
  return a;
}

const account = (over: Record<string, unknown> = {}) => ({
  host: '127.0.0.1',
  port: smtp.port,
  username: USER,
  password: PASS,
  fromName: 'KeyGecko ระบบเช่า',
  fromEmail: USER,
  ...over,
});

/** กลับไปไม่มีค่าในฐานข้อมูล (เทสต์อื่นใช้อีเมลที่เก็บใน Valkey) */
async function reset() {
  await pdb
    .update(mailSettings)
    .set({ enabled: true, host: null, port: null, username: null, passwordSealed: null, fromName: null, fromEmail: null, lastTestAt: null, lastTestOk: null, updatedBy: null })
    .where(eq(mailSettings.id, true));
}

beforeAll(async () => {
  app = await startApp();
  pdb = createDb(process.env.DATABASE_PLATFORM_URL!, 2);
  valkey = new Redis(process.env.VALKEY_URL!);
  smtp = await fakeSmtp(USER, PASS);
  await reset();
  admin = await ops(`mail.a.${s}`, ['admin']);
  sup = await ops(`mail.s.${s}`, ['support']);
});
afterAll(async () => {
  await reset();
  await new Promise((r) => smtp.server.close(r));
  await valkey.quit();
  await pdb.$client.end();
  await app.close();
});

describe('ops › ตั้งค่า › อีเมลระบบ', () => {
  it('เฉพาะ admin · ทีมงานบทบาทอื่นเข้าไม่ได้', async () => {
    expect((await sup.get('/v1/ops/settings/mail')).status).toBe(403);
    expect((await sup.post('/v1/ops/settings/mail/test').set(json).send(account())).status).toBe(403);
    expect((await sup.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: false })).status).toBe(403);
  });

  it('ยังไม่ตั้ง: ไม่มีบัญชี · เปิดอยู่', async () => {
    const r = await admin.get('/v1/ops/settings/mail');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'none', enabled: true, account: null });
  });

  it('ทดสอบเชื่อมต่อ: รหัสผิด = บอกสาเหตุ · ถูก = ผ่าน (ไม่บันทึก)', async () => {
    const bad = await admin.post('/v1/ops/settings/mail/test').set(json).send(account({ password: 'wrong' }));
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('mail_auth_failed');
    const ok = await admin.post('/v1/ops/settings/mail/test').set(json).send(account());
    expect(ok.status).toBe(200);
    expect((await admin.get('/v1/ops/settings/mail')).body.source).toBe('none');
  });

  it('ต่อเซิร์ฟเวอร์ไม่ได้ = mail_connect_failed · ข้อมูลผิดรูปแบบ = invalid_input', async () => {
    const closed = await fakeSmtp(USER, PASS);
    const port = closed.port;
    await new Promise((r) => closed.server.close(r));
    const r = await admin.post('/v1/ops/settings/mail/test').set(json).send(account({ port }));
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('mail_connect_failed');
    expect((await admin.post('/v1/ops/settings/mail/test').set(json).send(account({ host: 'not a host' }))).status).toBe(400);
    expect((await admin.post('/v1/ops/settings/mail/test').set(json).send(account({ fromName: 'a\r\nBcc: x@y.z' }))).status).toBe(400);
    expect((await admin.post('/v1/ops/settings/mail/test').set(json).send(account({ fromName: 'ก'.repeat(81) }))).status).toBe(400);
  });

  it('บันทึก: ยังไม่มีรหัสเดิมแล้วไม่ส่งรหัส = ต้องใส่ · รหัสผิด = ไม่บันทึก', async () => {
    const { password: _p, ...noPass } = account();
    const r = await admin.put('/v1/ops/settings/mail').set(json).send(noPass);
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('mail_password_required');
    const bad = await admin.put('/v1/ops/settings/mail').set(json).send(account({ password: 'wrong' }));
    expect(bad.body.error).toBe('mail_auth_failed');
    expect((await admin.get('/v1/ops/settings/mail')).body.source).toBe('none');
  });

  it('บันทึกผ่าน: ใช้ค่าจากหน้านี้ · รหัสผ่านไม่ส่งกลับ · ในฐานข้อมูลเข้ารหัส · ประวัติไม่มีรหัส', async () => {
    const r = await admin.put('/v1/ops/settings/mail').set(json).send(account());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      source: 'db',
      enabled: true,
      account: { host: '127.0.0.1', port: smtp.port, security: 'starttls', username: USER, fromName: 'KeyGecko ระบบเช่า', fromEmail: USER, hasPassword: true },
      lastTest: { ok: true },
      updatedBy: `ทีม mail.a.${s}`,
    });
    expect(JSON.stringify(r.body)).not.toContain(PASS);
    const [row] = await pdb.select().from(mailSettings).where(eq(mailSettings.id, true));
    expect(row!.passwordSealed).toMatch(/^v1\./);
    expect(row!.passwordSealed).not.toContain(PASS);
    const log = await pdb.execute<{ detail: unknown }>(sql`select detail from platform.audit_log where action = 'settings.mail.update' order by id desc limit 1`);
    expect(JSON.stringify(log.rows[0]!.detail)).not.toContain(PASS);
    expect(log.rows[0]!.detail).toMatchObject({ passwordChanged: true, host: '127.0.0.1' });
  });

  it('ระบบส่งด้วยบัญชีนี้ทันที (ไม่เก็บลง Valkey ของเครื่องพัฒนา) · ชื่อผู้ส่งภาษาไทยถูก encode', async () => {
    const n = smtp.mails.length;
    expect(await app.get(Mailer).send({ to: `cust.${s}@example.test`, subject: `ใบเสร็จ ${s}`, text: 'ขอบคุณ' })).toBe(true);
    expect(JSON.parse((await valkey.lindex(DEV_MAIL_KEY, 0)) ?? '{}').subject).not.toBe(`ใบเสร็จ ${s}`);
    expect(smtp.mails.length).toBe(n + 1);
    const m = smtp.mails.at(-1)!;
    expect(m.to).toEqual([`TO:<cust.${s}@example.test>`]);
    expect(m.data).toMatch(/^From: =\?UTF-8\?/m);
    expect(m.data).toContain(`<${USER}>`);
  });

  it('แก้ชื่อผู้ส่งโดยไม่พิมพ์รหัสใหม่ = ใช้รหัสเดิม · เปลี่ยนเซิร์ฟเวอร์/ชื่อผู้ใช้ต้องพิมพ์รหัสใหม่', async () => {
    const { password: _p, ...noPass } = account({ fromName: 'Moto Rent' });
    const r = await admin.put('/v1/ops/settings/mail').set(json).send(noPass);
    expect(r.status).toBe(200);
    expect(r.body.account.fromName).toBe('Moto Rent');
    const log = await pdb.execute<{ detail: { passwordChanged: boolean } }>(sql`select detail from platform.audit_log where action = 'settings.mail.update' order by id desc limit 1`);
    expect(log.rows[0]!.detail.passwordChanged).toBe(false);
    const other = await admin.put('/v1/ops/settings/mail').set(json).send({ ...noPass, host: '127.0.0.2' });
    expect(other.status).toBe(422);
    expect(other.body.error).toBe('mail_password_required');
    const otherUser = await admin.post('/v1/ops/settings/mail/test').set(json).send({ ...noPass, username: `x.${s}@example.test` });
    expect(otherUser.body.error).toBe('mail_password_required');
  });

  it('ส่งอีเมลทดสอบ: สำเร็จ = นับสถิติ · ผู้รับถูกปฏิเสธ = บอกสาเหตุ + ส่งไม่ได้ล่าสุด', async () => {
    const n = smtp.mails.length;
    const ok = await admin.post('/v1/ops/settings/mail/send-test').set(json).send({ to: `zo.${s}@example.test` });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, source: 'db' });
    expect(smtp.mails.length).toBe(n + 1);
    const bad = await admin.post('/v1/ops/settings/mail/send-test').set(json).send({ to: `reject.${s}@example.test` });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('mail_recipient_rejected');
    const v = (await admin.get('/v1/ops/settings/mail')).body;
    expect(v.stats.today.sent).toBeGreaterThanOrEqual(2);
    expect(v.stats.today.failed).toBeGreaterThanOrEqual(1);
    expect(v.stats.lastFailure.code).toBe('mail_recipient_rejected');
    expect(v.lastTest.ok).toBe(false);
  });

  it('ปิดการส่งทั้งระบบ: ระบบไม่ส่ง · ส่งทดสอบ = mail_disabled · เปิดคืนได้ · ลงประวัติ', async () => {
    const off = await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    const n = smtp.mails.length;
    expect(await app.get(Mailer).send({ to: `cust.${s}@example.test`, subject: 'x', text: 'y' })).toBe(false);
    expect(await app.get(Mailer).isEnabled()).toBe(false);
    expect(smtp.mails.length).toBe(n);
    const t = await admin.post('/v1/ops/settings/mail/send-test').set(json).send({ to: `zo.${s}@example.test` });
    expect(t.body.error).toBe('mail_disabled');
    const on = await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: true });
    expect(on.body.enabled).toBe(true);
    expect(await app.get(Mailer).isEnabled()).toBe(true);
    const actions = (on.body.history as Array<{ action: string }>).map((h) => h.action);
    expect(actions.slice(0, 3)).toEqual(['enable', 'test_send', 'disable']);
    expect(actions).toContain('update');
  });

  it('เปิด/ปิดไม่เปลี่ยน "บันทึกโดย" · รหัสที่เก็บถอดไม่ได้ = ให้พิมพ์ใหม่ (ไม่ใช่ 500) · ระหว่างนั้นระบบใช้ค่าสำรอง', async () => {
    const before = (await admin.get('/v1/ops/settings/mail')).body.updatedAt;
    await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: false });
    const on = await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: true });
    expect(on.body.updatedAt).toBe(before);
    // เช่น เปลี่ยน CHANNEL_ENC_KEY แล้ว
    await pdb.update(mailSettings).set({ passwordSealed: 'v1.bad.bad.bad' }).where(eq(mailSettings.id, true));
    app.get(Mailer).forget();
    const v = await admin.get('/v1/ops/settings/mail');
    expect(v.status).toBe(200);
    expect(v.body.account.hasPassword).toBe(false);
    const { password: _p, ...noPass } = account();
    const t = await admin.post('/v1/ops/settings/mail/test').set(json).send(noPass);
    expect(t.status).toBe(422);
    expect(t.body.error).toBe('mail_password_required');
    const latest = async () => JSON.parse((await valkey.lindex(DEV_MAIL_KEY, 0)) ?? '{}').subject as string | undefined;
    expect(await app.get(Mailer).send({ to: `cust.${s}@example.test`, subject: `fallback ${s}`, text: 'y' })).toBe(true);
    expect(await latest()).toBe(`fallback ${s}`);
    const fixed = await admin.put('/v1/ops/settings/mail').set(json).send(account());
    expect(fixed.status).toBe(200);
    expect(fixed.body.account.hasPassword).toBe(true);
  });

  it('ไม่มีค่าในฐานข้อมูล + ปิดอยู่ = เครื่องพัฒนาก็ไม่เก็บอีเมล', async () => {
    // รายการในเครื่องพัฒนาเก็บ 200 ฉบับล่าสุด (เต็มแล้วจำนวนไม่เปลี่ยน) → ดูหัวเรื่องของฉบับล่าสุดแทน
    const latest = async () => JSON.parse((await valkey.lindex(DEV_MAIL_KEY, 0)) ?? '{}').subject as string | undefined;
    await reset();
    await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: false });
    expect(await app.get(Mailer).send({ to: `cust.${s}@example.test`, subject: `off ${s}`, text: 'y' })).toBe(false);
    expect(await latest()).not.toBe(`off ${s}`);
    await admin.put('/v1/ops/settings/mail/enabled').set(json).send({ enabled: true });
    expect(await app.get(Mailer).send({ to: `cust.${s}@example.test`, subject: `on ${s}`, text: 'y' })).toBe(true);
    expect(await latest()).toBe(`on ${s}`);
  });
});
