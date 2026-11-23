// B10 · ผลตรวจอิสระ (Codex @089fb64): pg_temp ในฟังก์ชัน definer · role งานเบื้องหลังแยก · ยกเลิกคำขอกู้บัญชีหลายคำขอ · โต้แย้งบิล = เจ้าของ
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental';
const WORKER_URL = process.env.DATABASE_WORKER_URL ?? 'postgres://rental_worker_api:rental_worker_dev@localhost:54330/rental';
const PLATFORM_URL = process.env.DATABASE_PLATFORM_URL ?? 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let app: Db;
let owner: Db;
let worker: Db;
let platform: Db;
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;
async function rejects(p: Promise<unknown>, pattern: RegExp) {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string } };
    expect(err.cause?.message ?? err.message).toMatch(pattern);
    return;
  }
  throw new Error(`expected rejection matching ${pattern}`);
}
async function shop(tag: string) {
  const o = await one<{ org_id: string; user_id: string }>(app.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  const token = randomBytes(8).toString('hex');
  await withTenant(app, { userId: o.user_id, orgId: o.org_id }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${o.org_id}, ${token}, ${`${tag}.m.${s}`}, 'm', 'manager', ${o.user_id}, now() + interval '1 day')`),
  );
  const m = await one<{ user_id: string }>(app.execute(sql`select * from auth.accept_invitation(${token}, 'h')`));
  return { orgId: o.org_id, owner: o.user_id, manager: m.user_id };
}

beforeAll(() => {
  app = createDb(APP_URL, 2);
  owner = createDb(OWNER_URL, 1);
  worker = createDb(WORKER_URL, 1);
  platform = createDb(PLATFORM_URL, 1);
});
afterAll(async () => {
  await Promise.all([app.$client.end(), owner.$client.end(), worker.$client.end(), platform.$client.end()]);
});

describe('SECURITY DEFINER ไม่ค้น pg_temp ก่อน (Codex #1)', () => {
  it('ทุกฟังก์ชัน definer ในทุก schema ของแอป (รวม pub) มี pg_temp ท้าย search_path', async () => {
    const rows = (
      await owner.execute<{ fn: string; path: string | null }>(sql`
        select p.oid::regprocedure::text as fn, (select c from unnest(p.proconfig) c where c like 'search_path=%') as path
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%'`)
    ).rows;
    expect(rows.some((r) => r.fn.startsWith('pub.'))).toBe(true);
    expect(rows.length).toBeGreaterThan(50);
    const bad = rows.filter((r) => !r.path || !/,\s*pg_temp$/.test(r.path));
    expect(bad).toEqual([]);
  });

  it('role ร้าน / ทีมงาน / งานเบื้องหลัง สร้างตารางหรือ view ชั่วคราวไม่ได้ (เงาของตาราง orgs)', async () => {
    // ทดลองในธุรกรรมที่ย้อนกลับเสมอ (ถ้าสร้างได้ จะไม่ค้างเป็นเงาของ orgs ในการเชื่อมต่อของเทสต์อื่น)
    for (const db of [app, platform, worker]) {
      await rejects(
        db.transaction(async (tx) => {
          await tx.execute(sql`create temp view orgs as select 1 as id`);
          throw new Error('temp view was created (should be denied)');
        }),
        /permission denied/,
      );
    }
  });
});

describe('ฟังก์ชันงานเบื้องหลัง = role rental_worker เท่านั้น (Codex #2)', () => {
  it('role ร้านเรียก push_due / outbox_claim / notify_insert / recovery_mature ไม่ได้', async () => {
    await rejects(app.execute(sql`select * from app.push_due(1)`), /permission denied/);
    await rejects(app.execute(sql`select * from app.outbox_claim(1)`), /permission denied/);
    await rejects(app.execute(sql`select app.notify_insert(${randomUUID()}, ${randomUUID()}, ${randomUUID()}, 'x', 't', 'b', null)`), /permission denied/);
    await rejects(app.execute(sql`select * from auth.recovery_mature('x')`), /permission denied/);
    await rejects(app.execute(sql`select app.invoice_due_emit()`), /permission denied/);
  });
  it('role งานเบื้องหลังเรียกได้ แต่อ่านตารางร้านตรงไม่ได้', async () => {
    await worker.execute(sql`select * from app.push_due(0)`);
    await rejects(worker.execute(sql`select * from public.customers limit 1`), /permission denied|does not exist/);
    await rejects(worker.execute(sql`select * from public.push_subscriptions limit 1`), /permission denied|does not exist/);
  });
});

describe('ยกเลิกคำขอกู้บัญชี (Codex #3)', () => {
  it('มีคำขอรอ 72 ชม. + คำขอใหม่ที่ยังเปิด → ยกเลิกจากเครื่องได้ทั้งสอง · ลิงก์ของทั้งสองใช้ไม่ได้', async () => {
    const sh = await shop('rc');
    const w = await one<{ id: string }>(owner.execute(sql`insert into recovery_requests (user_id, status, mode, wait_until) values (${sh.owner}, 'waiting', 'reset_2fa', now() + interval '72 hours') returning id`));
    const o = await one<{ id: string }>(owner.execute(sql`insert into recovery_requests (user_id) values (${sh.owner}) returning id`));
    await owner.execute(sql`insert into email_tokens (user_id, purpose, email, token_hash, request_id, expires_at) values (${sh.owner}, 'recovery', 'x@example.test', ${randomBytes(32).toString('hex')}, ${o.id}, now() + interval '30 minutes')`);
    const r = await one<{ uid: string | null }>(app.execute(sql`select auth.recovery_cancel(null, ${sh.owner}, 'device') as uid`));
    expect(r.uid).toBe(sh.owner);
    const st = (await owner.execute<{ id: string; status: string }>(sql`select id, status from recovery_requests where id in (${w.id}, ${o.id})`)).rows;
    expect(st.every((x) => x.status === 'cancelled')).toBe(true);
    const open = await one<{ n: number }>(owner.execute(sql`select count(*)::int as n from email_tokens where request_id in (${w.id}, ${o.id}) and used_at is null`));
    expect(open.n).toBe(0);
  });
});

describe('โต้แย้งยอดบิลค่าบริการ = เจ้าของเท่านั้น (Codex #8)', () => {
  it('ผู้จัดการเปิดเรื่องโต้แย้งไม่ได้ (RLS) · เรื่องทั่วไปเปิดได้', async () => {
    const sh = await shop('dm');
    const ctx = { userId: sh.manager, orgId: sh.orgId };
    // บิลค่าบริการจริงของร้านนี้ (ผ่านตัวตรวจบิล) · สร้างด้วยบัญชีเจ้าของ schema
    const op = await one<{ id: string }>(owner.execute(sql`insert into platform.operators (username, display_name, password_hash, roles) values (${`dm.op.${s}`}, 'op', 'h', array['billing']) returning id`));
    const inv = await one<{ id: string }>(
      owner.execute(sql`insert into platform.invoices (org_id, period, number, timezone, status, total, issued_by, due_at) values (${sh.orgId}, '2026-10', ${`SV-T-${s}`}, 'Asia/Bangkok', 'issued', 1800, ${op.id}, now() + interval '15 days') returning id`),
    );
    const dispute = (by: string) =>
      withTenant(app, { userId: by, orgId: sh.orgId }, (tx) =>
        tx.execute(sql`insert into support_cases (org_id, topic, body, opened_by, invoice_id, disputed_amount) values (${sh.orgId}, 'billing_dispute', 'ยอดไม่ตรงครับ ตรวจให้หน่อย', ${by}, ${inv.id}, 600)`),
      );
    await rejects(dispute(sh.manager), /row-level security/);
    await dispute(sh.owner);
    // รอบสอง: ผู้จัดการปิด/ตอบเรื่องโต้แย้งของเจ้าของไม่ได้ (เดิมปิดได้ = ถอนการคุ้มครองยอดค้าง)
    const [c] = (await owner.execute<{ id: string }>(sql`select id from support_cases where org_id = ${sh.orgId} and topic = 'billing_dispute'`)).rows;
    const closed = await withTenant(app, ctx, (tx) => tx.execute(sql`update support_cases set status = 'closed', closed_at = now() where id = ${c!.id} returning id`));
    expect(closed.rows).toHaveLength(0);
    await rejects(
      withTenant(app, ctx, (tx) => tx.execute(sql`insert into support_messages (org_id, case_id, author_kind, author_user_id, body) values (${sh.orgId}, ${c!.id}, 'shop', ${sh.manager}, 'ถอนเรื่องครับ')`)),
      /row-level security/,
    );
    const st = (await owner.execute<{ status: string }>(sql`select status from support_cases where id = ${c!.id}`)).rows[0]!;
    expect(st.status).toBe('new');
    await withTenant(app, ctx, (tx) => tx.execute(sql`insert into support_cases (org_id, topic, body, opened_by) values (${sh.orgId}, 'usage', 'ใช้งานไม่ได้ครับ ช่วยดูหน่อย', ${sh.manager})`));
  });
});
