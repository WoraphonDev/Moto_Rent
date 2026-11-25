/**
 * รายงานความเสี่ยง "มีอะไรน่าห่วง?" (หน้าตาใหม่ ช่วง 2d · mock reports-mock.html การ์ดที่ 5)
 * 19 เรื่องใน 5 กลุ่ม · ระดับ สูง / กลาง / ปกติ ตามเกณฑ์ที่เจ้าของตั้งเองได้ (มีค่าตั้งต้นทุกเรื่อง)
 * ระบบแสดงข้อเท็จจริง ไม่ตัดสินว่าใครผิด · 2 เรื่องเป็น "สูง" เสมอเมื่อเกิด (ปรับไม่ได้ แต่ปิดเรื่องได้)
 * เงินเป็นสตางค์
 */
import type { Minor } from './money.ts';

export type RiskLevel = 'high' | 'medium' | 'normal';
export type RiskGroup = 'cash' | 'veh' | 'debt' | 'pp' | 'sys';
export type RiskUnit = 'baht' | 'count' | 'hours' | 'days' | 'km';

export const RISK_GROUPS: Array<{ id: RiskGroup; title: string }> = [
  { id: 'cash', title: 'เงินสด' },
  { id: 'veh', title: 'รถ' },
  { id: 'debt', title: 'ลูกค้าและหนี้' },
  { id: 'pp', title: 'พาสปอร์ตและมัดจำ' },
  { id: 'sys', title: 'การใช้ระบบ' },
];

export interface RiskParam {
  key: string;
  label: string;
  unit: RiskUnit;
  default: number;
  /** เพดานที่ตั้งได้ (กันพิมพ์ผิดจนเรื่องไม่เคยขึ้น) */
  max: number;
}

export interface RiskRule {
  id: RiskRuleId;
  group: RiskGroup;
  title: string;
  /** ข้อความเกณฑ์ระดับกลาง/สูง ({key} = ค่าที่ตั้ง) */
  medium: string;
  high: string;
  params: RiskParam[];
  /** คู่ค่าที่ระดับกลางต้องไม่เกินระดับสูง */
  ordered?: Array<[string, string]>;
  /** เหตุการณ์ที่เป็น "สูง" เสมอ (ปรับไม่ได้) */
  fixedHigh?: boolean;
  /** ต้องตั้งค่าร้านก่อน ไม่ตั้ง = เรื่องนี้ไม่คำนวณ */
  needs?: 'cashDrawerCap' | 'openHours';
}

export type RiskRuleId =
  | 'cash_short'
  | 'late_cut'
  | 'disc'
  | 'refund'
  | 'cash_high'
  | 'count_miss'
  | 'cancel_after'
  | 'yard_open'
  | 'overdue'
  | 'tax'
  | 'oil'
  | 'unpaid_out'
  | 'paylater'
  | 'damage'
  | 'flagged'
  | 'passport'
  | 'deposit'
  | 'docs'
  | 'after_hours';

const baht = (key: string, label: string, def: number): RiskParam => ({ key, label, unit: 'baht', default: def * 100, max: 100_000_000 });
const count = (key: string, label: string, def: number): RiskParam => ({ key, label, unit: 'count', default: def, max: 10_000 });
const hours = (key: string, label: string, def: number): RiskParam => ({ key, label, unit: 'hours', default: def, max: 24 * 365 });
const days = (key: string, label: string, def: number): RiskParam => ({ key, label, unit: 'days', default: def, max: 365 });
const km = (key: string, label: string, def: number): RiskParam => ({ key, label, unit: 'km', default: def, max: 100_000 });

/** 19 เรื่อง · ลำดับและเกณฑ์ตั้งต้นตาม mock */
export const RISK_RULES: RiskRule[] = [
  {
    id: 'cash_short', group: 'cash', title: 'ปิดกะยอดไม่ตรง',
    medium: 'ขาด ≥ {mAmount} ในกะเดียว', high: 'ขาด ≥ {hAmount} ในกะเดียว หรือขาด ≥ {mAmount} ≥ {hCount} ครั้ง/เดือน',
    params: [baht('mAmount', 'ขาดต่อกะ (กลาง)', 100), baht('hAmount', 'ขาดต่อกะ (สูง)', 200), count('hCount', 'จำนวนครั้งต่อเดือน (สูง)', 3)],
    ordered: [['mAmount', 'hAmount']],
  },
  {
    id: 'late_cut', group: 'cash', title: 'แก้ค่าคืนช้าลง',
    medium: '≥ {mCount} ครั้ง หรือรวม ≥ {mSum}', high: '≥ {hCount} ครั้ง หรือรวม ≥ {hSum}',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 4), baht('mSum', 'ยอดรวม (กลาง)', 1_000), count('hCount', 'จำนวนครั้ง (สูง)', 8), baht('hSum', 'ยอดรวม (สูง)', 3_000)],
    ordered: [['mCount', 'hCount'], ['mSum', 'hSum']],
  },
  {
    id: 'disc', group: 'cash', title: 'ส่วนลดที่ให้',
    medium: 'เกินเพดานโดยไม่มีคนอนุมัติ ≥ {mCount} ครั้ง', high: 'รวม ≥ {hSum}',
    params: [count('mCount', 'เกินเพดานไม่มีคนอนุมัติ (กลาง)', 1), baht('hSum', 'ยอดรวม (สูง)', 5_000)],
  },
  {
    id: 'refund', group: 'cash', title: 'คืนเงิน / ยกเลิกบิล',
    medium: '≥ {mCount} ครั้ง', high: 'รวม ≥ {hSum}',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 3), baht('hSum', 'ยอดรวม (สูง)', 3_000)],
  },
  {
    id: 'cash_high', group: 'cash', title: 'เงินสดค้างในลิ้นชักสูง', needs: 'cashDrawerCap',
    medium: 'เกินเพดานลิ้นชัก ≥ {mCount} กะ', high: '≥ {hCount} กะ',
    params: [count('mCount', 'จำนวนกะ (กลาง)', 3), count('hCount', 'จำนวนกะ (สูง)', 6)],
    ordered: [['mCount', 'hCount']],
  },
  {
    id: 'count_miss', group: 'veh', title: 'นับรถไม่เจอ',
    medium: 'หาไม่เจอเกิน {mHours}', high: 'หาไม่เจอเกิน {hHours}',
    params: [hours('mHours', 'ชั่วโมง (กลาง)', 2), hours('hHours', 'ชั่วโมง (สูง)', 24)],
    ordered: [['mHours', 'hHours']],
  },
  {
    id: 'cancel_after', group: 'veh', title: 'ยกเลิกสัญญาหลังปล่อยรถ',
    medium: '{mCount} ครั้ง', high: '≥ {hCount} ครั้ง',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 1), count('hCount', 'จำนวนครั้ง (สูง)', 2)],
    ordered: [['mCount', 'hCount']],
  },
  {
    id: 'yard_open', group: 'veh', title: 'รถอยู่ในลาน แต่สัญญายังเปิด',
    medium: 'ค้าง ≥ {mHours}', high: 'ค้าง ≥ {hHours}',
    params: [hours('mHours', 'ชั่วโมง (กลาง)', 6), hours('hHours', 'ชั่วโมง (สูง)', 24)],
    ordered: [['mHours', 'hHours']],
  },
  {
    id: 'overdue', group: 'veh', title: 'เลยกำหนดคืนนาน',
    medium: 'เกิน 24 ชม. ≥ {mCount} สัญญา', high: 'เกิน 48 ชม. ≥ {hCount} สัญญา',
    params: [count('mCount', 'สัญญาที่เกิน 24 ชม. (กลาง)', 2), count('hCount', 'สัญญาที่เกิน 48 ชม. (สูง)', 1)],
  },
  {
    id: 'tax', group: 'veh', title: 'พ.ร.บ. / ภาษี หมดหรือใกล้หมด', fixedHigh: true,
    medium: 'ใกล้หมดภายในเวลาที่ร้านตั้ง', high: 'หมดแล้วแต่ยังปล่อยเช่า (เสมอ)',
    params: [],
  },
  {
    id: 'oil', group: 'veh', title: 'น้ำมันเครื่องเกินรอบ แต่ยังปล่อยเช่า',
    medium: 'เกินรอบ ≥ {mKm} แล้วยังปล่อยเช่า', high: 'เกินรอบ ≥ {hKm}',
    params: [km('mKm', 'กม. (กลาง)', 100), km('hKm', 'กม. (สูง)', 500)],
    ordered: [['mKm', 'hKm']],
  },
  {
    id: 'unpaid_out', group: 'debt', title: 'บิลค้าง หลังลูกค้าเช็คเอาท์แล้ว',
    medium: 'มีบิลค้างในวันเช็คเอาท์', high: 'ค้างหลังเช็คเอาท์ ≥ {hDays}',
    params: [days('hDays', 'วัน (สูง)', 1)],
  },
  {
    id: 'paylater', group: 'debt', title: 'จ่ายภายหลัง ไม่มัดจำ (ไม่ใช่ที่พักคู่ค้า)',
    medium: '≥ {mCount} ราย หรือรวม ≥ {mSum}', high: '≥ {hCount} ราย หรือรวม ≥ {hSum}',
    params: [count('mCount', 'จำนวนราย (กลาง)', 4), baht('mSum', 'ยอดรวม (กลาง)', 3_000), count('hCount', 'จำนวนราย (สูง)', 10), baht('hSum', 'ยอดรวม (สูง)', 10_000)],
    ordered: [['mCount', 'hCount'], ['mSum', 'hSum']],
  },
  {
    id: 'damage', group: 'debt', title: 'ค่าเสียหายที่เก็บไม่ได้',
    medium: 'ขาด ≥ {mSum}', high: 'ขาด ≥ {hSum}',
    params: [baht('mSum', 'ยอดขาด (กลาง)', 1_000), baht('hSum', 'ยอดขาด (สูง)', 5_000)],
    ordered: [['mSum', 'hSum']],
  },
  {
    id: 'flagged', group: 'debt', title: 'ลูกค้าติดธง "ไม่ให้เช่า"', fixedHigh: true,
    medium: 'เปิดสัญญาให้ ≥ {mCount} ครั้ง', high: 'ปล่อยรถให้ได้ (เสมอ)',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 2)],
  },
  {
    id: 'passport', group: 'pp', title: 'พาสปอร์ตค้างนาน',
    medium: 'สัญญาปิดแล้วยังไม่คืน ≥ {mDays}', high: '≥ {hDays}',
    params: [days('mDays', 'วัน (กลาง)', 1), days('hDays', 'วัน (สูง)', 3)],
    ordered: [['mDays', 'hDays']],
  },
  {
    id: 'deposit', group: 'pp', title: 'มัดจำเงินสดยังไม่คืน',
    medium: 'สัญญาปิดแล้วยังไม่คืน ≥ {mDays}', high: '≥ {hDays}',
    params: [days('mDays', 'วัน (กลาง)', 1), days('hDays', 'วัน (สูง)', 3)],
    ordered: [['mDays', 'hDays']],
  },
  {
    id: 'docs', group: 'sys', title: 'เปิดดูเอกสารลูกค้า',
    medium: 'เปิดเอกสารที่ไม่มีสัญญาค้าง ≥ {mCount} ครั้ง', high: '≥ {hCount} ครั้ง',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 10), count('hCount', 'จำนวนครั้ง (สูง)', 30)],
    ordered: [['mCount', 'hCount']],
  },
  {
    id: 'after_hours', group: 'sys', title: 'ทำรายการนอกเวลาเปิดร้าน', needs: 'openHours',
    medium: '≥ {mCount} ครั้ง', high: '≥ {hCount} ครั้ง',
    params: [count('mCount', 'จำนวนครั้ง (กลาง)', 5), count('hCount', 'จำนวนครั้ง (สูง)', 15)],
    ordered: [['mCount', 'hCount']],
  },
];

export const RISK_RULE_IDS = RISK_RULES.map((r) => r.id);

export function riskRule(id: string): RiskRule | undefined {
  return RISK_RULES.find((r) => r.id === id);
}

export type RiskParams = Record<string, number>;

/** ค่าตั้งต้น + ที่เจ้าของแก้ (ค่าที่ไม่รู้จักหรือไม่ใช่ตัวเลขทิ้งไป) */
export function riskParams(rule: RiskRule, saved: Record<string, unknown> | null | undefined): RiskParams {
  const out: RiskParams = {};
  for (const p of rule.params) {
    const v = saved?.[p.key];
    out[p.key] = typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= p.max ? v : p.default;
  }
  return out;
}

/** ตรวจค่าที่เจ้าของตั้ง · คืนรหัสปัญหาแรก (ภาษาอังกฤษ) หรือ null */
export function validateRiskParams(rule: RiskRule, values: Record<string, unknown>): string | null {
  for (const k of Object.keys(values)) if (!rule.params.some((p) => p.key === k)) return 'unknown_param';
  for (const p of rule.params) {
    const v = values[p.key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > p.max) return 'param_out_of_range';
  }
  const merged = riskParams(rule, values);
  for (const [m, h] of rule.ordered ?? []) if (merged[m]! > merged[h]!) return 'medium_above_high';
  return null;
}

/**
 * เหตุการณ์ 1 ครั้งที่ใช้ตัดสินระดับ
 * amount = เงิน (สตางค์) · hours/days/km = ขนาดของเหตุการณ์ · tag = ชนิดพิเศษของบางเรื่อง
 * - disc: tag 'over_cap_unapproved' · tax: tag 'rented_expired' (สูงเสมอ) | 'expiring' · flagged: tag 'released' (สูงเสมอ) | 'attempt'
 * - overdue: hours = ชั่วโมงที่เลย
 */
export interface RiskEvent {
  amount?: Minor;
  hours?: number;
  days?: number;
  km?: number;
  tag?: string;
}

const sum = (es: RiskEvent[]) => es.reduce((s, e) => s + (e.amount ?? 0), 0);
const any = (es: RiskEvent[], f: (e: RiskEvent) => boolean) => es.some(f);
const n = (es: RiskEvent[], f: (e: RiskEvent) => boolean) => es.filter(f).length;

/** ระดับของเรื่องจากเหตุการณ์ในช่วงที่ดู + เกณฑ์ที่ใช้ (สูงก่อน แล้วกลาง) */
export function riskLevel(id: RiskRuleId, events: RiskEvent[], p: RiskParams): RiskLevel {
  const high = (): boolean => {
    switch (id) {
      case 'cash_short':
        return any(events, (e) => (e.amount ?? 0) >= p.hAmount!) || n(events, (e) => (e.amount ?? 0) >= p.mAmount!) >= p.hCount!;
      case 'late_cut':
      case 'paylater':
        return events.length >= p.hCount! || sum(events) >= p.hSum!;
      case 'disc':
      case 'refund':
        return sum(events) >= p.hSum!;
      case 'cash_high':
      case 'cancel_after':
      case 'docs':
      case 'after_hours':
        return events.length >= p.hCount!;
      case 'count_miss':
      case 'yard_open':
        return any(events, (e) => (e.hours ?? 0) >= p.hHours!);
      case 'overdue':
        return n(events, (e) => (e.hours ?? 0) > 48) >= p.hCount!;
      case 'tax':
        return any(events, (e) => e.tag === 'rented_expired');
      case 'oil':
        return any(events, (e) => (e.km ?? 0) >= p.hKm!);
      case 'unpaid_out':
        return any(events, (e) => (e.days ?? 0) >= p.hDays!);
      case 'damage':
        return sum(events) >= p.hSum!;
      case 'flagged':
        return any(events, (e) => e.tag === 'released');
      case 'passport':
      case 'deposit':
        return any(events, (e) => (e.days ?? 0) >= p.hDays!);
    }
  };
  const medium = (): boolean => {
    switch (id) {
      case 'cash_short':
        return any(events, (e) => (e.amount ?? 0) >= p.mAmount!);
      case 'late_cut':
      case 'paylater':
        return events.length >= p.mCount! || sum(events) >= p.mSum!;
      case 'disc':
        return n(events, (e) => e.tag === 'over_cap_unapproved') >= p.mCount!;
      case 'refund':
      case 'cash_high':
      case 'cancel_after':
      case 'docs':
      case 'after_hours':
        return events.length >= p.mCount!;
      case 'count_miss':
      case 'yard_open':
        return any(events, (e) => (e.hours ?? 0) >= p.mHours!);
      case 'overdue':
        return n(events, (e) => (e.hours ?? 0) > 24) >= p.mCount!;
      case 'tax':
        return events.length > 0;
      case 'oil':
        return any(events, (e) => (e.km ?? 0) >= p.mKm!);
      case 'unpaid_out':
        return events.length > 0;
      case 'damage':
        return sum(events) >= p.mSum!;
      case 'flagged':
        return n(events, (e) => e.tag === 'attempt') >= p.mCount!;
      case 'passport':
      case 'deposit':
        return any(events, (e) => (e.days ?? 0) >= p.mDays!);
    }
  };
  // ค่าที่เกณฑ์เป็น 0 ครั้ง = ทุกเดือนขึ้นระดับนั้น · ไม่มีเหตุการณ์เลยถือว่าปกติเสมอ
  if (!events.length) return 'normal';
  if (high()) return 'high';
  if (medium()) return 'medium';
  return 'normal';
}

/** ข้อความเกณฑ์ที่แสดง เช่น "ขาด ≥ ฿100 ในกะเดียว" */
export function riskThresholdText(rule: RiskRule, p: RiskParams, which: 'medium' | 'high'): string {
  const unitText = (param: RiskParam, v: number) =>
    param.unit === 'baht' ? `฿${(v / 100).toLocaleString('en-US')}` : param.unit === 'hours' ? `${v} ชม.` : param.unit === 'days' ? `${v} วัน` : param.unit === 'km' ? `${v} กม.` : String(v);
  return rule[which].replace(/\{(\w+)\}/g, (_, k: string) => {
    const param = rule.params.find((x) => x.key === k);
    return param ? unitText(param, p[k] ?? param.default) : k;
  });
}
