// B4 · ทีมแพลตฟอร์ม: แยกฐานข้อมูลสองทาง
// - role แอปร้าน (rental_api → rental_app) แตะ schema platform ไม่ได้เลย
// - role ทีมงาน (rental_platform_api → rental_platform) อ่านตารางร้านตรง ๆ ไม่ได้ · เห็นร้านผ่าน platform.shop_* เท่านั้น
// - ประวัติการกระทำ/โน้ตภายใน แก้หรือลบไม่ได้
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const PLATFORM_URL = process.env.DATABASE_PLATFORM_URL ?? 'postgres://rental_platform_api:rental_platform_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let app: Db;
let ops: Db;
let orgId = '';
let owner = '';
let operatorId = '';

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

beforeAll(async () => {
  app = createDb(APP_URL, 2);
  ops = createDb(PLATFORM_URL, 2);
  const r = await app.execute<{ org_id: string; user_id: string }>(
    sql`select * from auth.create_org(${`pl-${s}`}, 'ร้านทดสอบแพลตฟอร์ม', ${`pl.o.${s}`}, 'เจ้าของ', null, 'h')`,
  );
  ({ org_id: orgId, user_id: owner } = r.rows[0]!);
  operatorId = (
    await ops.execute<{ id: string }>(
      sql`insert into platform.operators (username, display_name, roles, password_hash) values (${`op.${s}`}, 'ทีมงาน', array['admin'], 'h') returning id`,
    )
  ).rows[0]!.id;
});
afterAll(async () => {
  await Promise.allSettled([app.$client.end(), ops.$client.end()]);
});

describe('role แอปร้านแตะ schema platform ไม่ได้', () => {
  for (const t of ['operators', 'operator_sessions', 'operator_invitations', 'audit_log', 'shop_notes']) {
    it(`select platform.${t} → permission denied`, async () => {
      await rejects(app.execute(sql.raw(`select * from platform.${t} limit 1`)), /permission denied/);
    });
  }
  it('แม้อยู่ในธุรกรรมของเจ้าของร้าน ก็เรียกฟังก์ชัน platform.shop_list ไม่ได้', async () => {
    await rejects(withTenant(app, { userId: owner, orgId }, (tx) => tx.execute(sql`select * from platform.shop_list()`)), /permission denied/);
  });
  it('เขียนประวัติทีมงานปลอมไม่ได้', async () => {
    await rejects(app.execute(sql`insert into platform.audit_log (action) values ('fake')`), /permission denied/);
  });
});

describe('role ทีมงานอ่านตารางร้านตรง ๆ ไม่ได้', () => {
  for (const t of ['customers', 'rentals', 'bills', 'payments', 'media', 'users', 'orgs', 'usage_events', 'audit_log', 'sessions', 'user_totp']) {
    it(`select public.${t} → permission denied`, async () => {
      await rejects(ops.execute(sql.raw(`select 1 from public.${t} limit 1`)), /permission denied/);
    });
  }
  it('เรียกฟังก์ชัน auth.* ของร้านไม่ได้ (เช่น สร้าง session/ร้าน)', async () => {
    await rejects(ops.execute(sql`select * from auth.create_org('x-x', 'x', 'x.x.x', 'x', null, 'h')`), /permission denied/);
  });
});

describe('platform.shop_* คืนข้อมูลระดับร้าน', () => {
  it('shop_list เห็นร้านที่เพิ่งสมัคร + เจ้าของ · ยังไม่พร้อม (0 ประเภท/รถ)', async () => {
    const rows = (await ops.execute<Record<string, unknown>>(sql`select * from platform.shop_list() where org_id = ${orgId}`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'ร้านทดสอบแพลตฟอร์ม',
      status: 'active',
      owner_username: `pl.o.${s}`,
      owner_totp: false,
      types_count: 0,
      assets_count: 0,
      staff_count: 0,
      released_ever: false,
      releases_month: 0,
    });
    expect(Number(rows[0]!.amount_month)).toBe(0);
  });

  it('shop_list/shop_detail ไม่มีคอลัมน์ข้อมูลลูกค้า สัญญา หรือพาสปอร์ต', async () => {
    const cols = (
      await ops.execute<{ fn: string; cols: string }>(sql`
        select p.proname as fn, array_to_string(p.proargnames, ',') as cols
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'platform' and p.proname like 'shop_%'`)
    ).rows;
    expect(cols.map((c) => c.fn).sort()).toEqual(['shop_detail', 'shop_list', 'shop_usage']);
    for (const c of cols) expect(c.cols).not.toMatch(/customer|passport|rental_id|bill|password|secret|token|price/);
  });

  it('shop_detail ร้านที่ไม่มี = ไม่มีแถว', async () => {
    const rows = (await ops.execute(sql`select * from platform.shop_detail('00000000-0000-7000-8000-000000000000')`)).rows;
    expect(rows).toHaveLength(0);
  });

  it('shop_usage คืนเดือนย้อนหลังตามจำนวนที่ขอ (สูงสุด 24)', async () => {
    const three = (await ops.execute(sql`select * from platform.shop_usage(${orgId}, 3)`)).rows;
    expect(three).toHaveLength(3);
    const many = (await ops.execute(sql`select * from platform.shop_usage(${orgId}, 500)`)).rows;
    expect(many).toHaveLength(24);
  });
});

describe('ประวัติการกระทำ/โน้ตภายใน เพิ่มได้อย่างเดียว', () => {
  it('audit_log: เพิ่มได้ · แก้/ลบไม่ได้', async () => {
    const [row] = (
      await ops.execute<{ id: number }>(
        sql`insert into platform.audit_log (operator_id, action, org_id) values (${operatorId}, 'shop.view', ${orgId}) returning id`,
      )
    ).rows;
    await rejects(ops.execute(sql`update platform.audit_log set action = 'x' where id = ${row!.id}`), /append-only|permission denied/);
    await rejects(ops.execute(sql`delete from platform.audit_log where id = ${row!.id}`), /append-only|permission denied/);
  });
  it('shop_notes: เพิ่มได้ · แก้/ลบไม่ได้ · ว่างไม่ได้', async () => {
    const [n] = (
      await ops.execute<{ id: string }>(
        sql`insert into platform.shop_notes (org_id, operator_id, body) values (${orgId}, ${operatorId}, 'โทรคุยแล้ว') returning id`,
      )
    ).rows;
    await rejects(ops.execute(sql`update platform.shop_notes set body = 'x' where id = ${n!.id}`), /append-only|permission denied/);
    await rejects(ops.execute(sql`delete from platform.shop_notes where id = ${n!.id}`), /append-only|permission denied/);
    await rejects(ops.execute(sql`insert into platform.shop_notes (org_id, operator_id, body) values (${orgId}, ${operatorId}, '')`), /shop_notes_body_len/);
  });
  it('บทบาทนอกรายการ หรือไม่มีบทบาท ใส่ไม่ได้', async () => {
    await rejects(
      ops.execute(sql`insert into platform.operators (username, display_name, roles, password_hash) values (${`bad.${s}`}, 'x', array['root'], 'h')`),
      /operators_roles_check/,
    );
    await rejects(
      ops.execute(sql`insert into platform.operators (username, display_name, roles, password_hash) values (${`bad2.${s}`}, 'x', array[]::text[], 'h')`),
      /operators_roles_check/,
    );
  });
});
