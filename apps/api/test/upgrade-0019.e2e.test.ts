// อัปเกรดฐานข้อมูลที่มีร้านจากกลไก 0018–0019 (orgs.signup_attempt_hash) → เวอร์ชันปัจจุบัน (signup_attempts)
// รันเฉพาะใน fixture อัปเกรด (MOTO_UPGRADE_FIXTURE=1): runner migrate ถึง 0019 → สมัครร้านผ่าน API เวอร์ชันนั้น → migrate ต่อ → เทสต์นี้
// ข้ามในชุดปกติ (ฐานข้อมูลใหม่ไม่มีร้านจากกลไกเดิม)
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeOwner, owner } from './barrier.js';
import { json, startApp } from './helpers.js';

interface Seeded {
  key: string;
  slug: string;
  username: string;
  orgId: string;
  case: 'fresh' | 'expired' | 'no_owner';
}
const enabled = process.env.MOTO_UPGRADE_FIXTURE === '1';
const seeded: Seeded[] = enabled ? (JSON.parse(process.env.MOTO_UPGRADE_SEEDED ?? '[]') as Seeded[]) : [];
const unusedKey = process.env.MOTO_UPGRADE_UNUSED_KEY ?? '';
const PW = process.env.MOTO_UPGRADE_PASSWORD ?? '';
const byCase = (c: Seeded['case']) => seeded.find((x) => x.case === c)!;

let app: INestApplication;

describe.runIf(enabled)('อัปเกรดจาก 0019 ที่มีร้านผูกรหัสคำขอเดิม', () => {
  beforeAll(async () => {
    delete process.env.OWNER_TOTP_REQUIRED;
    app = await startApp();
  });
  afterAll(async () => {
    await app?.close();
    await closeOwner();
  });

  it('ย้ายรหัสคำขอเดิมครบ: hash, ร้าน, เจ้าของคนแรก และเวลาสร้างเดิม (ไม่ใช่เวลาอัปเกรด)', async () => {
    expect(seeded).toHaveLength(3);
    for (const s of seeded) {
      const r = await owner().$client.query<{ state: string; org_id: string; owner_user_id: string | null; same_time: boolean; original_owner: string | null }>(
        `select a.state, a.org_id, a.owner_user_id, a.created_at = o.created_at as same_time,
                (select u.id from users u where u.username = $3) as original_owner
           from signup_attempts a join orgs o on o.id = a.org_id
          where a.attempt_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex') and o.slug = $2`,
        [s.key, s.slug, s.username],
      );
      expect(r.rows, s.case).toHaveLength(1);
      const row = r.rows[0]!;
      expect(row.state).toBe('created');
      expect(row.org_id).toBe(s.orgId);
      expect(row.same_time).toBe(true);
      // ร้านที่ไม่มีสมาชิกเจ้าของเหลือ: ยังเป็น created (สร้างแล้ว) แต่ระบุเจ้าของไม่ได้
      expect(row.owner_user_id).toBe(s.case === 'no_owner' ? null : row.original_owner);
    }
  });

  it('fresh: ถามผลคำขอเดิม → กู้ร้านเดิมได้', async () => {
    const s = byCase('fresh');
    const b = request.agent(app.getHttpServer());
    const r = await b.post('/v1/auth/signup/resolve').set(json).send({ attempt: s.key, password: PW });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', recovered: true, orgId: s.orgId });
    expect((await b.get('/v1/auth/me')).body.org.slug).toBe(s.slug);
  });

  it('expired: ร้านสร้างเกิน 30 นาที (เวลาเดิมคงไว้) → สร้างแล้วแต่กู้ไม่ได้ ไม่ใช่ not_created', async () => {
    const s = byCase('expired');
    const r = await request(app.getHttpServer()).post('/v1/auth/signup/resolve').set(json).send({ attempt: s.key, password: PW });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'signup_attempt_unrecoverable', slug: s.slug });
  });

  it('no_owner: ระบุเจ้าของไม่ได้ → สร้างแล้วแต่กู้ไม่ได้ ไม่ใช่ not_created', async () => {
    const s = byCase('no_owner');
    const r = await request(app.getHttpServer()).post('/v1/auth/signup/resolve').set(json).send({ attempt: s.key, password: PW });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'signup_attempt_unrecoverable', slug: s.slug });
  });

  it('รหัสที่ไม่เคยใช้ → not_created · ถามผลรหัสเดิมไม่สร้างร้านเพิ่มและไม่ปักทับ', async () => {
    const r = await request(app.getHttpServer()).post('/v1/auth/signup/resolve').set(json).send({ attempt: unusedKey, password: PW });
    expect(r.body).toEqual({ status: 'not_created' });
    // นับจาก hash ของรหัสคำขอเดิมโดยตรง (tombstone ไม่มี org_id จึง join ผ่านร้านไม่ได้)
    const n = await owner().$client.query<{ orgs: string; created: string; tomb: string }>(
      `select (select count(*) from orgs where id = any($1)) as orgs,
              (select count(*) from signup_attempts where attempt_hash = any($2) and state = 'created') as created,
              (select count(*) from signup_attempts where attempt_hash = any($2) and state <> 'created') as tomb`,
      [seeded.map((x) => x.orgId), seeded.map((x) => createHash('sha256').update(x.key).digest('hex'))],
    );
    expect(Number(n.rows[0]!.orgs)).toBe(3);
    expect(Number(n.rows[0]!.created)).toBe(3);
    expect(Number(n.rows[0]!.tomb)).toBe(0);
  });
});
