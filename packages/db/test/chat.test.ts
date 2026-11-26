// ADR 0003 · แชตรวม: แยกข้อมูลระหว่างร้าน + สิทธิ์ตามบทบาท + webhook ingest + โควตา + ลบตามอายุ
// ใช้บัญชีของ API (rental_api) ที่อยู่ใต้ RLS · บัญชีเจ้าของ schema ใช้แค่ย้อนเวลาข้อมูลทดสอบ
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental';
const WORKER_URL = process.env.DATABASE_WORKER_URL ?? 'postgres://rental_worker_api:rental_worker_dev@localhost:54330/rental';
const suffix = randomBytes(3).toString('hex');
let db: Db;
let owner: Db;
let worker: Db;

interface Org {
  orgId: string;
  ownerId: string;
}

async function createOrg(tag: string): Promise<Org> {
  const r = await db.execute<{ user_id: string; org_id: string }>(
    sql`select * from auth.create_org(${`c${tag}-${suffix}`}, ${`Shop ${tag}`}, ${`c${tag}.owner.${suffix}`}, ${'Owner'}, ${null}, ${'hash'})`,
  );
  const row = r.rows[0]!;
  return { orgId: row.org_id, ownerId: row.user_id };
}

async function addMember(org: Org, username: string, role: string): Promise<string> {
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: org.ownerId, orgId: org.orgId }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, kind, username, display_name, role, invited_by, expires_at)
      values (${org.orgId}, ${token}, 'invite', ${username}, ${username}, ${role}, ${org.ownerId}, now() + interval '1 day')`),
  );
  const r = await db.execute<{ user_id: string }>(sql`select * from auth.accept_invitation(${token}, ${'hash2'})`);
  return r.rows[0]!.user_id;
}

const key = () => randomBytes(32).toString('base64url');

async function connect(org: Org, provider: 'line' | 'messenger'): Promise<{ id: string; webhookKey: string }> {
  const webhookKey = key();
  const r = await withTenant(db, { userId: org.ownerId, orgId: org.orgId }, (tx) =>
    tx.execute<{ id: string }>(sql`insert into chat_connections (org_id, provider, secret_enc, token_enc, secret_last4, token_last4, webhook_key, created_by)
      values (${org.orgId}, ${provider}, 'v1.x.y.z', 'v1.x.y.z', 'abcd', 'wxyz', ${webhookKey}, ${org.ownerId}) returning id`),
  );
  return { id: r.rows[0]!.id, webhookKey };
}

async function ingest(connectionId: string, user: string, msg: string, body = 'Hello there') {
  const r = await db.execute<{ conversation_id: string; message_id: string | null; inserted: boolean; new_conversation: boolean; org_id: string }>(
    sql`select * from auth.chat_ingest(${connectionId}, ${user}, ${msg}, 'text', ${body}, ${null}, ${null}, now())`,
  );
  return r.rows[0]!;
}

async function rejectsWith(p: Promise<unknown>, pattern: RegExp) {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string } };
    expect(err.cause?.message ?? err.message).toMatch(pattern);
    return;
  }
  throw new Error(`expected rejection matching ${pattern}`);
}

let a: Org;
let b: Org;
let staffA: string;
let lineA: { id: string; webhookKey: string };
let lineB: { id: string; webhookKey: string };
let convA: string;

beforeAll(async () => {
  db = createDb(APP_URL, 4);
  owner = createDb(OWNER_URL, 1);
  worker = createDb(WORKER_URL, 1);
  a = await createOrg('a');
  b = await createOrg('b');
  staffA = await addMember(a, `chs.${suffix}`, 'staff');
  lineA = await connect(a, 'line');
  lineB = await connect(b, 'line');
  convA = (await ingest(lineA.id, 'Uaaaa', 'm1')).conversation_id;
  await ingest(lineB.id, 'Ubbbb', 'm1');
});

afterAll(async () => {
  await db.$client.end();
  await owner.$client.end();
  await worker.$client.end();
});

const asA = <T>(fn: Parameters<typeof withTenant<T>>[2], userId = a.ownerId) => withTenant(db, { userId, orgId: a.orgId }, fn);

describe('แชต · แยกข้อมูลระหว่างร้าน', () => {
  it('ร้าน A เห็นเฉพาะการเชื่อมต่อ/บทสนทนา/ข้อความของร้าน A', async () => {
    const r = await asA((tx) =>
      tx.execute<{ n: string; c: string; m: string }>(sql`select
        (select count(*) from chat_connections where org_id <> ${a.orgId}) as n,
        (select count(*) from chat_conversations where org_id <> ${a.orgId}) as c,
        (select count(*) from chat_messages where org_id <> ${a.orgId}) as m`),
    );
    expect(r.rows[0]).toEqual({ n: '0', c: '0', m: '0' });
    const mine = await asA((tx) => tx.execute(sql`select id from chat_conversations`));
    expect(mine.rows).toHaveLength(1);
  });

  it('ไม่มีร้าน = ไม่เห็นอะไร', async () => {
    const r = await withTenant(db, { userId: null, orgId: null }, (tx) => tx.execute(sql`select id from chat_messages`));
    expect(r.rows).toHaveLength(0);
  });

  it('ผูกลูกค้าของร้านอื่นไม่ได้ (FK ไม่ตรวจร้าน แต่ trigger ตรวจ)', async () => {
    const c = await withTenant(db, { userId: b.ownerId, orgId: b.orgId }, (tx) =>
      tx.execute<{ id: string }>(sql`insert into customers (org_id, full_name) values (${b.orgId}, 'B customer') returning id`),
    );
    await rejectsWith(asA((tx) => tx.execute(sql`update chat_conversations set customer_id = ${c.rows[0]!.id} where id = ${convA}`)), /chat_link_other_org/);
  });

  it('ข้อความขาออกเขียนลงบทสนทนาของร้านอื่นไม่ได้', async () => {
    const convB = await withTenant(db, { userId: b.ownerId, orgId: b.orgId }, (tx) => tx.execute<{ id: string }>(sql`select id from chat_conversations`));
    await rejectsWith(
      asA((tx) => tx.execute(sql`insert into chat_messages (org_id, conversation_id, direction, body, sent_by) values (${a.orgId}, ${convB.rows[0]!.id}, 'out', 'x', ${a.ownerId})`)),
      /row-level security/,
    );
  });
});

describe('แชต · สิทธิ์ตามบทบาท', () => {
  it('พนักงานเชื่อม/แก้/ลบช่องทางไม่ได้ และแก้ค่าตั้งไม่ได้', async () => {
    await rejectsWith(
      asA((tx) => tx.execute(sql`insert into chat_connections (org_id, provider, secret_enc, token_enc, secret_last4, token_last4, webhook_key)
        values (${a.orgId}, 'messenger', 'x', 'x', 'abcd', 'abcd', ${key()})`), staffA),
      /row-level security/,
    );
    const u = await asA((tx) => tx.execute(sql`update chat_connections set status = 'disabled' where id = ${lineA.id}`), staffA);
    expect(u.rowCount).toBe(0);
    await rejectsWith(asA((tx) => tx.execute(sql`insert into chat_settings (org_id) values (${a.orgId})`), staffA), /row-level security/);
  });

  it('พนักงานตอบแชตได้ แต่ปลอมเป็นข้อความลูกค้า/คนอื่นไม่ได้', async () => {
    await asA((tx) => tx.execute(sql`insert into chat_messages (org_id, conversation_id, direction, body, sent_by, status) values (${a.orgId}, ${convA}, 'out', 'ok', ${staffA}, 'sending')`), staffA);
    await rejectsWith(
      asA((tx) => tx.execute(sql`insert into chat_messages (org_id, conversation_id, direction, body, sent_by) values (${a.orgId}, ${convA}, 'in', 'fake', ${staffA})`), staffA),
      /row-level security/,
    );
    await rejectsWith(
      asA((tx) => tx.execute(sql`insert into chat_messages (org_id, conversation_id, direction, body, sent_by) values (${a.orgId}, ${convA}, 'out', 'x', ${a.ownerId})`), staffA),
      /row-level security/,
    );
  });

  it('0077 · ข้อความจากลูกค้าแก้สถานะ/ช่องทาง/รหัสภายนอกไม่ได้ · ใส่คำแปลได้', async () => {
    await rejectsWith(
      asA((tx) => tx.execute(sql`update chat_messages set status = 'failed' where conversation_id = ${convA} and direction = 'in'`), staffA),
      /chat_inbound_readonly/,
    );
    await rejectsWith(
      asA((tx) => tx.execute(sql`update chat_messages set external_id = 'forged' where conversation_id = ${convA} and direction = 'in'`)),
      /chat_inbound_readonly/,
    );
    const r = await asA((tx) => tx.execute(sql`update chat_messages set translated_text = 'สวัสดี' where conversation_id = ${convA} and direction = 'in' returning id`), staffA);
    expect(r.rows.length).toBeGreaterThan(0);
  });

  it('0077 · ตั้งวันปิดข้อพิพาทเองไม่ได้ (ย้อนวันให้ลบเร็ว) · ปิดแล้วระบบตั้งเป็นตอนนี้', async () => {
    await rejectsWith(
      asA((tx) => tx.execute(sql`update chat_conversations set dispute_closed_at = now() - interval '400 days' where id = ${convA}`), staffA),
      /permission denied/,
    );
    await asA((tx) => tx.execute(sql`update chat_conversations set dispute_open = true where id = ${convA}`));
    await asA((tx) => tx.execute(sql`update chat_conversations set dispute_open = false where id = ${convA}`));
    const [c] = (await owner.execute<{ at: string }>(sql`select dispute_closed_at as at from chat_conversations where id = ${convA}`)).rows;
    expect(Math.abs(Date.now() - new Date(c!.at).getTime())).toBeLessThan(60_000);
    // แม้เจ้าของตาราง (ฟังก์ชันระบบ) แก้ตรง ๆ ก็ไม่ย้อน: trigger คงค่าเดิม
    await owner.execute(sql`update chat_conversations set dispute_closed_at = now() - interval '400 days' where id = ${convA}`);
    const [d] = (await owner.execute<{ at: string }>(sql`select dispute_closed_at as at from chat_conversations where id = ${convA}`)).rows;
    expect(d!.at).toEqual(c!.at);
  });

  it('แก้เนื้อหาข้อความที่บันทึกแล้วไม่ได้ · ลบเองไม่ได้', async () => {
    await rejectsWith(asA((tx) => tx.execute(sql`update chat_messages set body = 'edited' where conversation_id = ${convA}`)), /permission denied/);
    await rejectsWith(asA((tx) => tx.execute(sql`delete from chat_messages where conversation_id = ${convA}`)), /permission denied/);
  });

  it('ยอดใช้: เขียนตรงไม่ได้ · เพิ่มผ่านฟังก์ชันไม่เกินเพดาน', async () => {
    await rejectsWith(asA((tx) => tx.execute(sql`insert into chat_usage (org_id, month) values (${a.orgId}, '2026-01')`), staffA), /permission denied/);
    const take = (n: number) => asA((tx) => tx.execute<{ ok: boolean }>(sql`select app.chat_usage_take('line_push', '2026-11', ${n}, 3) as ok`), staffA).then((r) => r.rows[0]!.ok);
    expect(await take(2)).toBe(true);
    expect(await take(2)).toBe(false);
    expect(await take(1)).toBe(true);
    expect(await take(1)).toBe(false);
    await asA((tx) => tx.execute(sql`select app.chat_usage_refund('line_push', '2026-11', 1)`), staffA);
    expect(await take(1)).toBe(true);
  });

  it('ยอดใช้: กดพร้อมกันก็ไม่เกินเพดาน', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => asA((tx) => tx.execute<{ ok: boolean }>(sql`select app.chat_usage_take('translate', '2026-10', 100, 500) as ok`))),
    );
    expect(results.filter((r) => r.rows[0]!.ok)).toHaveLength(5);
  });

  it('ไม่มีร้าน = เรียกฟังก์ชันโควตาไม่ได้', async () => {
    await rejectsWith(withTenant(db, { userId: null, orgId: null }, (tx) => tx.execute(sql`select app.chat_usage_take('translate', '2026-10', 1, 5)`)), /forbidden/);
  });
});

describe('แชต · webhook ingest', () => {
  it('ข้อความเดิมส่งซ้ำ = ไม่เพิ่มซ้ำ · นับยังไม่อ่าน', async () => {
    const first = await ingest(lineA.id, 'Udup', 'dup-1');
    const again = await ingest(lineA.id, 'Udup', 'dup-1');
    expect(first.inserted).toBe(true);
    expect(first.new_conversation).toBe(true);
    expect(again.inserted).toBe(false);
    expect(again.conversation_id).toBe(first.conversation_id);
    const r = await asA((tx) => tx.execute<{ unread_count: number; n: string }>(sql`select unread_count, (select count(*) from chat_messages where conversation_id = ${first.conversation_id}) as n from chat_conversations where id = ${first.conversation_id}`));
    expect(r.rows[0]).toEqual({ unread_count: 1, n: '1' });
  });

  it('การเชื่อมต่อที่ปิดแล้ว = ไม่รับข้อความ · key ผิด = ไม่เจอ', async () => {
    const tmp = await connect(b, 'messenger');
    await withTenant(db, { userId: b.ownerId, orgId: b.orgId }, (tx) => tx.execute(sql`update chat_connections set status = 'disabled' where id = ${tmp.id}`));
    await rejectsWith(ingest(tmp.id, 'Uoff', 'm'), /chat_connection_inactive/);
    const r = await db.execute(sql`select * from auth.chat_webhook_lookup(${tmp.webhookKey})`);
    expect(r.rows).toHaveLength(0);
    const ok = await db.execute<{ org_id: string }>(sql`select * from auth.chat_webhook_lookup(${lineA.webhookKey})`);
    expect(ok.rows[0]!.org_id).toBe(a.orgId);
  });

  it('reply token ใช้ได้ครั้งเดียว และเฉพาะการเชื่อมต่อของบทสนทนานั้น', async () => {
    await db.execute(sql`select * from auth.chat_ingest(${lineA.id}, 'Ureply', 'r-1', 'text', 'hi', 'sealed-token', now() + interval '50 seconds', now())`);
    const conv = await asA((tx) => tx.execute<{ id: string }>(sql`select id from chat_conversations where external_user_id = 'Ureply'`));
    const id = conv.rows[0]!.id;
    const wrong = await db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${lineB.id}, ${id}) as t`);
    expect(wrong.rows[0]!.t).toBeNull();
    const t1 = await db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${lineA.id}, ${id}) as t`);
    const t2 = await db.execute<{ t: string | null }>(sql`select auth.chat_take_reply(${lineA.id}, ${id}) as t`);
    expect([t1.rows[0]!.t, t2.rows[0]!.t]).toEqual(['sealed-token', null]);
  });

  it('เวลาจากผู้ให้บริการในอนาคตถูกปรับเป็นตอนนี้', async () => {
    await db.execute(sql`select * from auth.chat_ingest(${lineA.id}, 'Ufuture', 'f-1', 'text', 'hi', ${null}, ${null}, now() + interval '3 days')`);
    const r = await asA((tx) => tx.execute<{ ok: boolean }>(sql`select m.created_at <= now() as ok from chat_messages m join chat_conversations c on c.id = m.conversation_id where c.external_user_id = 'Ufuture'`));
    expect(r.rows[0]!.ok).toBe(true);
  });
});

describe('แชต · ลบตามอายุ 90 วัน', () => {
  async function oldConversation(user: string, daysAgo: number) {
    const x = await ingest(lineA.id, user, `${user}-m`);
    await owner.execute(sql`update chat_messages set created_at = now() - make_interval(days => ${daysAgo}) where conversation_id = ${x.conversation_id}`);
    await owner.execute(sql`update chat_conversations set last_message_at = now() - make_interval(days => ${daysAgo}) where id = ${x.conversation_id}`);
    return x.conversation_id;
  }
  const exists = async (id: string) => (await owner.execute(sql`select 1 from chat_conversations where id = ${id}`)).rows.length === 1;
  const msgCount = async (id: string) => Number((await owner.execute<{ n: string }>(sql`select count(*) as n from chat_messages where conversation_id = ${id}`)).rows[0]!.n);

  it('เกิน 90 วัน = ลบ · ไม่ถึง = เก็บ · มีข้อพิพาท = เก็บ · ปิดข้อพิพาทไม่ถึง 90 วัน = เก็บ', async () => {
    const old = await oldConversation('Uold', 91);
    const fresh = await oldConversation('Ufresh', 80);
    const disputed = await oldConversation('Udispute', 120);
    await asA((tx) => tx.execute(sql`update chat_conversations set dispute_open = true where id = ${disputed}`));
    const closedRecently = await oldConversation('Uclosed', 120);
    await asA((tx) => tx.execute(sql`update chat_conversations set dispute_open = true where id = ${closedRecently}`));
    await asA((tx) => tx.execute(sql`update chat_conversations set dispute_open = false where id = ${closedRecently}`));

    await worker.execute(sql`select app.chat_purge(90)`);
    expect(await exists(old)).toBe(false);
    expect(await msgCount(fresh)).toBe(1);
    expect(await msgCount(disputed)).toBe(1);
    expect(await msgCount(closedRecently)).toBe(1);
  });

  it('ผูกสัญญาที่ยังเปิด = เก็บ · สัญญาคืนแล้วไม่ถึง 90 วัน = เก็บ · คืนเกิน 90 วัน = ลบ', async () => {
    const mk = async (status: string, returnedDaysAgo: number | null) => {
      const r = await withTenant(owner, { userId: a.ownerId, orgId: a.orgId }, (tx) => tx.execute<{ id: string }>(sql`
        with c as (insert into customers (org_id, full_name) values (${a.orgId}, 'C') returning id)
        insert into rentals (id, org_id, customer_id, status, start_at, due_at, returned_at, created_by)
        select uuidv7(), ${a.orgId}, c.id, ${status}, now() - interval '200 days', now() - interval '199 days',
               ${returnedDaysAgo === null ? null : sql`now() - make_interval(days => ${returnedDaysAgo})`}, ${a.ownerId} from c returning id`));
      return r.rows[0]!.id;
    };
    const active = await oldConversation('Uactive', 150);
    const returnedRecent = await oldConversation('Uretrecent', 150);
    const returnedOld = await oldConversation('Uretold', 150);
    await owner.execute(sql`update chat_conversations set rental_id = ${await mk('active', null)} where id = ${active}`);
    await owner.execute(sql`update chat_conversations set rental_id = ${await mk('returned', 30)} where id = ${returnedRecent}`);
    await owner.execute(sql`update chat_conversations set rental_id = ${await mk('returned', 100)} where id = ${returnedOld}`);

    await worker.execute(sql`select app.chat_purge(90)`);
    expect(await msgCount(active)).toBe(1);
    expect(await msgCount(returnedRecent)).toBe(1);
    expect(await exists(returnedOld)).toBe(false);
  });

  it('ตั้งอายุสั้นกว่า 90 วันไม่ได้ (0077 · เดิม 30)', async () => {
    await rejectsWith(worker.execute(sql`select app.chat_purge(7)`), /retention_too_short/);
    await rejectsWith(worker.execute(sql`select app.chat_purge(89)`), /retention_too_short/);
  });

  it('0078 · role ของ API ร้านเรียกฟังก์ชันลบข้ามร้านไม่ได้ (เฉพาะงานเบื้องหลัง)', async () => {
    for (const q of [sql`select app.chat_purge(90)`, sql`select * from app.media_due_for_purge(1)`, sql`select app.mask_passports_due(30, 1)`, sql`select app.purge_signup_attempts(90)`]) {
      await rejectsWith(db.execute(q), /permission denied/);
    }
  });
});
