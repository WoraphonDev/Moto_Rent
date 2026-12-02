// กฎของตัวส่งอีเมล (ฟังก์ชันล้วน) · ที่อยู่ภายในที่ production ห้ามต่อ · แปลง error เป็นสาเหตุ · อ่านค่าเดิมจาก .env
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { envMailAccount, isPrivateAddress, Mailer, mailFailure, mailSecurity } from '../src/mail/mailer.js';

describe('ที่อยู่ภายใน (production ห้ามต่อ)', () => {
  it.each(['2002:a00:1::1', '2001:0:4136:e378::1', '::a00:1', '127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip'])('%s = ภายใน', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it.each(['142.250.4.108', '8.8.8.8', '2404:6800:4003:c00::6c', '::ffff:8.8.8.8'])('%s = ภายนอก', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('สาเหตุที่ส่งไม่ได้', () => {
  it.each([
    [{ code: 'EAUTH', responseCode: 535 }, 'mail_auth_failed'],
    [{ code: 'EDNS', message: 'getaddrinfo ENOTFOUND smtp.x' }, 'mail_host_not_found'],
    [{ code: 'ETIMEDOUT', message: 'Connection timeout' }, 'mail_timeout'],
    [new Error('MailDeadline'), 'mail_timeout'],
    [{ code: 'ESOCKET', message: 'wrong version number' }, 'mail_tls_failed'],
    [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 }, 'mail_recipient_rejected'],
    [{ code: 'EENVELOPE', command: 'MAIL FROM', responseCode: 553 }, 'mail_sender_rejected'],
    [{ code: 'ESOCKET', message: 'connect ECONNREFUSED 1.2.3.4:587' }, 'mail_connect_failed'],
    [{ code: 'EENVELOPE', message: 'No recipients defined' }, 'mail_failed'],
    [{ message: 'something else' }, 'mail_failed'],
  ])('%o → %s', (e, code) => {
    expect(mailFailure(e)).toBe(code);
  });
});

describe('พอร์ต → การเข้ารหัส', () => {
  it('465/2465 = TLS · อื่น = STARTTLS', () => {
    expect(mailSecurity(465)).toBe('tls');
    expect(mailSecurity(2465)).toBe('tls');
    expect(mailSecurity(587)).toBe('starttls');
    expect(mailSecurity(25)).toBe('starttls');
  });
});

describe('ค่าเดิมจาก .env (ตั้งด้วย set-smtp.sh)', () => {
  it('อ่าน host พอร์ต ผู้ใช้ รหัส (ถอด encode) ชื่อผู้ส่งภาษาไทย', () => {
    const a = envMailAccount({ SMTP_URL: 'smtps://u%40gmail.com:ab%24cd%40e@smtp.gmail.com:465', MAIL_FROM: 'KeyGecko ระบบเช่า <u@gmail.com>' } as Config);
    expect(a).toEqual({ host: 'smtp.gmail.com', port: 465, username: 'u@gmail.com', password: 'ab$cd@e', fromName: 'KeyGecko ระบบเช่า', fromEmail: 'u@gmail.com' });
  });
  it('MAIL_FROM แบบมีเครื่องหมายคำพูด / ไม่มีชื่อ · ไม่มีพอร์ต = ค่าตามแบบ', () => {
    expect(envMailAccount({ SMTP_URL: 'smtp://a:b@mail.x.com?requireTLS=true', MAIL_FROM: '"Moto Rent" <no@x.com>' } as Config)).toMatchObject({ port: 587, fromName: 'Moto Rent', fromEmail: 'no@x.com' });
    expect(envMailAccount({ SMTP_URL: 'smtps://a:b@mail.x.com', MAIL_FROM: 'no@x.com' } as Config)).toMatchObject({ port: 465, fromName: '', fromEmail: 'no@x.com' });
    expect(envMailAccount({} as Config)).toBeNull();
  });
});

describe('production: กันต่อเครือข่ายภายใน · ตรวจใบรับรอง (ไม่ต้องมีฐานข้อมูล)', () => {
  const prod = () => new Mailer({ NODE_ENV: 'production', CHANNEL_ENC_KEY: Buffer.alloc(32, 7).toString('base64') } as Config, {} as never, {} as never);
  const acc = { username: 'u@x.com', password: 'p' };
  it.each([
    ['127.0.0.1', 465],
    ['10.0.0.5', 587],
    ['169.254.169.254', 587],
    ['localhost', 465],
    ['smtp.gmail.com', 2526],
    ['smtp.gmail.com', 5432],
  ])('%s:%i = mail_host_not_allowed', async (host, port) => {
    await expect(prod().transportFor({ host, port, ...acc })).rejects.toMatchObject({ code: 'mail_host_not_allowed' });
  });
  it('เซิร์ฟเวอร์ภายนอก: ต่อด้วย IP ที่ตรวจแล้ว · ตรวจใบรับรองกับชื่อเครื่อง · 587 บังคับ STARTTLS', async () => {
    const t = await prod().transportFor({ host: '142.250.4.108', port: 587, ...acc });
    const o = (t as unknown as { options: { host: string; secure: boolean; requireTLS: boolean; tls: { rejectUnauthorized: boolean } } }).options;
    expect(o).toMatchObject({ host: '142.250.4.108', secure: false, requireTLS: true, tls: { rejectUnauthorized: true } });
  });
});

describe('อ่านค่าตั้งไม่ได้ชั่วคราว', () => {
  const dev = { NODE_ENV: 'development', SMTP_URL: 'smtp://a:b@smtp.example.com:587' } as Config;
  const row = { enabled: false, host: null, port: null, username: null, password_sealed: null, from_name: null, from_email: null, updated_at: new Date().toISOString() };
  it('ปิดการส่งไว้แล้ว ฐานข้อมูลสะดุด = ยังปิด (ไม่หลุดไปส่งด้วย .env)', async () => {
    let fail = false;
    const db = { execute: async () => (fail ? Promise.reject(new Error('down')) : { rows: [row] }) };
    const m = new Mailer(dev, {} as never, db as never);
    expect(await m.sendDetailed({ to: 'a@b.c', subject: 's', text: 't' })).toEqual({ ok: false, code: 'mail_disabled' });
    fail = true;
    m.forget();
    expect(await m.sendDetailed({ to: 'a@b.c', subject: 's', text: 't' })).toEqual({ ok: false, code: 'mail_disabled' });
    expect(await m.isEnabled()).toBe(false);
  });
  it('ถอดรหัสผ่านที่เก็บไว้ไม่ได้ = ใช้บัญชีใน .env แทน (ไม่ใช่ส่งไม่ได้ทุกฉบับ)', async () => {
    const bad = { ...row, enabled: true, host: 'smtp.x.com', port: 465, username: 'u', password_sealed: 'v1.bad.bad.bad', from_name: 'n', from_email: 'u@x.com' };
    const m = new Mailer(dev, {} as never, { execute: async () => ({ rows: [bad] }) } as never);
    const r = await (m as unknown as { resolve: () => Promise<{ source: string }> }).resolve();
    expect(r.source).toBe('env');
    expect(await m.isEnabled()).toBe(true);
  });
});
