// B1 หลัง Codex review · ตารางปิดรหัสคำขอ (request_voids): เครื่องที่ไม่รู้ผลกด "ไม่รับรายการนี้แล้ว"/"ยกเลิกคำขอนี้"
// → ระบบจำรหัสไว้ถาวร คำขอเดิมไปถึงทีหลังก็ไม่บันทึก · เห็น/เพิ่มได้เฉพาะร้านตัวเอง · อ้างบิล/สัญญาร้านอื่นไม่ได้ · แก้/ลบไม่ได้
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/index.ts';

const APP_URL = process.env.DATABASE_APP_URL ?? 'postgres://rental_api:rental_api_dev@localhost:54330/rental';
const s = randomBytes(3).toString('hex');
let db: Db;

interface Shop {
  orgId: string;
  owner: string;
  rentalId: string;
  billId: string;
}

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

const as = <T>(shop: Shop, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, { userId: shop.owner, orgId: shop.orgId }, fn);

async function setupShop(tag: string): Promise<Shop> {
  const r = await db.execute<{ org_id: string; user_id: string }>(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`);
  const { org_id: orgId, user_id: owner } = r.rows[0]!;
  const rentalId = randomUUID();
  const billId = randomUUID();
  await withTenant(db, { userId: owner, orgId }, async (tx) => {
    const c = await tx.execute<{ id: string }>(sql`insert into customers (org_id, full_name) values (${orgId}, 'Lukas') returning id`);
    await tx.execute(sql`insert into rentals (id, org_id, customer_id, start_at, due_at, created_by)
      values (${rentalId}, ${orgId}, ${c.rows[0]!.id}, now(), now() + interval '1 day', ${owner})`);
    await tx.execute(sql`insert into bills (id, org_id, customer_id) values (${billId}, ${orgId}, ${c.rows[0]!.id})`);
  });
  return { orgId, owner, rentalId, billId };
}

const insertVoid = (shop: Shop, kind: 'payment' | 'extension', targetId: string, requestId = randomUUID(), orgId = shop.orgId, by = shop.owner) =>
  as(shop, (tx) =>
    tx.execute(sql`insert into request_voids (org_id, kind, request_id, target_id, created_by)
      values (${orgId}, ${kind}, ${requestId}, ${targetId}, ${by})`),
  );

let a: Shop;
let b: Shop;

beforeAll(async () => {
  db = createDb(APP_URL, 2);
  a = await setupShop('va');
  b = await setupShop('vb');
});
afterAll(async () => {
  await db.$client.end();
});

describe('request_voids', () => {
  it('ร้านเห็นเฉพาะของตัวเอง', async () => {
    const requestId = randomUUID();
    await insertVoid(a, 'payment', a.billId, requestId);
    const mine = await as(a, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from request_voids where request_id = ${requestId}`));
    expect(mine.rows[0]!.n).toBe(1);
    const theirs = await as(b, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from request_voids where request_id = ${requestId}`));
    expect(theirs.rows[0]!.n).toBe(0);
  });

  it('อ้างบิล/สัญญาของร้านอื่นไม่ได้ · ใส่ org ร้านอื่นไม่ได้ · ใส่ชื่อคนอื่นไม่ได้ · ชนิดอื่นไม่ได้', async () => {
    await rejects(insertVoid(b, 'payment', a.billId), /cross_org_reference/);
    await rejects(insertVoid(b, 'extension', a.rentalId), /cross_org_reference/);
    // ชนิด payment ต้องชี้บิล ไม่ใช่สัญญา (และกลับกัน)
    await rejects(insertVoid(a, 'payment', a.rentalId), /cross_org_reference/);
    await rejects(insertVoid(a, 'extension', a.billId), /cross_org_reference/);
    await rejects(insertVoid(b, 'payment', b.billId, randomUUID(), a.orgId), /row-level security/);
    await rejects(insertVoid(a, 'payment', a.billId, randomUUID(), a.orgId, b.owner), /row-level security/);
    await rejects(
      as(a, (tx) => tx.execute(sql`insert into request_voids (org_id, kind, request_id, target_id, created_by) values (${a.orgId}, 'refund', ${randomUUID()}, ${a.billId}, ${a.owner})`)),
      /request_voids_kind_check/,
    );
  });

  it('แก้/ลบไม่ได้ · รหัสเดียวกันชนิดเดียวกันในร้านเดียวกันซ้ำไม่ได้', async () => {
    const requestId = randomUUID();
    await insertVoid(a, 'extension', a.rentalId, requestId);
    await rejects(as(a, (tx) => tx.execute(sql`update request_voids set target_id = ${a.billId} where request_id = ${requestId}`)), /permission denied/);
    await rejects(as(a, (tx) => tx.execute(sql`delete from request_voids where request_id = ${requestId}`)), /permission denied/);
    await rejects(insertVoid(a, 'extension', a.rentalId, requestId), /request_voids_request_key/);
    // คนละร้านใช้รหัสเดียวกันได้
    await insertVoid(b, 'extension', b.rentalId, requestId);
  });
});
