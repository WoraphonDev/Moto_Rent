import type { RiskEvent, RiskRuleId } from '@rental/core';
import type { Tx } from '@rental/db';
import { sql } from 'drizzle-orm';

/**
 * เหตุการณ์ของแต่ละเรื่องความเสี่ยงจากข้อมูลจริงของร้าน (ช่วง 2d)
 * ทุกคำสั่งรันใต้ RLS ของเจ้าของ (withTenant) · ช่วงเวลา [start, end) เป็นเวลาจริง (timestamptz) ของเดือนตามเวลาร้าน
 * สูตรแต่ละเรื่องและสิ่งที่ประมาณไว้ บันทึกใน docs/ui-redesign/progress.md (ช่วง 2d)
 */
export interface RiskItem extends RiskEvent {
  at: string;
  /** เวลาที่รายการนี้เริ่มเข้าเกณฑ์ (ใช้เทียบกับเวลา "ตรวจแล้ว") · ไม่มี = at */
  seenAt?: string;
  /** ตัวตนของแถวต้นทางเมื่อ ref ไม่พอแยก (สัญญาหลายคัน · รายการส่วนลด · ประวัติ) · ใช้ทำคีย์ */
  keyId?: string;
  actorId: string | null;
  /** ไปที่รายการต้นทาง */
  ref: { kind: 'rental' | 'bill' | 'shift' | 'asset' | 'customer' | 'count' | 'audit'; id: string } | null;
  /** ข้อความสั้นของแถว (ภาษาไทย) */
  text: string;
}

export interface RiskRange {
  start: string;
  end: string;
  /** ช่วงนี้เป็นเดือนปัจจุบัน (เรื่องที่เป็น "สถานะตอนนี้" นับเฉพาะเดือนปัจจุบัน) */
  current: boolean;
  tz: string;
  today: string;
  /** ค่าร้านที่บางเรื่องใช้ */
  cashDrawerCap: number | null;
  openTime: string | null;
  closeTime: string | null;
  expiryWarnDays: number;
  staffDiscountCap: number;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
const iso = (v: unknown) => new Date(v as string | Date).toISOString();

/**
 * คีย์ของรายการ (ใช้เทียบกับชุดที่เห็นตอนกดตรวจ) · ต้นทาง + ชนิด + เวลา: เลื่อนวัน/ย้ายเกณฑ์ = คีย์ใหม่
 * มี keyId = ใช้ keyId แทน ref+ชนิด (เช่น ส่วนลด: ป้าย "เกินเพดาน" คิดจากเพดานตอนนี้ ไม่ควรทำให้รายการเดิมกลายเป็นรายการใหม่)
 */
export function riskItemKey(it: RiskItem): string {
  if (it.keyId) return `${it.keyId}:${it.at}`;
  return `${it.ref?.kind ?? '-'}:${it.ref?.id ?? '-'}:${it.tag ?? ''}:${it.at}`;
}

/** แปลงข้อความเป็น uuid แบบไม่ล้ม (ไม่ใช่ uuid = null) · ให้เทียบกับคีย์หลักแบบ uuid ได้ */
const asUuid = (col: ReturnType<typeof sql>) =>
  sql`(case when ${col} ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (${col})::uuid end)`;

async function rows(tx: Tx, q: ReturnType<typeof sql>): Promise<Row[]> {
  return (await tx.execute<Row>(q)).rows;
}

/** เหตุการณ์ของ 1 เรื่องในช่วงที่ให้ */
export async function riskItems(tx: Tx, id: RiskRuleId, r: RiskRange): Promise<RiskItem[]> {
  const S = sql`${r.start}::timestamptz`;
  const E = sql`${r.end}::timestamptz`;
  switch (id) {
    // ปิดกะแล้วนับได้น้อยกว่าที่ควรมี · ยอดขาดต่อกะ
    case 'cash_short': {
      const x = await rows(tx, sql`
        select s.id, s.user_id, s.closed_at, s.expected_cash - s.counted_cash as short, s.note
        from cash_shifts s where s.closed_at >= ${S} and s.closed_at < ${E} and s.counted_cash < s.expected_cash
        order by s.closed_at desc`);
      return x.map((v) => ({ at: iso(v.closed_at), actorId: v.user_id as string, ref: { kind: 'shift', id: v.id as string }, amount: num(v.short), text: `ขาด ฿${(Number(v.short) / 100).toLocaleString('en-US')}${v.note ? ` · "${v.note}"` : ''}` }));
    }
    // รับคืนแล้วแก้ค่าคืนช้าต่ำกว่าที่ระบบคิด (จากประวัติการรับคืน)
    case 'late_cut': {
      const x = await rows(tx, sql`
        select l.entity_id, l.actor_user_id, l.created_at, l.reason,
               (l.after->>'suggestedLateFee')::bigint as suggested, (l.after->>'lateFee')::bigint as charged
        from audit_log l
        where l.action = 'rental.returned' and l.created_at >= ${S} and l.created_at < ${E}
          and (l.after->>'lateFee')::bigint < (l.after->>'suggestedLateFee')::bigint
        order by l.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: (v.actor_user_id as string) ?? null, ref: { kind: 'rental', id: v.entity_id as string }, amount: Number(v.suggested) - Number(v.charged), text: `ระบบคิด ฿${Number(v.suggested) / 100} แก้เป็น ฿${Number(v.charged) / 100}${v.reason ? ` · "${v.reason}"` : ''}` }));
    }
    // ส่วนลดทุกรายการ · เกินเพดานของคนที่ให้ และคนให้ไม่ใช่เจ้าของ = เกินโดยไม่มีคนอนุมัติ
    case 'disc': {
      // ยอดลดสะสมในบิลของคนที่ไม่ใช่เจ้าของ (กติกาเดียวกับฐานข้อมูล) · ใช้เพดานปัจจุบันของคนให้ (ข้อจำกัด: ถ้าลดเพดานทีหลังอาจขึ้นย้อนหลัง)
      const x = await rows(tx, sql`
        select l.id, l.bill_id, l.created_by, l.created_at, -l.amount as amount, l.reason, m.role,
               coalesce(m.discount_limit, ${r.staffDiscountCap}) as cap,
               (select coalesce(-sum(p.amount), 0) from bill_lines p join memberships pm on pm.user_id = p.created_by and pm.org_id = p.org_id
                 where p.bill_id = l.bill_id and p.kind = 'discount' and pm.role <> 'owner' and (p.created_at, p.id) <= (l.created_at, l.id)) as given
        from bill_lines l left join memberships m on m.user_id = l.created_by and m.org_id = l.org_id
        where l.kind = 'discount' and l.created_at >= ${S} and l.created_at < ${E}
        order by l.created_at desc`);
      return x.map((v) => ({
        at: iso(v.created_at),
        actorId: v.created_by as string,
        ref: { kind: 'bill', id: v.bill_id as string },
        keyId: `line:${v.id as string}`,
        amount: Number(v.amount),
        ...(v.role !== 'owner' && Number(v.given) > Number(v.cap) ? { tag: 'over_cap_unapproved' } : {}),
        text: `ส่วนลด ฿${Number(v.amount) / 100}${v.reason ? ` · "${v.reason}"` : ''}`,
      }));
    }
    // คืนเงินลูกค้า
    case 'refund': {
      const x = await rows(tx, sql`
        select f.id, f.bill_id, f.refunded_by, f.created_at, f.amount, f.reason from refunds f
        where f.created_at >= ${S} and f.created_at < ${E} order by f.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: v.refunded_by as string, ref: { kind: 'bill', id: v.bill_id as string }, amount: Number(v.amount), text: `คืนเงิน ฿${Number(v.amount) / 100} · "${v.reason}"` }));
    }
    // ปิดกะแล้วเงินสดในลิ้นชักเกินเพดานที่ร้านตั้ง
    case 'cash_high': {
      if (r.cashDrawerCap === null) return [];
      const x = await rows(tx, sql`
        select s.id, s.user_id, s.closed_at, s.counted_cash from cash_shifts s
        where s.closed_at >= ${S} and s.closed_at < ${E} and s.counted_cash > ${r.cashDrawerCap}
        order by s.closed_at desc`);
      return x.map((v) => ({ at: iso(v.closed_at), actorId: v.user_id as string, ref: { kind: 'shift', id: v.id as string }, amount: Number(v.counted_cash), text: `เงินสดตอนปิดกะ ฿${(Number(v.counted_cash) / 100).toLocaleString('en-US')}` }));
    }
    // นับรถจบแล้วมีคันที่หาไม่เจอ · ชั่วโมงจนเจอ = ครั้งถัดไปที่เห็นคันนั้น (สแกนในรอบนับใหม่ หรือรับคืน) ไม่เจอเลย = จนถึงตอนนี้
    case 'count_miss': {
      const x = await rows(tx, sql`
        select c.id, c.completed_by, c.completed_at, m->>'assetId' as asset_id, m->>'code' as code,
               extract(epoch from (coalesce(
                 (select min(t) from (
                    select fs.scanned_at as t from fleet_count_scans fs where fs.asset_id = (m->>'assetId')::uuid and fs.scanned_at > c.completed_at
                    union all
                    select ri.released_at from rental_items ri where ri.asset_id = (m->>'assetId')::uuid and ri.released_at > c.completed_at
                  ) seen), now()) - c.completed_at)) / 3600 as hours
        from fleet_counts c cross join lateral jsonb_array_elements(coalesce(c.result->'missing', '[]'::jsonb)) m
        where c.completed_at >= ${S} and c.completed_at < ${E}
        order by c.completed_at desc`);
      return x.map((v) => ({ at: iso(v.completed_at), actorId: (v.completed_by as string) ?? null, ref: { kind: 'asset', id: v.asset_id as string }, hours: Math.floor(Number(v.hours)), text: `${v.code} หาไม่เจอ ${Math.floor(Number(v.hours))} ชม.` }));
    }
    // ยกเลิกสัญญาที่ปล่อยรถออกไปแล้ว (จากประวัติการยกเลิก)
    case 'cancel_after': {
      const x = await rows(tx, sql`
        select r.id, l.actor_user_id, l.created_at, l.reason, r.released_at from audit_log l join rentals r on r.id = ${asUuid(sql`l.entity_id`)}
        where l.action = 'rental.cancelled' and l.created_at >= ${S} and l.created_at < ${E} and r.released_at is not null
        order by l.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: (v.actor_user_id as string) ?? null, ref: { kind: 'rental', id: v.id as string }, text: `ยกเลิกหลังปล่อยรถ${v.reason ? ` · "${v.reason}"` : ''}` }));
    }
    // นับรถเจอในลาน แต่สัญญาของคันนั้นยังเปิด · ชั่วโมงจนปิดสัญญา (ยังเปิด = จนถึงตอนนี้)
    case 'yard_open': {
      const x = await rows(tx, sql`
        select c.id, c.completed_by, c.completed_at, s->>'code' as code, rt.id as rental_id,
               extract(epoch from (greatest(c.completed_at, coalesce(rt.returned_at,
                 (select max(l.created_at) from audit_log l where l.org_id = rt.org_id and l.entity_type = 'rental' and l.entity_id = rt.id::text and l.action = 'rental.cancelled'),
                 now())) - c.completed_at)) / 3600 as hours
        from fleet_counts c cross join lateral jsonb_array_elements(coalesce(c.result->'seenButRented', '[]'::jsonb)) s
        join rentals rt on rt.id = (s->>'rentalId')::uuid
        where c.completed_at >= ${S} and c.completed_at < ${E}
        order by c.completed_at desc`);
      return x.map((v) => ({ at: iso(v.completed_at), actorId: (v.completed_by as string) ?? null, ref: { kind: 'rental', id: v.rental_id as string }, hours: Math.floor(Number(v.hours)), text: `${v.code} อยู่ในลาน · สัญญาเปิดค้าง ${Math.floor(Number(v.hours))} ชม.` }));
    }
    // สัญญาที่ครบกำหนดในเดือนนี้และเลยกำหนดเกิน 24 ชม. (คืนแล้วหรือยังไม่คืน)
    case 'overdue': {
      const x = await rows(tx, sql`
        select r.id, r.created_by, r.due_at, r.returned_at,
               extract(epoch from (coalesce(r.returned_at, now()) - r.due_at)) / 3600 as hours
        from rentals r
        where r.status <> 'cancelled' and r.released_at is not null and r.due_at >= ${S} and r.due_at < ${E}
          and coalesce(r.returned_at, now()) - r.due_at > interval '24 hours'
        order by r.due_at desc`);
      return x.map((v) => ({ at: iso(v.due_at), seenAt: new Date(new Date(v.due_at as string).getTime() + 24 * 3_600_000).toISOString(), actorId: v.created_by as string, ref: { kind: 'rental', id: v.id as string }, hours: Math.floor(Number(v.hours)), text: `เลยกำหนด ${Math.floor(Number(v.hours))} ชม.${v.returned_at ? '' : ' · ยังไม่คืน'}` }));
    }
    // ปล่อยเช่ารถที่ พ.ร.บ./ภาษีหมดแล้ว (สูงเสมอ) · เดือนปัจจุบันรวมรถที่ใกล้หมดภายในเวลาที่ร้านตั้ง
    case 'tax': {
      const rented = await rows(tx, sql`
        select r.id, r.released_by, r.released_at, a.code, a.id as asset_id,
               case when a.insurance_expires_on < (r.released_at at time zone ${r.tz})::date then 'พ.ร.บ.' else 'ภาษี' end as what
        from rentals r join rental_items ri on ri.rental_id = r.id join assets a on a.id = ri.asset_id
        where r.released_at >= ${S} and r.released_at < ${E}
          and (a.insurance_expires_on < (r.released_at at time zone ${r.tz})::date or a.tax_expires_on < (r.released_at at time zone ${r.tz})::date)
        order by r.released_at desc`);
      const out: RiskItem[] = rented.map((v) => ({ at: iso(v.released_at), actorId: (v.released_by as string) ?? null, ref: { kind: 'rental', id: v.id as string }, keyId: `rented:${v.id as string}:${v.asset_id as string}`, tag: 'rented_expired', text: `ปล่อยเช่า ${v.code} ทั้งที่${v.what}หมดแล้ว` }));
      if (r.current) {
        const soon = await rows(tx, sql`
          select a.id, a.code, least(a.insurance_expires_on, a.tax_expires_on) as d,
                 case when a.insurance_expires_on is not null and (a.tax_expires_on is null or a.insurance_expires_on <= a.tax_expires_on) then 'พ.ร.บ.' else 'ภาษี' end as what
          from assets a
          where a.status <> 'retired' and least(a.insurance_expires_on, a.tax_expires_on) <= ${r.today}::date + ${r.expiryWarnDays}::int
          order by d`);
        for (const v of soon) out.push({ at: `${String(v.d)}T00:00:00.000Z`, seenAt: new Date(Date.parse(`${String(v.d)}T00:00:00.000Z`) - r.expiryWarnDays * 86_400_000).toISOString(), actorId: null, ref: { kind: 'asset', id: v.id as string }, tag: 'expiring', text: `${v.code} ${v.what}${String(v.d) < r.today ? 'หมดแล้ว' : 'ใกล้หมด'} ${String(v.d)}` });
      }
      return out;
    }
    // ปล่อยเช่ารถที่ไมล์ปัจจุบันเกินรอบน้ำมันเครื่อง (ไม่มีไมล์ตอนปล่อยแยก จึงใช้ไมล์ล่าสุดของคัน)
    case 'oil': {
      const x = await rows(tx, sql`
        select r.id, r.released_by, r.released_at, a.code, a.id as asset_id, a.odometer - a.next_service_odometer as over
        from rentals r join rental_items ri on ri.rental_id = r.id join assets a on a.id = ri.asset_id
        where r.released_at >= ${S} and r.released_at < ${E} and a.next_service_odometer is not null and a.odometer > a.next_service_odometer
        order by r.released_at desc`);
      return x.map((v) => ({ at: iso(v.released_at), actorId: (v.released_by as string) ?? null, ref: { kind: 'rental', id: v.id as string }, keyId: `oil:${v.id as string}:${v.asset_id as string}`, km: Number(v.over), text: `${v.code} เกินรอบ ${Number(v.over).toLocaleString('en-US')} กม.` }));
    }
    // บิลค้างที่ถึงวันเช็คเอาท์แล้ว (สถานะตอนนี้ · เดือนปัจจุบันเท่านั้น) · วันที่ค้างหลังเช็คเอาท์
    case 'unpaid_out': {
      if (!r.current) return [];
      const x = await rows(tx, sql`
        with b as (
          select bl.bill_id, min(coalesce(rt.stay_checkout_date, case when not rt.stay_recorded then c.checkout_date end)) as checkout
          from bill_lines bl join rentals rt on rt.id = bl.rental_id join customers c on c.id = rt.customer_id
          join bills bi on bi.id = bl.bill_id and bi.status = 'open'
          where rt.status <> 'cancelled' group by bl.bill_id)
        select b.bill_id, b.checkout, cu.full_name,
               greatest((b.checkout::timestamp at time zone ${r.tz}), (select max(l.created_at) from bill_lines l where l.bill_id = b.bill_id and l.amount > 0)) as seen_at,
               (select coalesce(sum(l.amount), 0) from bill_lines l where l.bill_id = b.bill_id)
                 - (select coalesce(sum(p.amount), 0) from payments p where p.bill_id = b.bill_id)
                 + (select coalesce(sum(f.amount), 0) from refunds f where f.bill_id = b.bill_id) as balance
        from b join bills bi on bi.id = b.bill_id join customers cu on cu.id = bi.customer_id
        where b.checkout is not null and b.checkout <= ${r.today}::date`);
      return x
        .filter((v) => Number(v.balance) > 0)
        .map((v) => {
          const daysAfter = Math.round((Date.parse(r.today) - Date.parse(String(v.checkout))) / 86_400_000);
          return { at: `${String(v.checkout)}T00:00:00.000Z`, seenAt: iso(v.seen_at), actorId: null, ref: { kind: 'bill', id: v.bill_id as string }, amount: Number(v.balance), days: daysAfter, text: `${v.full_name} · เช็คเอาท์ ${String(v.checkout)} · ค้าง ฿${(Number(v.balance) / 100).toLocaleString('en-US')}` };
        });
    }
    // จ่ายภายหลัง + ไม่มัดจำ โดยที่พักไม่ได้สิทธิ์คู่ค้าทั้งสองข้อ (กฎเดียวกับ core isRiskyTermsForStay)
    case 'paylater': {
      const x = await rows(tx, sql`
        select r.id, r.created_by, r.created_at, c.full_name,
               coalesce(pr.label, r.pay_later_reason_text) as reason,
               (select coalesce(sum(l.amount), 0) from bill_lines l where l.rental_id = r.id and l.kind in ('rental', 'gear', 'extension')) as amount
        from rentals r join customers c on c.id = r.customer_id left join pay_later_reasons pr on pr.id = r.pay_later_reason_id
        where r.created_at >= ${S} and r.created_at < ${E} and r.status <> 'cancelled'
          and r.payment_mode = 'at_checkout' and r.deposit_method = 'none'
          and not (coalesce(r.stay_pay_later, false) and coalesce(r.stay_no_deposit, false))
        order by r.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: v.created_by as string, ref: { kind: 'rental', id: v.id as string }, amount: Number(v.amount), text: `${v.full_name}${v.reason ? ` · ${v.reason}` : ''}` }));
    }
    // ค่าเสียหายในบิลที่ยังค้างจ่าย (ไม่มีข้อมูลค่าซ่อมจริงผูกกับลูกค้า จึงนับเฉพาะส่วนที่เรียกเก็บแล้วยังไม่ได้เงิน)
    case 'damage': {
      // ต่อบิล: ค่าเสียหายที่ยังไม่ได้เงิน = min(ค่าเสียหายรวมในบิล, ยอดค้างของบิล) · ไม่นับซ้ำเมื่อบิลมีหลายรายการ
      const x = await rows(tx, sql`
        select l.bill_id, max(l.created_at) as at, (array_agg(l.created_by order by l.created_at desc))[1] as created_by,
               sum(l.amount) as damage, string_agg(l.reason, ' · ' order by l.created_at) as reasons,
               (select coalesce(sum(x.amount), 0) from bill_lines x where x.bill_id = l.bill_id)
                 - (select coalesce(sum(p.amount), 0) from payments p where p.bill_id = l.bill_id)
                 + (select coalesce(sum(f.amount), 0) from refunds f where f.bill_id = l.bill_id) as balance
        from bill_lines l join bills b on b.id = l.bill_id and b.status = 'open'
        where l.kind = 'damage' and l.created_at >= ${S} and l.created_at < ${E}
        group by l.bill_id
        order by max(l.created_at) desc`);
      return x
        .filter((v) => Number(v.balance) > 0)
        .map((v) => {
          const owed = Math.min(Number(v.damage), Number(v.balance));
          return { at: iso(v.at), actorId: v.created_by as string, ref: { kind: 'bill', id: v.bill_id as string }, amount: owed, text: `ค่าเสียหายค้าง ฿${(owed / 100).toLocaleString('en-US')}${v.reasons ? ` · "${v.reasons}"` : ''}` };
        });
    }
    // พยายามปล่อยเช่าให้ลูกค้าติดธง (ระบบปฏิเสธ) · ปล่อยรถให้ลูกค้าที่ติดธงก่อนปล่อย = สูงเสมอ
    case 'flagged': {
      // คำขอเดิมที่ส่งซ้ำ (rentalId เดียวกัน) = การพยายามครั้งเดียว
      const attempts = await rows(tx, sql`
        select * from (
          select distinct on (coalesce(l.after->>'rentalId', l.id::text), l.entity_id) l.entity_id, l.actor_user_id, l.created_at, c.full_name
          from audit_log l left join customers c on c.id = ${asUuid(sql`l.entity_id`)}
          where l.action = 'rental.blocked_customer' and l.created_at >= ${S} and l.created_at < ${E}
          order by coalesce(l.after->>'rentalId', l.id::text), l.entity_id, l.created_at) a
        order by a.created_at desc`);
      const released = await rows(tx, sql`
        select r.id, r.released_by, r.released_at, c.full_name from rentals r join customers c on c.id = r.customer_id
        where r.released_at >= ${S} and r.released_at < ${E}
          -- สถานะธง "ตอนที่ปล่อยรถจริง" ตัดสินจากลำดับในบันทึกการใช้งาน (เลขรายการเรียงตามที่บันทึก · นาฬิกาเดียวกัน)
          -- เดิมเทียบ released_at (เวลาจากเครื่องพนักงาน/ส่งตอนออฟไลน์) กับเวลาฐานข้อมูล = นาฬิกาคนละเรือน ลำดับสลับได้
          -- ไม่มีบันทึกการปล่อย (ข้อมูลเก่า) = ใช้เวลาเหมือนเดิม
          and (select l.action from audit_log l
                where l.org_id = c.org_id and l.entity_type = 'customer' and l.entity_id = c.id::text
                  and l.action in ('customer.flagged_do_not_rent', 'customer.unflagged')
                  and coalesce(
                    l.id < (select min(rl.id) from audit_log rl where rl.org_id = r.org_id and rl.entity_type = 'rental' and rl.entity_id = r.id::text and rl.action = 'rental.released'),
                    l.created_at < r.released_at)
                order by l.id desc limit 1) = 'customer.flagged_do_not_rent'`);
      return [
        ...released.map((v): RiskItem => ({ at: iso(v.released_at), actorId: (v.released_by as string) ?? null, ref: { kind: 'rental', id: v.id as string }, tag: 'released', text: `ปล่อยรถให้ ${v.full_name} ที่ติดธงแล้ว` })),
        ...attempts.map((v): RiskItem => ({ at: iso(v.created_at), actorId: (v.actor_user_id as string) ?? null, ref: { kind: 'customer', id: v.entity_id as string }, tag: 'attempt', text: `พยายามเปิดสัญญาให้ ${v.full_name ?? 'ลูกค้าติดธง'} · ระบบปฏิเสธ` })),
      ];
    }
    // พาสปอร์ต / มัดจำเงินสด ที่ยังไม่คืนทั้งที่สัญญาปิดแล้ว (สถานะตอนนี้ · เดือนปัจจุบันเท่านั้น)
    case 'passport':
    case 'deposit': {
      if (!r.current) return [];
      const method = id === 'passport' ? 'passport' : 'cash';
      const x = await rows(tx, sql`
        select r.id, r.created_by, r.deposit, r.drawer_slot, c.full_name,
               coalesce(r.returned_at, (select max(l.created_at) from audit_log l where l.org_id = r.org_id and l.entity_type = 'rental' and l.entity_id = r.id::text and l.action = 'rental.cancelled')) as closed_at
        from rentals r join customers c on c.id = r.customer_id
        where r.deposit_method = ${method} and r.deposit_returned_at is null and r.status in ('returned', 'cancelled')`);
      return x
        .filter((v) => v.closed_at)
        .map((v) => {
          const closed = new Date(v.closed_at as string | Date);
          const d = Math.floor((Date.now() - closed.getTime()) / 86_400_000);
          return { at: closed.toISOString(), actorId: v.created_by as string, ref: { kind: 'rental', id: v.id as string }, days: d, ...(method === 'cash' ? { amount: Number(v.deposit ?? 0) } : {}), text: `${v.full_name} · ปิดสัญญาแล้ว ${d} วัน${method === 'passport' && v.drawer_slot ? ` · ช่อง ${v.drawer_slot}` : ''}` };
        });
    }
    // เปิดดูเอกสารลูกค้าที่ตอนนั้นไม่มีสัญญาค้าง
    case 'docs': {
      const x = await rows(tx, sql`
        select l.id, l.actor_user_id, l.created_at, l.after->>'customerId' as customer_id, l.after->>'slot' as slot, c.full_name
        from audit_log l left join customers c on c.id = ${asUuid(sql`l.after->>'customerId'`)}
        where l.action = 'document.viewed' and l.created_at >= ${S} and l.created_at < ${E}
          and not exists (select 1 from rentals r where r.customer_id = ${asUuid(sql`l.after->>'customerId'`)} and r.status <> 'cancelled'
                            and r.start_at - interval '1 day' <= l.created_at and coalesce(r.returned_at, now()) >= l.created_at)
        order by l.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: (v.actor_user_id as string) ?? null, ref: v.customer_id ? { kind: 'customer', id: v.customer_id as string } : null, keyId: `audit:${String(v.id)}`, text: `${v.full_name ?? 'ลูกค้า'} · ${v.slot ?? 'เอกสาร'}` }));
    }
    // ทำรายการ (บันทึก/แก้ ไม่นับการเปิดดู) นอกเวลาเปิดร้าน
    case 'after_hours': {
      if (!r.openTime || !r.closeTime || r.openTime === r.closeTime) return [];
      const x = await rows(tx, sql`
        select l.id, l.actor_user_id, l.created_at, l.action, l.entity_type, l.entity_id from audit_log l
        where l.created_at >= ${S} and l.created_at < ${E} and l.actor_user_id is not null
          and l.action not like '%view%' and l.action not like 'auth.%' and l.action not like 'risk.%'
          and l.action not in ('rental.customer_mode_started', 'rental.customer_mode_ended', 'rental.blocked_customer')
          and case when ${r.openTime}::time <= ${r.closeTime}::time
                   then not ((l.created_at at time zone ${r.tz})::time >= ${r.openTime}::time and (l.created_at at time zone ${r.tz})::time < ${r.closeTime}::time)
                   else not ((l.created_at at time zone ${r.tz})::time >= ${r.openTime}::time or (l.created_at at time zone ${r.tz})::time < ${r.closeTime}::time) end
        order by l.created_at desc`);
      return x.map((v) => ({ at: iso(v.created_at), actorId: v.actor_user_id as string, ref: { kind: 'audit', id: String(v.id) }, text: String(v.action) }));
    }
  }
}
