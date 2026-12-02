import { HttpStatus } from '@nestjs/common';
import type { ReasonKind, Tx } from '@rental/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError } from './http.js';

/**
 * เหตุผลแบบรายการ (ADR 0004 ขั้น 4) · ทุกจุดที่ต้องใส่เหตุผลรับ 2 ช่อง:
 * - reasonId: เหตุผลที่เลือกจากรายการของร้าน (ชนิดตรงกัน · ไม่ถูกซ่อน)
 * - reason: รายละเอียดเพิ่ม (เลือกจากรายการ) หรือเหตุผลที่พิมพ์เอง ("อื่น ๆ" / เครื่องรุ่นเก่า)
 * ข้อความที่เก็บ = "ป้าย · รายละเอียด" (หน้าจอ/รายงานเดิมอ่านต่อได้) · reasonId ลงประวัติไว้นับ
 */
export const reasonFields = {
  reasonId: z.string().uuid().optional(),
  reason: z.string().trim().max(300).optional(),
};

/** ตัดตามตัวอักษรที่เห็น (ไม่ผ่าสระ/วรรณยุกต์ไทยกลางตัว) */
function clip(text: string, max: number): string {
  const chars = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(text)].map((x) => x.segment);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

export async function resolveReason(
  tx: Tx,
  kind: ReasonKind,
  input: { reasonId?: string | undefined; reason?: string | undefined },
  /** max = ความยาวที่คอลัมน์ปลายทางรับได้ (คืนเงิน/ยอดกะ 500 · อื่น ๆ 300) */
  opts: { required: boolean; min?: number; max?: number } = { required: true },
): Promise<{ text: string | null; reasonId: string | null }> {
  const detail = input.reason?.trim() || '';
  if (input.reasonId) {
    const row = (await tx.execute<{ label: string }>(sql`select label from reason_options where id = ${input.reasonId} and kind = ${kind} and not hidden`)).rows[0];
    if (!row) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_not_found', { fields: [{ path: 'reasonId', message: 'reason_not_found' }] });
    // ป้าย + รายละเอียดยาวเกินที่เก็บได้ = บอกผู้ใช้ (ไม่ตัดทิ้งเงียบ ๆ)
    const text = detail ? `${row.label} · ${detail}` : row.label;
    const max = opts.max ?? 300;
    if ([...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(text)].length > max) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_too_long', { max });
    return { text: clip(text, max), reasonId: input.reasonId };
  }
  if (detail.length >= (opts.min ?? 2)) return { text: detail, reasonId: null };
  if (detail || opts.required) throw new AppError(HttpStatus.BAD_REQUEST, 'reason_required');
  return { text: null, reasonId: null };
}
