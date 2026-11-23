// B1 · FIX-DAY-05a ตารางการต่อเวลา: เห็น/เพิ่มได้เฉพาะร้านตัวเอง · อ้างสัญญาร้านอื่นไม่ได้ · แก้/ลบไม่ได้ · รหัสคำขอซ้ำไม่ได้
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
  await withTenant(db, { userId: owner, orgId }, async (tx) => {
    const c = await tx.execute<{ id: string }>(sql`insert into customers (org_id, full_name) values (${orgId}, 'Emma') returning id`);
    await tx.execute(sql`insert into rentals (id, org_id, customer_id, start_at, due_at, created_by)
      values (${rentalId}, ${orgId}, ${c.rows[0]!.id}, now(), now() + interval '1 day', ${owner})`);
  });
  return { orgId, owner, rentalId };
}

const insertExt = (shop: Shop, rentalId: string, requestId = randomUUID()) =>
  as(shop, (tx) =>
    tx.execute(sql`insert into rental_extensions (org_id, rental_id, request_id, days, due_before, due_after, created_by)
      values (${shop.orgId}, ${rentalId}, ${requestId}, 1, now(), now() + interval '1 day', ${shop.owner})`),
  );

let a: Shop;
let b: Shop;

beforeAll(async () => {
  db = createDb(APP_URL, 2);
  a = await setupShop('xa');
  b = await setupShop('xb');
});
afterAll(async () => {
  await db.$client.end();
});

describe('rental_extensions', () => {
  it('ร้านเห็นเฉพาะของตัวเอง', async () => {
    await insertExt(a, a.rentalId);
    const mine = await as(a, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from rental_extensions where rental_id = ${a.rentalId}`));
    expect(mine.rows[0]!.n).toBe(1);
    const theirs = await as(b, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from rental_extensions where rental_id = ${a.rentalId}`));
    expect(theirs.rows[0]!.n).toBe(0);
  });

  it('อ้างสัญญาของร้านอื่นไม่ได้ · ใส่ org ของร้านอื่นไม่ได้', async () => {
    await rejects(insertExt(b, a.rentalId), /cross_org_reference/);
    await rejects(
      as(b, (tx) =>
        tx.execute(sql`insert into rental_extensions (org_id, rental_id, request_id, days, due_before, due_after, created_by)
          values (${a.orgId}, ${b.rentalId}, ${randomUUID()}, 1, now(), now() + interval '1 day', ${b.owner})`),
      ),
      /row-level security/,
    );
  });

  it('แก้/ลบไม่ได้ · รหัสคำขอซ้ำในร้านเดียวกันไม่ได้', async () => {
    const requestId = randomUUID();
    await insertExt(a, a.rentalId, requestId);
    await rejects(as(a, (tx) => tx.execute(sql`update rental_extensions set days = 9 where request_id = ${requestId}`)), /permission denied/);
    await rejects(as(a, (tx) => tx.execute(sql`delete from rental_extensions where request_id = ${requestId}`)), /permission denied/);
    await rejects(insertExt(a, a.rentalId, requestId), /rental_extensions_request_key/);
    // ร้านอื่นใช้รหัสเดียวกันได้ (รหัสผูกกับร้าน)
    await insertExt(b, b.rentalId, requestId);
  });
});
