// ช่วง 2d: เกณฑ์ความเสี่ยง 19 เรื่อง (ค่าตั้งต้นตาม mock reports) · ระดับ สูง/กลาง/ปกติ
import { describe, expect, it } from 'vitest';
import { RISK_RULES, riskLevel, riskParams, riskRule, riskThresholdText, validateRiskParams, type RiskRuleId } from '../src/index.ts';

const P = (id: RiskRuleId, o: Record<string, number> = {}) => riskParams(riskRule(id)!, o);
const lv = (id: RiskRuleId, events: Parameters<typeof riskLevel>[1], o: Record<string, number> = {}) => riskLevel(id, events, P(id, o));

describe('รายการ 19 เรื่อง 5 กลุ่ม', () => {
  it('ครบ 19 · ไม่ซ้ำ · 2 เรื่องสูงเสมอ (พ.ร.บ. · ลูกค้าติดธง)', () => {
    expect(RISK_RULES).toHaveLength(19);
    expect(new Set(RISK_RULES.map((r) => r.id)).size).toBe(19);
    expect(RISK_RULES.filter((r) => r.fixedHigh).map((r) => r.id)).toEqual(['tax', 'flagged']);
    expect(new Set(RISK_RULES.map((r) => r.group))).toEqual(new Set(['cash', 'veh', 'debt', 'pp', 'sys']));
  });
  it('ค่าตั้งต้นทุกเรื่องผ่านการตรวจของตัวเอง', () => {
    for (const r of RISK_RULES) expect(validateRiskParams(r, riskParams(r, null))).toBeNull();
  });
  it('ข้อความเกณฑ์ใส่ค่าที่ตั้ง', () => {
    const r = riskRule('cash_short')!;
    expect(riskThresholdText(r, riskParams(r, {}), 'medium')).toBe('ขาด ≥ ฿100 ในกะเดียว');
    expect(riskThresholdText(r, riskParams(r, { hAmount: 50_000 }), 'high')).toBe('ขาด ≥ ฿500 ในกะเดียว หรือขาด ≥ ฿100 ≥ 3 ครั้ง/เดือน');
  });
});

describe('ตรวจค่าที่เจ้าของตั้ง', () => {
  const r = riskRule('late_cut')!;
  it('ค่าที่ไม่รู้จัก / ติดลบ / ทศนิยม / เกินเพดาน = ผิด', () => {
    expect(validateRiskParams(r, { foo: 1 })).toBe('unknown_param');
    expect(validateRiskParams(r, { mCount: -1 })).toBe('param_out_of_range');
    expect(validateRiskParams(r, { mCount: 1.5 })).toBe('param_out_of_range');
    expect(validateRiskParams(r, { mCount: 10_001 })).toBe('param_out_of_range');
  });
  it('ระดับกลางเกินระดับสูงไม่ได้', () => {
    expect(validateRiskParams(r, { mCount: 9 })).toBe('medium_above_high');
    expect(validateRiskParams(r, { mCount: 9, hCount: 9 })).toBeNull();
  });
  it('ค่าที่บันทึกเสียหายใช้ค่าตั้งต้นแทน', () => {
    expect(riskParams(r, { mCount: 'x', hSum: -5 })).toEqual({ mCount: 4, mSum: 100_000, hCount: 8, hSum: 300_000 });
  });
});

describe('ระดับตามเกณฑ์ตั้งต้น', () => {
  it('ไม่มีเหตุการณ์ = ปกติเสมอ', () => {
    for (const r of RISK_RULES) expect(riskLevel(r.id, [], riskParams(r, null))).toBe('normal');
  });
  it('ปิดกะยอดไม่ตรง: ขาด ฿100 กลาง · ฿200 สูง · ขาด ≥฿100 สามครั้ง สูง', () => {
    expect(lv('cash_short', [{ amount: 7_000 }])).toBe('normal');
    expect(lv('cash_short', [{ amount: 10_000 }])).toBe('medium');
    expect(lv('cash_short', [{ amount: 20_000 }])).toBe('high');
    expect(lv('cash_short', [{ amount: 10_000 }, { amount: 15_000 }, { amount: 12_000 }])).toBe('high');
  });
  it('แก้ค่าคืนช้า: ครั้งหรือยอดรวม', () => {
    expect(lv('late_cut', [{ amount: 50_000 }, { amount: 50_000 }])).toBe('medium');
    expect(lv('late_cut', Array.from({ length: 8 }, () => ({ amount: 100 })))).toBe('high');
    expect(lv('late_cut', [{ amount: 300_000 }])).toBe('high');
    expect(lv('late_cut', [{ amount: 100 }])).toBe('normal');
  });
  it('ส่วนลด: เกินเพดานไม่มีคนอนุมัติ = กลาง · รวม ฿5,000 = สูง', () => {
    expect(lv('disc', [{ amount: 10_000 }])).toBe('normal');
    expect(lv('disc', [{ amount: 10_000, tag: 'over_cap_unapproved' }])).toBe('medium');
    expect(lv('disc', [{ amount: 500_000 }])).toBe('high');
  });
  it('พ.ร.บ.: ใกล้หมด = กลาง · ปล่อยเช่ารถที่หมดแล้ว = สูงเสมอ', () => {
    expect(lv('tax', [{ tag: 'expiring' }])).toBe('medium');
    expect(lv('tax', [{ tag: 'expiring' }, { tag: 'rented_expired' }])).toBe('high');
  });
  it('ลูกค้าติดธง: พยายามเปิดสัญญา 2 ครั้ง = กลาง · ปล่อยรถให้ได้ = สูงเสมอ', () => {
    expect(lv('flagged', [{ tag: 'attempt' }])).toBe('normal');
    expect(lv('flagged', [{ tag: 'attempt' }, { tag: 'attempt' }])).toBe('medium');
    expect(lv('flagged', [{ tag: 'released' }])).toBe('high');
  });
  it('เลยกำหนดคืน: เกิน 24 ชม. 2 สัญญา = กลาง · เกิน 48 ชม. 1 สัญญา = สูง', () => {
    expect(lv('overdue', [{ hours: 30 }])).toBe('normal');
    expect(lv('overdue', [{ hours: 30 }, { hours: 25 }])).toBe('medium');
    expect(lv('overdue', [{ hours: 49 }])).toBe('high');
  });
  it('นับรถไม่เจอ / รถในลานสัญญาเปิด: ชั่วโมงสูงสุด', () => {
    expect(lv('count_miss', [{ hours: 1 }])).toBe('normal');
    expect(lv('count_miss', [{ hours: 3 }])).toBe('medium');
    expect(lv('count_miss', [{ hours: 30 }])).toBe('high');
    expect(lv('yard_open', [{ hours: 5 }])).toBe('normal');
    expect(lv('yard_open', [{ hours: 6 }])).toBe('medium');
  });
  it('บิลค้างหลังเช็คเอาท์: วันเช็คเอาท์ = กลาง · ค้างแล้ว 1 วัน = สูง', () => {
    expect(lv('unpaid_out', [{ days: 0 }])).toBe('medium');
    expect(lv('unpaid_out', [{ days: 1 }])).toBe('high');
  });
  it('พาสปอร์ต/มัดจำค้าง: วันหลังปิดสัญญา', () => {
    expect(lv('passport', [{ days: 0 }])).toBe('normal');
    expect(lv('passport', [{ days: 1 }])).toBe('medium');
    expect(lv('deposit', [{ days: 3, amount: 100_000 }])).toBe('high');
  });
  it('นับครั้ง: ยกเลิกหลังปล่อยรถ 1 = กลาง 2 = สูง · เอกสาร 10/30 · นอกเวลา 5/15 · คืนเงิน 3 / ฿3,000', () => {
    expect(lv('cancel_after', [{}])).toBe('medium');
    expect(lv('cancel_after', [{}, {}])).toBe('high');
    expect(lv('docs', Array.from({ length: 10 }, () => ({})))).toBe('medium');
    expect(lv('after_hours', Array.from({ length: 15 }, () => ({})))).toBe('high');
    expect(lv('refund', [{ amount: 1 }, { amount: 1 }, { amount: 1 }])).toBe('medium');
    expect(lv('refund', [{ amount: 300_000 }])).toBe('high');
    expect(lv('cash_high', [{}, {}, {}])).toBe('medium');
  });
  it('น้ำมันเครื่อง / ค่าเสียหาย / จ่ายภายหลัง', () => {
    expect(lv('oil', [{ km: 99 }])).toBe('normal');
    expect(lv('oil', [{ km: 100 }])).toBe('medium');
    expect(lv('oil', [{ km: 500 }])).toBe('high');
    expect(lv('damage', [{ amount: 90_000 }])).toBe('normal');
    expect(lv('damage', [{ amount: 100_000 }])).toBe('medium');
    expect(lv('paylater', [{ amount: 300_000 }])).toBe('medium');
    expect(lv('paylater', Array.from({ length: 10 }, () => ({ amount: 1 })))).toBe('high');
  });
  it('เกณฑ์ที่เจ้าของแก้มีผล', () => {
    expect(lv('cash_short', [{ amount: 10_000 }], { mAmount: 50_000, hAmount: 60_000 })).toBe('normal');
  });
});
