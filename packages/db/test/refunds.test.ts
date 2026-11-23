// Q9 · คืนเงินลูกค้า (migration 0031/0032): RLS ข้ามร้าน · สิทธิ์ · ไม่เกินยอดที่ต้องคืน · แก้/ลบไม่ได้
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;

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
const one = async <T>(p: Promise<{ rows: T[] }>) => (await p).rows[0]!;

interface Shop {
  orgId: string;
  owner: string;
  staff: string;
}
async function shop(tag: string): Promise<Shop> {
  const o = await one<{ org_id: string; user_id: string }>(db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`));
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: o.user_id, orgId: o.org_id }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${o.org_id}, ${token}, ${`${tag}.s.${s}`}, 's', 'staff', ${o.user_id}, now() + interval '1 day')`),
  );
  const st = await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`));
  return { orgId: o.org_id, owner: o.user_id, staff: st.user_id };
}

/** บิลที่ลูกค้าจ่าย 1,000 แล้วมีส่วนลด/ยกเลิก −1,000 (ไม่ผูกสัญญา) → ต้องคืน 1,000 */
async function overpaidBill(sh: Shop): Promise<string> {
  return withTenant(db, { userId: sh.owner, orgId: sh.orgId }, async (tx) => {
    const c = await one<{ id: string }>(tx.execute(sql`insert into customers (org_id, full_name) values (${sh.orgId}, ${`C ${randomUUID()}`}) returning id`));
    const bill = await one<{ id: string }>(tx.execute(sql`insert into bills (org_id, customer_id) values (${sh.orgId}, ${c.id}) returning id`));
    await tx.execute(sql`insert into bill_lines (org_id, bill_id, kind, description, amount, created_by) values (${sh.orgId}, ${bill.id}, 'rental', 'x', 100000, ${sh.owner})`);
    await tx.execute(sql`insert into payments (org_id, bill_id, method, amount, received_by) values (${sh.orgId}, ${bill.id}, 'cash', 100000, ${sh.owner})`);
    await tx.execute(sql`insert into bill_lines (org_id, bill_id, kind, description, amount, reason, created_by) values (${sh.orgId}, ${bill.id}, 'discount', 'ส่วนลดหลังจ่าย', -100000, 'ทดสอบ', ${sh.owner})`);
    return bill.id;
  });
}
const refund = (sh: Shop, who: string, bill: string, amount: number) =>
  withTenant(db, { userId: who, orgId: sh.orgId }, (tx) =>
    tx.execute<{ id: string }>(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
      values (${sh.orgId}, ${bill}, 'cash', ${amount}, 'ลูกค้ายกเลิก', ${who}, ${randomUUID()}) returning id`),
  );

let a: Shop;
let b: Shop;
beforeAll(async () => {
  db = createDb(APP_URL, 4);
  a = await shop('ra');
  b = await shop('rb');
});
afterAll(async () => {
  await db.$client.end();
});

describe('refunds', () => {
  it('เจ้าของคืนได้ไม่เกินยอดที่ต้องคืน (รวมหลายครั้ง)', async () => {
    const bill = await overpaidBill(a);
    await refund(a, a.owner, bill, 60000);
    await rejects(refund(a, a.owner, bill, 50000), /refund_over_due/);
    await refund(a, a.owner, bill, 40000);
    await rejects(refund(a, a.owner, bill, 1), /refund_over_due/);
  });

  it('พนักงานคืนเงินบิลที่ไม่มีการยกเลิกแบบที่พนักงานทำได้ ไม่ได้', async () => {
    const bill = await overpaidBill(a);
    await rejects(refund(a, a.staff, bill, 1000), /refund_owner_or_manager/);
  });

  it('ร้านอื่นเห็น/คืนเงินบิลของร้านนี้ไม่ได้', async () => {
    const bill = await overpaidBill(a);
    await refund(a, a.owner, bill, 1000);
    const seen = await withTenant(db, { userId: b.owner, orgId: b.orgId }, (tx) => tx.execute(sql`select id from refunds where bill_id = ${bill}`));
    expect(seen.rows).toHaveLength(0);
    await rejects(
      withTenant(db, { userId: b.owner, orgId: b.orgId }, (tx) =>
        tx.execute(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
          values (${b.orgId}, ${bill}, 'cash', 1000, 'x', ${b.owner}, ${randomUUID()})`),
      ),
      /not_found|row-level|bills/,
    );
    await rejects(
      withTenant(db, { userId: b.owner, orgId: b.orgId }, (tx) =>
        tx.execute(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
          values (${a.orgId}, ${bill}, 'cash', 1000, 'x', ${b.owner}, ${randomUUID()})`),
      ),
      /row-level security|cross_org_reference/,
    );
  });

  it('บันทึกในชื่อคนอื่นไม่ได้ · แก้/ลบไม่ได้ · ไม่มีเหตุผลไม่ได้', async () => {
    const bill = await overpaidBill(a);
    await rejects(
      withTenant(db, { userId: a.staff, orgId: a.orgId }, (tx) =>
        tx.execute(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
          values (${a.orgId}, ${bill}, 'cash', 1000, 'x', ${a.owner}, ${randomUUID()})`),
      ),
      /row-level security|refund_owner_or_manager/,
    );
    const r = await one<{ id: string }>(refund(a, a.owner, bill, 1000));
    const upd = await withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) => tx.execute(sql`update refunds set amount = 1 where id = ${r.id}`)).catch((e: Error) => e);
    expect(upd instanceof Error ? (upd as { cause?: { message?: string } }).cause?.message ?? upd.message : 'no-error').toMatch(/permission denied|append-only/);
    await rejects(
      withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) =>
        tx.execute(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
          values (${a.orgId}, ${bill}, 'cash', 1000, '  ', ${a.owner}, ${randomUUID()})`),
      ),
      /refunds_reason_check/,
    );
  });

  it('clientId เดียวกันซ้ำไม่ได้ (ส่งซ้ำไม่คืนซ้ำ)', async () => {
    const bill = await overpaidBill(a);
    const cid = randomUUID();
    const ins = () =>
      withTenant(db, { userId: a.owner, orgId: a.orgId }, (tx) =>
        tx.execute(sql`insert into refunds (org_id, bill_id, method, amount, reason, refunded_by, client_id)
          values (${a.orgId}, ${bill}, 'cash', 1000, 'x', ${a.owner}, ${cid})`),
      );
    await ins();
    await rejects(ins(), /refunds_client_key/);
  });
});
