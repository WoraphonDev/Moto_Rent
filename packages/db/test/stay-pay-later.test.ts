// หน้าตาใหม่ ช่วง 2a/2b: ที่พักคู่ค้า · เหตุผลจ่ายภายหลัง · ที่พักติดสัญญา — กฎที่ฐานข้อมูลบังคับเอง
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

async function one<T>(p: Promise<{ rows: T[] }>): Promise<T> {
  return (await p).rows[0]!;
}

const as = <T>(shop: Shop, who: 'owner' | 'staff', fn: Parameters<typeof withTenant<T>>[2]) =>
  withTenant(db, { userId: who === 'owner' ? shop.owner : shop.staff, orgId: shop.orgId }, fn);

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
  const c = await withTenant(db, { userId: owner, orgId }, (tx) =>
    one<{ id: string }>(tx.execute(sql`insert into customers (org_id, full_name) values (${orgId}, 'Lukas Becker') returning id`)),
  );
  return { orgId, owner, staff, customerId: c.id };
}

async function addStay(shop: Shop, name: string, payLater: boolean, noDeposit: boolean) {
  return as(shop, 'owner', async (tx) =>
    (await one<{ id: string }>(tx.execute(sql`insert into accommodations (org_id, name, pay_later, no_deposit) values (${shop.orgId}, ${name}, ${payLater}, ${noDeposit}) returning id`))).id,
  );
}

async function rentWith(shop: Shop, v: { stayId?: string | null; payLater?: boolean | null; reasonId?: string | null; reasonText?: string | null; mode?: string; name?: string }) {
  const id = randomUUID();
  await as(shop, 'staff', (tx) =>
    tx.execute(sql`insert into rentals (id, org_id, customer_id, start_at, due_at, created_by, payment_mode, stay_accommodation_id, stay_name, stay_room, stay_pay_later, stay_no_deposit, pay_later_reason_id, pay_later_reason_text)
      values (${id}, ${shop.orgId}, ${shop.customerId}, now(), now() + interval '3 days', ${shop.staff}, ${v.mode ?? 'at_checkout'}, ${v.stayId ?? null}, ${v.name ?? null}, '112',
              ${v.payLater ?? null}, ${v.payLater ?? null}, ${v.reasonId ?? null}, ${v.reasonText ?? null})`),
  );
  return id;
}

const stayOf = (shop: Shop, id: string) =>
  as(shop, 'staff', (tx) =>
    one<{ stay_name: string | null; stay_pay_later: boolean | null; stay_no_deposit: boolean | null; stay_room: string | null }>(
      tx.execute(sql`select stay_name, stay_pay_later, stay_no_deposit, stay_room from rentals where id = ${id}`),
    ),
  );

let a: Shop;
let b: Shop;

beforeAll(async () => {
  db = createDb(APP_URL);
  a = await setupShop('stay-a');
  b = await setupShop('stay-b');
});
afterAll(async () => {
  await db.$client.end();
});

describe('ร้านใหม่ได้เหตุผลจ่ายภายหลังตั้งต้น', () => {
  it('4 เหตุผล · "แขกที่พักคู่ค้า" เป็นค่าตั้งต้นของคู่ค้า 1 ข้อ', async () => {
    const rows = await as(a, 'staff', (tx) => tx.execute<{ label: string; partner_default: boolean }>(sql`select label, partner_default from pay_later_reasons order by sort_order`));
    expect(rows.rows.map((r) => r.label)).toEqual(['แขกที่พักคู่ค้า · จ่ายตอนเช็คเอาท์', 'ลูกค้าประจำ', 'รอโอนจากต่างประเทศ', 'ลืมกระเป๋าเงิน']);
    expect(rows.rows.filter((r) => r.partner_default)).toHaveLength(1);
  });
});

describe('ที่พักคู่ค้า / เหตุผล: เจ้าของแก้ · ทุกคนอ่าน · ข้ามร้านไม่ได้', () => {
  it('พนักงานเพิ่ม/แก้ที่พักและเหตุผลไม่ได้ แต่อ่านได้', async () => {
    const id = await addStay(a, 'Sairee Cottage', true, true);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`insert into accommodations (org_id, name) values (${a.orgId}, 'Staff Inn')`)), /row-level security/);
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`insert into pay_later_reasons (org_id, label) values (${a.orgId}, 'พนักงานเพิ่มเอง')`)), /row-level security/);
    const upd = await as(a, 'staff', (tx) => tx.execute(sql`update accommodations set pay_later = false where id = ${id}`));
    expect(upd.rowCount).toBe(0);
    const seen = await as(a, 'staff', (tx) => tx.execute(sql`select id from accommodations where id = ${id}`));
    expect(seen.rows).toHaveLength(1);
  });

  it('ร้านอื่นไม่เห็น ไม่แก้ และเพิ่มในชื่อร้านอื่นไม่ได้', async () => {
    const id = await addStay(a, 'Koh Tao Resort', true, false);
    const seen = await as(b, 'owner', (tx) => tx.execute(sql`select id from accommodations where id = ${id}`));
    expect(seen.rows).toHaveLength(0);
    const upd = await as(b, 'owner', (tx) => tx.execute(sql`update accommodations set name = 'x' where id = ${id}`));
    expect(upd.rowCount).toBe(0);
    await rejects(as(b, 'owner', (tx) => tx.execute(sql`insert into accommodations (org_id, name) values (${a.orgId}, 'แทรก')`)), /row-level security/);
    await rejects(as(b, 'owner', (tx) => tx.execute(sql`insert into pay_later_reasons (org_id, label) values (${a.orgId}, 'แทรก')`)), /row-level security/);
    const rs = await as(b, 'owner', (tx) => tx.execute(sql`select count(*)::int as n from pay_later_reasons where org_id = ${a.orgId}`));
    expect(rs.rows[0]).toEqual({ n: 0 });
  });

  it('ชื่อซ้ำในร้านเดียวกันไม่ได้ (ไม่สนตัวเล็ก/ช่องว่าง) · คนละร้านชื่อเดียวกันได้', async () => {
    await addStay(a, 'Mango Bay', false, false);
    await rejects(addStay(a, ' mango bay ', false, false), /accommodations_org_name_key/);
    await expect(addStay(b, 'Mango Bay', false, false)).resolves.toBeTruthy();
  });
});

describe('ที่พักจากข้อมูลเดิม (is_legacy) · Codex 2a/2b รอบ 3', () => {
  it('แอปตั้ง/แก้ is_legacy เองไม่ได้ แม้เป็นเจ้าของ', async () => {
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`insert into accommodations (org_id, name, is_legacy) values (${a.orgId}, 'ปลอมเป็นข้อมูลเดิม', true)`)), /row-level security/);
    const id = await addStay(a, 'Owner Normal', false, false);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update accommodations set is_legacy = true where id = ${id}`)), /permission denied/);
  });
  it('ฟังก์ชันของระบบคืนที่พักเดิมเสมอ แม้เจ้าของเปลี่ยนชื่อ · ร้านอื่นได้ของตัวเอง', async () => {
    const first = await as(a, 'staff', (tx) => one<{ id: string }>(tx.execute(sql`select app.legacy_hotel_accommodation() as id`)));
    await as(a, 'owner', (tx) => tx.execute(sql`update accommodations set name = 'โรงแรมพันธมิตร', pay_later = false where id = ${first.id}`));
    const again = await as(a, 'staff', (tx) => one<{ id: string }>(tx.execute(sql`select app.legacy_hotel_accommodation() as id`)));
    expect(again.id).toBe(first.id);
    const theirs = await as(b, 'staff', (tx) => one<{ id: string }>(tx.execute(sql`select app.legacy_hotel_accommodation() as id`)));
    expect(theirs.id).not.toBe(first.id);
  });
});

describe('ที่พักติดสัญญา', () => {
  it('สิทธิ์คู่ค้าและชื่ออ่านจากรายการจริง · เครื่องส่งค่าปลอมมาไม่มีผล', async () => {
    const id = await addStay(a, 'Partner Both', true, true);
    const r = await rentWith(a, { stayId: id, payLater: false, name: 'ชื่อปลอม' });
    expect(await stayOf(a, r)).toEqual({ stay_name: 'Partner Both', stay_pay_later: true, stay_no_deposit: true, stay_room: '112' });
  });

  it('ไม่ได้เลือกจากรายการ = ไม่ใช่คู่ค้า แม้เครื่องส่งสิทธิ์มา', async () => {
    const r = await rentWith(a, { stayId: null, payLater: true, name: 'Hostel พิมพ์เอง' });
    expect(await stayOf(a, r)).toEqual({ stay_name: 'Hostel พิมพ์เอง', stay_pay_later: null, stay_no_deposit: null, stay_room: '112' });
  });

  it('อ้างที่พัก/เหตุผลของร้านอื่นไม่ได้', async () => {
    const other = await addStay(b, 'B Only Hotel', true, true);
    await rejects(rentWith(a, { stayId: other }), /cross_org_reference: accommodations/);
    const reason = await as(b, 'owner', (tx) => one<{ id: string }>(tx.execute(sql`select id from pay_later_reasons limit 1`)));
    await rejects(rentWith(a, { reasonId: reason.id }), /cross_org_reference: pay_later_reasons/);
  });

  it('หลังสร้าง: ที่พัก สิทธิ์ และเหตุผลแก้ไม่ได้ (เจ้าของก็ไม่ได้) · ห้องแก้ได้', async () => {
    const stay = await addStay(a, 'Frozen Inn', true, true);
    const reason = await as(a, 'staff', (tx) => one<{ id: string }>(tx.execute(sql`select id from pay_later_reasons where partner_default`)));
    const r = await rentWith(a, { stayId: stay, reasonId: reason.id });
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set stay_pay_later = false, stay_no_deposit = false where id = ${r}`)), /stay_frozen/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set stay_accommodation_id = null, stay_pay_later = null, stay_no_deposit = null where id = ${r}`)), /stay_frozen/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set pay_later_reason_id = null where id = ${r}`)), /stay_frozen/);
    await rejects(as(a, 'owner', (tx) => tx.execute(sql`update rentals set stay_recorded = true where id = ${r}`)), /stay_frozen/);
    await as(a, 'staff', (tx) => tx.execute(sql`update rentals set stay_room = '113' where id = ${r}`));
    expect((await stayOf(a, r)).stay_room).toBe('113');
  });

  it('เหตุผลจ่ายภายหลังมีได้เฉพาะสัญญาจ่ายภายหลัง · เลือกจากรายการหรือกรอกเอง อย่างใดอย่างหนึ่ง', async () => {
    const reason = await as(a, 'staff', (tx) => one<{ id: string }>(tx.execute(sql`select id from pay_later_reasons limit 1`)));
    await rejects(rentWith(a, { mode: 'pay_now', reasonText: 'อื่นๆ' }), /rentals_pay_later_reason_check/);
    await rejects(rentWith(a, { reasonId: reason.id, reasonText: 'ซ้อน' }), /rentals_pay_later_reason_check/);
    await expect(rentWith(a, { reasonText: 'ลูกค้าขอโอนพรุ่งนี้' })).resolves.toBeTruthy();
  });

  it('ร้านอื่นไม่เห็นที่พักบนสัญญาของร้านนี้', async () => {
    const r = await rentWith(a, { reasonText: 'x' });
    const seen = await as(b, 'owner', (tx) => tx.execute(sql`select stay_room from rentals where id = ${r}`));
    expect(seen.rows).toHaveLength(0);
  });
});

describe('ค่าเทียบหาลูกค้าซ้ำ คำนวณที่ฐานข้อมูลทุกช่องทาง (Codex 2a/2b รอบ 1)', () => {
  it('เพิ่มลูกค้าตรงๆ (เช่น จากหน้าจอง) ได้ phone_norm/doc_no_norm เท่ากับ core · แก้เบอร์แล้วคิดใหม่ · ส่งค่าเทียบเองไม่มีผล', async () => {
    const c = await as(a, 'staff', (tx) =>
      one<{ id: string; phone_norm: string; doc_no_norm: string }>(
        tx.execute(sql`insert into customers (org_id, full_name, phone, doc_no, phone_norm) values (${a.orgId}, 'จากหน้าจอง', '081-234-5678', ' c01-234 567 ', 'ปลอม') returning id, phone_norm, doc_no_norm`),
      ),
    );
    expect(c).toMatchObject({ phone_norm: '66812345678', doc_no_norm: 'C01234567' });
    const u = await as(a, 'staff', (tx) => one<{ phone_norm: string | null }>(tx.execute(sql`update customers set phone = '0049 151 2345678' where id = ${c.id} returning phone_norm`)));
    expect(u.phone_norm).toBe('491512345678');
    const short = await as(a, 'staff', (tx) => one<{ phone_norm: string | null }>(tx.execute(sql`update customers set phone = '1234' where id = ${c.id} returning phone_norm`)));
    expect(short.phone_norm).toBeNull();
  });
});

describe('ลูกค้าไทย/ต่างชาติ', () => {
  it('ลูกค้าใหม่ตั้งต้นเป็นต่างชาติ "ยังไม่ระบุ" · กลุ่มอื่นนอกจาก thai/foreign ไม่ได้', async () => {
    const c = await as(a, 'staff', (tx) => one<{ kind: string; kind_confirmed: boolean }>(tx.execute(sql`select kind, kind_confirmed from customers where id = ${a.customerId}`)));
    expect(c).toEqual({ kind: 'foreign', kind_confirmed: false });
    await rejects(as(a, 'staff', (tx) => tx.execute(sql`update customers set kind = 'local' where id = ${a.customerId}`)), /customers_kind_check/);
    await as(a, 'staff', (tx) => tx.execute(sql`update customers set kind = 'thai', kind_confirmed = true, doc_no = '1234567890123', province = 'สุราษฎร์ธานี' where id = ${a.customerId}`));
  });
});
