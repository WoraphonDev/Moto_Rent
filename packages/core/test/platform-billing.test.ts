import { describe, expect, it } from 'vitest';
import { draftInvoice, invoiceNumber, isPeriod, type UsageForBilling } from '../src/index.ts';

// พ.ย. 2569 ในเขตเวลา Asia/Bangkok = 2026-10-31T17:00Z .. 2026-11-30T17:00Z
const start = new Date('2026-10-31T17:00:00Z');
const end = new Date('2026-11-30T17:00:00Z');
const ev = (id: string, kind: 'release' | 'reversal', at: string): UsageForBilling => ({ eventId: id, kind, amount: kind === 'release' ? 600 : -600, effectiveAt: new Date(at) });

describe('draftInvoice', () => {
  it('ปล่อย/คืนในเดือน = บรรทัดแยก · ยอดรวม = ผลรวมบรรทัด = ผลรวม usage', () => {
    const d = draftInvoice([ev('a', 'release', '2026-11-02T03:00:00Z'), ev('b', 'release', '2026-11-03T03:00:00Z'), ev('c', 'reversal', '2026-11-03T03:00:00Z')], start, end);
    expect(d.lines.map((l) => [l.kind, l.quantity, l.amount])).toEqual([
      ['release', 2, 1200],
      ['reversal', 1, -600],
    ]);
    expect(d.total).toBe(600);
    expect(d.usage).toHaveLength(3);
    expect(d.status).toBe('issued');
  });

  it('รายการหลังสิ้นเดือนไม่รวม (ไปบิลเดือนหน้า)', () => {
    const d = draftInvoice([ev('a', 'release', '2026-11-30T16:59:59Z'), ev('b', 'release', '2026-11-30T17:00:00Z')], start, end);
    expect(d.usage.map((u) => u.eventId)).toEqual(['a']);
  });

  it('ยกเลิกข้ามเดือน: วันที่นับ = วันปล่อย → อยู่เดือนเดียวกับการปล่อย', () => {
    // ปล่อย 30 พ.ย. 23:55 (BKK) ยกเลิก 1 ธ.ค. 00:05 → reversal effectiveAt = เวลาปล่อย
    const d = draftInvoice([ev('a', 'release', '2026-11-30T16:55:00Z'), ev('b', 'reversal', '2026-11-30T16:55:00Z')], start, end);
    expect(d.total).toBe(0);
    expect(d.status).toBe('zero');
  });

  it('มาช้า (เดือนก่อน ยังไม่อยู่บิลใด) = บรรทัดรายการย้อนหลัง', () => {
    const d = draftInvoice([ev('old', 'release', '2026-10-29T03:00:00Z'), ev('a', 'release', '2026-11-02T03:00:00Z')], start, end);
    expect(d.lines.find((l) => l.kind === 'late')).toMatchObject({ quantity: 1, amount: 600 });
    expect(d.usage.find((u) => u.eventId === 'old')?.late).toBe(true);
  });

  it('ปรับยอดที่รอลง = บรรทัดแยกพร้อมเหตุผล', () => {
    const d = draftInvoice([ev('a', 'release', '2026-11-02T03:00:00Z')], start, end, [{ id: 'p1', amount: -600, reason: 'ปล่อยซ้ำ', reference: 'SR-1' }]);
    expect(d.lines.at(-1)).toMatchObject({ kind: 'adjustment', amount: -600, reason: 'ปล่อยซ้ำ', reference: 'SR-1', adjustmentId: 'p1' });
    expect(d.total).toBe(0);
  });

  it('ยอดติดลบ → บิลนี้ 0 · ยกเครดิตไปบิลถัดไป', () => {
    const d = draftInvoice([ev('a', 'reversal', '2026-10-29T03:00:00Z')], start, end);
    expect(d.total).toBe(0);
    expect(d.carryForward).toBe(-600);
    expect(d.lines.reduce((s, l) => s + l.amount, 0)).toBe(0);
  });

  it('ไม่มีรายการ → บิล 0', () => {
    expect(draftInvoice([], start, end)).toMatchObject({ lines: [], total: 0, status: 'zero', usage: [] });
  });
});

describe('invoiceNumber', () => {
  it('ปี พ.ศ. + เดือน + ลำดับ', () => {
    expect(invoiceNumber('2026-11', 3)).toBe('SV-2569-11-0003');
  });
  it('isPeriod', () => {
    expect(isPeriod('2026-11')).toBe(true);
    expect(isPeriod('2026-13')).toBe(false);
    expect(isPeriod('26-11')).toBe(false);
  });
});
