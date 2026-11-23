import { HttpStatus } from '@nestjs/common';
import { type Tx } from '@rental/db';
import { sql } from 'drizzle-orm';
import { AppError } from '../common/http.js';

/**
 * ประเภทของที่เก็บเข้ากรุ ห้ามมีของใหม่หรือถูกปล่อยเช่า (Codex B2/B3 ข้อ 4)
 * advisory lock ต่อประเภท: เก็บเข้ากรุ = exclusive · เพิ่มรถ/เปิดรถกลับ/ปล่อยเช่า = shared
 * จึงไม่มีจังหวะที่ประเภทถูกเก็บแล้วยังมีของใช้งานโผล่มา · ล็อกตามลำดับ id กัน deadlock
 */
const key = (typeId: string) => sql`hashtextextended(${`asset_type:${typeId}`}, 0)`;

export async function lockTypeExclusive(tx: Tx, typeId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${key(typeId)})`);
}

/** ล็อกแบบ shared แล้วตรวจว่าทุกประเภทยังไม่ถูกเก็บเข้ากรุ · เก็บแล้ว = 409 type_archived */
export async function assertTypesActive(tx: Tx, typeIds: Array<string | null | undefined>): Promise<void> {
  const ids = [...new Set(typeIds.filter((x): x is string => !!x))].sort();
  for (const id of ids) await tx.execute(sql`select pg_advisory_xact_lock_shared(${key(id)})`);
  if (!ids.length) return;
  const rows = await tx.execute<{ name: string }>(sql`
    select name from asset_types where id = any(${sql.raw(`array[${ids.map((i) => `'${i}'::uuid`).join(',')}]`)}) and archived_at is not null limit 1`);
  if (rows.rows[0]) throw new AppError(HttpStatus.CONFLICT, 'type_archived', { type: rows.rows[0].name });
}

/** ประเภทของรายการในสัญญา (รถรายคัน → ประเภทของคัน · ไซส์ → ประเภทของไซส์) */
export async function typeIdsOfItems(tx: Tx, assetIds: string[], variantIds: string[]): Promise<string[]> {
  const out: string[] = [];
  if (assetIds.length) {
    const r = await tx.execute<{ t: string }>(sql`select asset_type_id as t from assets where id = any(${sql.raw(`array[${assetIds.map((i) => `'${i}'::uuid`).join(',')}]`)})`);
    out.push(...r.rows.map((x) => x.t));
  }
  if (variantIds.length) {
    const r = await tx.execute<{ t: string }>(sql`select asset_type_id as t from asset_variants where id = any(${sql.raw(`array[${variantIds.map((i) => `'${i}'::uuid`).join(',')}]`)})`);
    out.push(...r.rows.map((x) => x.t));
  }
  return out;
}
