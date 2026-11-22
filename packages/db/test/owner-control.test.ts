// ตาเจ้าของร้าน (ADR 0002): กฎที่ฐานข้อมูลบังคับเอง · กะเงินสด · นับรถ · ตัวนับค่าบริการ · ปล่อยรถ/มัดจำ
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
  staff: string;
  typeId: string;
  assetId: string;
  customerId: string;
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

const as = <T>(shop: Shop, who: 'owner' | 'staff', fn: Parameters<typeof withTenant<T>>[2]) =>
  withTenant(db, { userId: who === 'owner' ? shop.owner : shop.staff, orgId: shop.orgId }, fn);

async function one<T>(p: Promise<{ rows: T[] }>): Promise<T> {
  return (await p).rows[0]!;
}

async function setupShop(tag: string): Promise<Shop> {
  const { org_id: orgId, user_id: owner } = await one<{ org_id: string; user_id: string }>(
    db.execute(sql`select * from auth.create_org(${`${tag}-${s}`}, ${tag}, ${`${tag}.o.${s}`}, 'o', null, 'h')`),
  );
  const token = randomBytes(8).toString('hex');
  await withTenant(db, { userId: owner, orgId }, (tx) =>
    tx.execute(sql`insert into invitations (org_id, token_hash, username, display_name, role, invited_by, expires_at)
      values (${orgId}, ${token}, ${`${tag}.s.${s}`}, 's', 'staff', ${owner}, now() + interval '1 day')`),
  );
  const { user_id: staff } = await one<{ user_id: string }>(db.execute(sql`select * from auth.accept_invitation(${token}, 'h')`));
  const ids = await withTenant(db, { userId: owner, orgId }, async (tx) => {
    const t = await one<{ id: string }>(
      tx.execute(sql`insert into asset_types (org_id, name, tracking, code_prefix, price_per_day) values (${orgId}, 'Click', 'unit', 'C-', 25000) returning id`),
    );
    const a = await one<{ id: string }>(
      tx.execute(sql`insert into assets (org_id, asset_type_id, code) values (${orgId}, ${t.id}, 'C-01') returning id`),
    );
    const c = await one<{ id: string }>(
      tx.execute(sql`insert into customers (org_id, full_name, hotel_room) values (${orgId}, 'Emma Larsen', '204') returning id`),
    );
    return { typeId: t.id, assetId: a.id, customerId: c.id };
  });
  return { orgId, owner, staff, ...ids };
}

async function rent(shop: Shop, who: 'owner' | 'staff' = 'staff') {
  const id = randomUUID();
  await as(shop, who, async (tx) => {
    await tx.execute(sql`insert into rentals (id, org_id, customer_id, start_at, due_at, created_by)
      values (${id}, ${shop.orgId}, ${shop.customerId}, now(), now() + interval '3 days', ${who === 'owner' ? shop.owner : shop.staff})`);
    await tx.execute(sql`insert into rental_items (org_id, rental_id, asset_type_id, asset_id, price_per_day)
      values (${shop.orgId}, ${id}, ${shop.typeId}, ${shop.assetId}, 25000)`);
  });
  return id;
}

async function openBill(shop: Shop) {
  return as(shop, 'staff', async (tx) =>
    (await one<{ id: string }>(tx.execute(sql`insert into bills (org_id, customer_id) values (${shop.orgId}, ${shop.customerId}) returning id`))).id,
  );
}

let a: Shop;
let b: Shop;

beforeAll(async () => {
  db = createDb(APP_URL, 4);
  a = await setupShop('oa');
  b = await setupShop('ob');
});
afterAll(async () => {
  await db.$client.end();
});

async function release(shop: Shop, rentalId: string, minutesAgo = 0) {
  await as(shop, 'staff', async (tx) => {
    await tx.execute(sql`update rentals set released_at = now() - make_interval(mins => ${minutesAgo}), released_by = ${shop.staff} where id = ${rentalId}`);
    await tx.execute(sql`insert into usage_events (org_id, rental_id, asset_id, kind, amount, occurred_at, created_by)
      values (${shop.orgId}, ${rentalId}, ${shop.assetId}, 'release', 600, now(), ${shop.staff})`);
  });
}
async function closeRental(shop: Shop, id: string) {
  await as(shop, 'owner', (tx) => tx.execute(sql`update rentals set status = 'returned', returned_at = now(), returned_by = ${shop.owner} where id = ${id}`));
  await as(shop, 'owner', (tx) => tx.execute(sql`update rental_items set released_at = now() where rental_id = ${id}`));
}

describe('ตัวนับค่าบริการ', () => {
  it('ร้านอื่นมองไม่เห็น และอ้างสัญญาของร้านอื่นไม่ได้', async () => {
    const id = await rent(a);
    await release(a, id);
    const seen = await as(b, 'owner', (tx) => tx.execute(sql`select count(*)::int as n from usage_events where rental_id = ${id}`));
    expect(seen.rows[0]).toEqual({ n: 0 });
    await rejects(
      as(b, 'staff', (tx) =>
        tx.execute(sql`insert into usage_events (org_id, rental_id, asset_id, kind, amount, occurred_at, created_by)
          values (${b.orgId}, ${id}, ${a.assetId}, 'release', 600, now(), ${b.staff})`),
      ),
      /cross_org_reference/,
    );
    await closeRental(a, id);
  });

  it('พนักงานอ่านไม่ได้ (เจ้าของอ่านได้) · แก้และลบไม่ได้แม้เป็นเจ้าของ', async () => {
    const id = await rent(a);
    await release(a, id);
    const staffSees = await as(a, 'staff', (tx) => tx.execute(sql`select count(*)::int as n from usage_events where rental_id = ${id}`));
    expect(staffSees.rows[0]).toEqual({ n: 0 });
    const ownerSees = await as(a, 'owner', (tx) => tx.execute(sql`select count(*)::int as n from usage_events where rental_id = ${id}`));
    expect(ownerSees.rows[0]).toEqual({ n: 1 });
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update usage_events set amount = 1 where rental_id = ${id}`)), /permission denied/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`delete from usage_events where rental_id = ${id}`)), /permission denied/);
    await closeRental(a, id);
  });

  it('นับคันเดียวกันในสัญญาเดียวซ้ำไม่ได้', async () => {
    const id = await rent(a);
    await release(a, id);
    await rejects(
      as(a, 'staff', (tx) =>
        tx.execute(sql`insert into usage_events (org_id, rental_id, asset_id, kind, amount, occurred_at, created_by)
          values (${a.orgId}, ${id}, ${a.assetId}, 'release', 600, now(), ${a.staff})`),
      ),
      /usage_events_once/,
    );
    await closeRental(a, id);
  });

  it('ยกเลิกคืนได้ภายใน 15 นาทีเท่านั้น และต้องมีรายการปล่อยก่อน', async () => {
    const fresh = await rent(a);
    const reverse = (id: string) =>
      as(a, 'staff', (tx) =>
        tx.execute(sql`insert into usage_events (org_id, rental_id, asset_id, kind, amount, occurred_at, created_by)
          values (${a.orgId}, ${id}, ${a.assetId}, 'reversal', -600, now(), ${a.staff})`),
      );
    await rejects(reverse(fresh), /usage_reversal_invalid/);
    await release(a, fresh, 5);
    await expect(reverse(fresh)).resolves.toBeTruthy();
    await closeRental(a, fresh);

    const old = await rent(a);
    await release(a, old, 20);
    await rejects(reverse(old), /usage_reversal_too_late/);
    await closeRental(a, old);
  });
});

describe('ปล่อยรถและยกเลิก', () => {
  it('ปล่อยแล้วแก้เวลาปล่อยไม่ได้', async () => {
    const id = await rent(a);
    await release(a, id);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set released_at = now() - interval '1 day' where id = ${id}`)), /already_released/);
    await closeRental(a, id);
  });

  it('พนักงานยกเลิกได้ก่อนปล่อยและภายใน 15 นาที · เลยจากนั้นเจ้าของเท่านั้น', async () => {
    const before = await rent(a);
    await expect(as(a, 'staff', (tx) => tx.execute(sql`update rentals set status = 'cancelled' where id = ${before}`))).resolves.toBeTruthy();
    await as(a, 'staff', (tx) => tx.execute(sql`update rental_items set released_at = now() where rental_id = ${before}`));

    const late = await rent(a);
    await release(a, late, 30);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update rentals set status = 'cancelled' where id = ${late}`)), /owner_only/);
    await expect(as(a, 'owner', (tx) => tx.execute(sql`update rentals set status = 'cancelled' where id = ${late}`))).resolves.toBeTruthy();
    await as(a, 'owner', (tx) => tx.execute(sql`update rental_items set released_at = now() where rental_id = ${late}`));
  });

  it('ช่องลิ้นชัก 1 ช่องเก็บพาสปอร์ตที่ยังไม่คืนได้เล่มเดียว · คืนแล้วใช้ช่องซ้ำได้ · ย้อนการคืนไม่ได้', async () => {
    const hold = (id: string) =>
      as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_method = 'passport', passport_no = 'X1', passport_name = 'EMMA', drawer_slot = 'a-07' where id = ${id}`));
    const first = await rent(a);
    await hold(first);
    await closeRental(a, first);
    const otherType = await as(a, 'owner', async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`insert into assets (org_id, asset_type_id, code) values (${a.orgId}, ${a.typeId}, 'C-02') returning id`);
      return r.rows[0]!.id;
    });
    // สัญญาที่สองบนรถคันอื่น ช่องเดียวกัน
    const second = randomUUID();
    await as(a, 'staff', async (tx) => {
      await tx.execute(sql`insert into rentals (id, org_id, customer_id, start_at, due_at, created_by) values (${second}, ${a.orgId}, ${a.customerId}, now(), now() + interval '1 day', ${a.staff})`);
      await tx.execute(sql`insert into rental_items (org_id, rental_id, asset_type_id, asset_id, price_per_day) values (${a.orgId}, ${second}, ${a.typeId}, ${otherType}, 25000)`);
    });
    await rejects(
      as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_method = 'passport', passport_no = 'X2', passport_name = 'TOM', drawer_slot = 'A-07' where id = ${second}`)),
      /rentals_drawer_slot_held/,
    );
    await as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_returned_at = now(), deposit_returned_by = ${a.staff} where id = ${first}`));
    await expect(
      as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_method = 'passport', passport_no = 'X2', passport_name = 'TOM', drawer_slot = 'A-07' where id = ${second}`)),
    ).resolves.toBeTruthy();
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set deposit_returned_at = null, deposit_returned_by = null where id = ${first}`)), /deposit_already_returned/);
    await closeRental(a, second);
  });

  it('ยึดพาสปอร์ตต้องมีเลข ชื่อ และช่องลิ้นชัก · มัดจำเงินสดต้องมียอด', async () => {
    const id = await rent(a);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_method = 'passport', passport_no = 'X3' where id = ${id}`)), /rentals_deposit_detail_check/);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update rentals set deposit_method = 'cash', deposit = 0 where id = ${id}`)), /rentals_deposit_detail_check/);
    await closeRental(a, id);
  });
});

describe('กะเงินสด', () => {
  const open = (shop: Shop, who: 'owner' | 'staff', float = 100_000) =>
    as(shop, who, async (tx) =>
      (await tx.execute<{ id: string }>(sql`insert into cash_shifts (org_id, user_id, opening_float) values (${shop.orgId}, ${who === 'owner' ? shop.owner : shop.staff}, ${float}) returning id`)).rows[0]!.id,
    );

  it('เปิดกะแทนคนอื่นไม่ได้ · เปิดซ้อนไม่ได้', async () => {
    await rejects(
      as(a, 'staff', (tx) => tx.execute(sql`insert into cash_shifts (org_id, user_id, opening_float) values (${a.orgId}, ${a.owner}, 0)`)),
      /row-level security/,
    );
    const id = await open(a, 'staff');
    await rejects(open(a, 'staff'), /cash_shifts_one_open_per_user/);
    await as(a, 'staff', (tx) => tx.execute(sql`update cash_shifts set closed_at = now(), expected_cash = 100000, counted_cash = 100000, float_left = 100000 where id = ${id}`));
  });

  it('พนักงานเห็นแค่กะตัวเอง · เจ้าของเห็นทุกกะ · ร้านอื่นไม่เห็น', async () => {
    const id = await open(a, 'owner');
    const staffSees = await as(a, 'staff', (tx) => tx.execute(sql`select count(*)::int as n from cash_shifts where id = ${id}`));
    expect(staffSees.rows[0]).toEqual({ n: 0 });
    const otherShop = await as(b, 'owner', (tx) => tx.execute(sql`select count(*)::int as n from cash_shifts where org_id = ${a.orgId}`));
    expect(otherShop.rows[0]).toEqual({ n: 0 });
    await as(a, 'owner', (tx) => tx.execute(sql`update cash_shifts set closed_at = now(), expected_cash = 0, counted_cash = 0, float_left = 0, note = null where id = ${id}`));
  });

  it('ยอดไม่ตรงต้องมีเหตุผล · ปิดแล้วพนักงานแก้ไม่ได้ · เจ้าของเปิดใหม่ได้เมื่อใส่เหตุผล', async () => {
    const id = await open(a, 'staff');
    await rejects(
      as(a, 'staff', (tx) => tx.execute(sql`update cash_shifts set closed_at = now(), expected_cash = 435000, counted_cash = 425000, float_left = 100000 where id = ${id}`)),
      /cash_shifts_reason_check/,
    );
    await as(a, 'staff', (tx) =>
      tx.execute(sql`update cash_shifts set closed_at = now(), expected_cash = 435000, counted_cash = 425000, float_left = 100000, note = 'ทอนเกิน' where id = ${id}`),
    );
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update cash_shifts set note = 'แก้' where id = ${id}`)), /shift_closed/);
    await rejects(
      as(a, 'owner', (tx) => tx.execute(sql`update cash_shifts set closed_at = null, expected_cash = null, counted_cash = null where id = ${id}`)),
      /shift_closed/,
    );
    await expect(
      as(a, 'owner', (tx) =>
        tx.execute(sql`update cash_shifts set closed_at = null, expected_cash = null, counted_cash = null, reopened_at = now(), reopened_by = ${a.owner}, reopen_reason = 'นับใหม่' where id = ${id}`),
      ),
    ).resolves.toBeTruthy();
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update cash_shifts set opening_float = 0 where id = ${id}`)), /forbidden_field/);
    await as(a, 'staff', (tx) => tx.execute(sql`update cash_shifts set closed_at = now(), expected_cash = 1, counted_cash = 1, float_left = 0 where id = ${id}`));
  });
});

describe('นับรถ', () => {
  it('จบรอบแล้วสแกนเพิ่มไม่ได้ · ร้านอื่นมองไม่เห็นและอ้างรถข้ามร้านไม่ได้', async () => {
    const id = await as(a, 'staff', async (tx) =>
      (await tx.execute<{ id: string }>(sql`insert into fleet_counts (org_id, business_date, kind, started_by) values (${a.orgId}, current_date, 'morning', ${a.staff}) returning id`)).rows[0]!.id,
    );
    await rejects(
      as(a, 'staff', (tx) => tx.execute(sql`insert into fleet_count_scans (org_id, count_id, asset_id, scanned_by) values (${a.orgId}, ${id}, ${b.assetId}, ${a.staff})`)),
      /cross_org_reference/,
    );
    await as(a, 'staff', (tx) => tx.execute(sql`insert into fleet_count_scans (org_id, count_id, asset_id, scanned_by) values (${a.orgId}, ${id}, ${a.assetId}, ${a.staff})`));
    const seen = await as(b, 'owner', (tx) => tx.execute(sql`select count(*)::int as n from fleet_counts where id = ${id}`));
    expect(seen.rows[0]).toEqual({ n: 0 });
    await as(a, 'staff', (tx) => tx.execute(sql`update fleet_counts set completed_at = now(), completed_by = ${a.staff}, result = '{}'::jsonb, missing_count = 0 where id = ${id}`));
    const other = await as(a, 'owner', async (tx) =>
      (await tx.execute<{ id: string }>(sql`insert into assets (org_id, asset_type_id, code) values (${a.orgId}, ${a.typeId}, 'C-09') returning id`)).rows[0]!.id,
    );
    await rejects(
      as(a, 'staff', (tx) => tx.execute(sql`insert into fleet_count_scans (org_id, count_id, asset_id, scanned_by) values (${a.orgId}, ${id}, ${other}, ${a.staff})`)),
      /count_closed/,
    );
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update fleet_counts set missing_count = 5 where id = ${id}`)), /count_closed/);
  });
});
