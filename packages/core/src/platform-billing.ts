import type { Minor } from './money.ts';

/**
 * B5 · บิลค่าระบบ (Q6 อนุมัติ 2026-11-23) · ฟังก์ชันล้วน
 * - บิลเดือน M รวม usage ที่ยังไม่อยู่ในบิลใด และ "วันที่นับ" ก่อนสิ้นเดือน M (เขตเวลาร้าน)
 * - วันที่นับของ "คืนค่าบริการ" = วันที่ปล่อยคันนั้น (นับเข้าเดือนเดียวกับการปล่อยที่มันหักล้าง)
 * - วันที่นับก่อนต้นเดือน M (มาช้า/เดือนนั้นออกบิลไปแล้ว) = บรรทัด "รายการย้อนหลัง" · บิลที่ออกแล้วไม่ถูกแก้
 * - ปรับยอดที่รอลง = บรรทัดปรับยอดแยกพร้อมเหตุผล
 * - ยอดรวมติดลบ = ยกเครดิตไปบิลถัดไป (บิลนี้ 0)
 */
export interface UsageForBilling {
  eventId: string;
  kind: 'release' | 'reversal';
  amount: Minor;
  /** วันที่นับ (reversal = เวลาปล่อยคันนั้น) */
  effectiveAt: Date;
}

export interface PendingAdjustment {
  id: string;
  amount: Minor;
  reason: string;
  reference: string | null;
}

export interface InvoiceLineDraft {
  kind: 'release' | 'reversal' | 'late' | 'adjustment';
  description: string;
  quantity: number;
  amount: Minor;
  reason?: string;
  reference?: string | null;
  /** ปรับยอดที่ลงในบรรทัดนี้ */
  adjustmentId?: string;
}

export interface InvoiceDraft {
  lines: InvoiceLineDraft[];
  /** usage ที่ตรึงในบิลนี้ (late = ก่อนต้นเดือน) */
  usage: Array<{ eventId: string; late: boolean }>;
  total: Minor;
  /** เครดิตที่ยกไปบิลถัดไป (ติดลบ) · 0 = ไม่มี */
  carryForward: Minor;
  status: 'issued' | 'zero';
}

const baht = (m: Minor) => (m / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function draftInvoice(events: UsageForBilling[], periodStart: Date, periodEnd: Date, pending: PendingAdjustment[] = []): InvoiceDraft {
  const inPeriod = events.filter((e) => e.effectiveAt.getTime() < periodEnd.getTime());
  const late = inPeriod.filter((e) => e.effectiveAt.getTime() < periodStart.getTime());
  const current = inPeriod.filter((e) => e.effectiveAt.getTime() >= periodStart.getTime());
  const rel = current.filter((e) => e.kind === 'release');
  const rev = current.filter((e) => e.kind === 'reversal');
  const sum = (xs: UsageForBilling[]) => xs.reduce((s, e) => s + e.amount, 0);
  const lines: InvoiceLineDraft[] = [];
  if (rel.length) lines.push({ kind: 'release', description: `ปล่อยรถ ${rel.length} คัน × ${baht(rel[0]!.amount)}`, quantity: rel.length, amount: sum(rel) });
  if (rev.length) lines.push({ kind: 'reversal', description: `คืนค่าบริการ ยกเลิกภายใน 15 นาที ${rev.length} คัน`, quantity: rev.length, amount: sum(rev) });
  if (late.length) lines.push({ kind: 'late', description: `รายการย้อนหลัง (มาช้า/เดือนก่อน) ${late.length} รายการ`, quantity: late.length, amount: sum(late) });
  for (const p of pending) {
    lines.push({ kind: 'adjustment', description: 'ปรับยอด', quantity: 0, amount: p.amount, reason: p.reason, reference: p.reference, adjustmentId: p.id });
  }
  let total = lines.reduce((s, l) => s + l.amount, 0);
  let carryForward = 0;
  if (total < 0) {
    carryForward = total;
    lines.push({ kind: 'adjustment', description: 'ยกเครดิตไปบิลถัดไป', quantity: 0, amount: -total, reason: 'ยอดรวมติดลบ ยกไปหักบิลถัดไป' });
    total = 0;
  }
  return {
    lines,
    usage: inPeriod.map((e) => ({ eventId: e.eventId, late: e.effectiveAt.getTime() < periodStart.getTime() })),
    total,
    carryForward,
    status: total > 0 ? 'issued' : 'zero',
  };
}

/** เลขบิล SV-{ปี พ.ศ.}-{เดือน}-{ลำดับ 4 หลัก} */
export function invoiceNumber(period: string, seq: number): string {
  const [y, m] = period.split('-');
  return `SV-${Number(y) + 543}-${m}-${String(seq).padStart(4, '0')}`;
}

/** ครบกำหนดชำระ 15 วันหลังออกบิล (Q7) */
export const INVOICE_DUE_DAYS = 15;
/** ออกบิลได้หลังสิ้นเดือน + 48 ชม. (รอรายการออฟไลน์ · Q6) */
export const INVOICE_WAIT_HOURS = 48;

export function isPeriod(p: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
}
