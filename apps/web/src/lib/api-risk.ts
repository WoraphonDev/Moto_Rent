/** รายงานความเสี่ยง (ช่วง 2d · เจ้าของเท่านั้น) · GET /v1/risk/report */
export type RiskLevel = 'high' | 'medium' | 'normal';
export type RiskRefKind = 'rental' | 'bill' | 'shift' | 'asset' | 'customer' | 'count' | 'audit';

export interface RiskItem {
  at: string;
  key: string;
  actorId: string | null;
  ref: { kind: RiskRefKind; id: string } | null;
  text: string;
  tag?: string;
  amount?: number;
  hours?: number;
  days?: number;
  km?: number;
}

export interface RiskRuleReport {
  id: string;
  group: string;
  title: string;
  fixedHigh: boolean;
  needs: 'cashDrawerCap' | 'openHours' | null;
  enabled: boolean;
  mediumText: string;
  highText: string;
  unavailable: 'cashDrawerCap' | 'openHours' | null;
  level: RiskLevel;
  prevLevel: RiskLevel;
  count: number;
  total: number;
  prevCount: number;
  prevTotal: number;
  items: RiskItem[];
  review: { reviewedAt: string; reviewedBy: string; stale: boolean } | null;
}

export interface RiskReport {
  month: string;
  prevMonth: string;
  summary: { high: number; medium: number };
  groups: Array<{ id: string; title: string }>;
  rules: RiskRuleReport[];
  staff: Array<{ userId: string; name: string; role: string; shifts: number; counts: Record<string, number> }>;
}

/** ลิงก์ไปรายการต้นทางของแถว */
export function riskHref(ref: RiskItem['ref']): string | null {
  if (!ref) return null;
  switch (ref.kind) {
    case 'rental':
      return `/rentals/${ref.id}`;
    case 'bill':
      return `/bills/${ref.id}`;
    case 'customer':
      return `/customers/${ref.id}`;
    case 'asset':
      return `/fleet?asset=${encodeURIComponent(ref.id)}`;
    case 'shift':
      return '/shift';
    case 'count':
      return '/fleet-count';
    case 'audit':
      return '/audit';
  }
}

/** จำนวนรายการที่ส่ง "ที่เห็น" ได้ต่อครั้ง (ตรงกับ API) */
export const REVIEW_SHOWN_MAX = 1_500;
