// B9 · AUTH-08c ยินยอมข้อกำหนด/ความเป็นส่วนตัว (Q8) · Q12 ลบคำขอสมัครเกิน 90 วัน
import type { INestApplication } from '@nestjs/common';
import { LEGAL_VERSION, RETENTION } from '@rental/core';
import { createDb, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PurgeService } from '../src/p1/purge.service.js';
import { json, startApp, suffix } from './helpers.js';

let app: INestApplication;
let ownerDb: Db;
const s = suffix();
const base = (tag: string) => ({ shopName: `C ${tag} ${s}`, slug: `c${tag}-${s}`, username: `c${tag}.${s}`, email: `c${tag}.${s}@example.test`, displayName: 'x', password: 'Owner-island-2026' });
const orgsBySlug = async (slug: string) => Number((await ownerDb.execute<{ n: number }>(sql`select count(*)::int as n from orgs where slug = ${slug}`)).rows[0]!.n);

beforeAll(async () => {
  app = await startApp();
  ownerDb = createDb(process.env.DATABASE_OWNER_URL!, 1);
});
afterAll(async () => {
  await ownerDb.$client.end();
  await app.close();
});

describe('AUTH-08c ยินยอมตอนสมัคร', () => {
  it('ไม่ติ๊กยอมรับ (ไม่มีเลขฉบับ) สมัครไม่ได้ · ไม่สร้างร้าน', async () => {
    const r = await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send(base('a'));
    expect(r.status).toBe(400);
    expect(await orgsBySlug(`ca-${s}`)).toBe(0);
  });

  it('ฉบับเก่า/ไม่ตรง → terms_outdated · ไม่สร้างร้าน', async () => {
    const r = await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send({ ...base('b'), termsVersion: 'draft-0' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('terms_outdated');
    expect(await orgsBySlug(`cb-${s}`)).toBe(0);
  });

  it('ยอมรับ → บันทึก ข้อกำหนด + ความเป็นส่วนตัว (เลขฉบับ เวลา ผู้ใช้) พร้อมร้าน', async () => {
    const before = Date.now();
    const r = await request(app.getHttpServer()).post('/v1/auth/signup').set(json).send({ ...base('c'), termsVersion: LEGAL_VERSION });
    expect(r.status).toBe(201);
    const rows = (
      await ownerDb.execute<{ document: string; version: string; accepted_at: Date; username: string; slug: string }>(sql`
        select c.document, c.version, c.accepted_at, u.username, o.slug from consents c join users u on u.id = c.user_id join orgs o on o.id = c.org_id
         where o.slug = ${`cc-${s}`} order by c.document`)
    ).rows;
    expect(rows.map((x) => [x.document, x.version, x.username])).toEqual([
      ['privacy', LEGAL_VERSION, `cc.${s}`],
      ['terms', LEGAL_VERSION, `cc.${s}`],
    ]);
    expect(new Date(rows[0]!.accepted_at).getTime()).toBeGreaterThanOrEqual(before - 5_000);
  });
});

describe('Q12 ลบคำขอสมัครเก่า', () => {
  it('เกิน 90 วันลบ · ยังไม่ถึงไม่ลบ · คืนจำนวน · ตั้งสั้นกว่า 30 วันไม่ได้', async () => {
    const h = () => createHash('sha256').update(randomBytes(32)).digest('hex');
    const old = h();
    const recent = h();
    await ownerDb.execute(sql`insert into signup_attempts (attempt_hash, state, created_at) values (${old}, 'abandoned', now() - interval '91 days'), (${recent}, 'abandoned', now() - interval '89 days')`);
    const n = await app.get(PurgeService).purgeSignupAttempts();
    expect(n).toBeGreaterThanOrEqual(1);
    const left = (await ownerDb.execute<{ attempt_hash: string }>(sql`select attempt_hash from signup_attempts where attempt_hash in (${old}, ${recent})`)).rows.map((x) => x.attempt_hash);
    expect(left).toEqual([recent]);
    expect(RETENTION.signupAttemptDays).toBe(90);
    await expect(ownerDb.execute(sql`select app.purge_signup_attempts(7)`)).rejects.toThrow();
  });
});
