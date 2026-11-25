/** ภาพรวมร้าน (ADR 0002): กะเงินสด · นับรถ · หน้าจอเจ้าของ · ค่าบริการระบบ · เงินเป็นสตางค์ */

export interface LedgerLine {
  at: string;
  kind: 'float' | 'payment' | 'deposit_in' | 'deposit_out';
  label: string;
  amount: number;
  rentalId: string | null;
  billId: string | null;
}

export interface Shift {
  id: string;
  userId: string;
  userName: string;
  openedAt: string;
  openingFloat: number;
  closedAt: string | null;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  countedDetail: Record<string, number> | null;
  note: string | null;
  floatLeft: number | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  lines: LedgerLine[];
}

export interface CurrentShift {
  shift: Shift | null;
  suggestedFloat: number | null;
}

export type FleetResult = 'seen' | 'out' | 'maintenance' | 'missing' | 'seen_but_rented';

export interface FleetCount {
  id: string;
  kind: 'morning' | 'evening';
  date: string;
  startedAt: string;
  completedAt: string | null;
  missingCount: number | null;
  by: string;
  counts: Record<'total' | FleetResult, number>;
  assets: Array<{ id: string; code: string; status: string; scannedAt: string | null; rentalId: string | null; customer: string | null; result: FleetResult; typeName: string; model: string | null; color: string | null; plate: string | null }>;
  /** full = ผลรายคันที่บันทึกตอนจบรอบ · missing_only = รอบเก่ามีแค่รายการที่หาย · live = รอบที่ยังนับอยู่ */
  snapshot?: 'full' | 'missing_only' | 'live';
}

export interface FleetToday {
  date: string;
  morning: { id: string; completedAt: string | null; missingCount: number | null } | null;
  evening: { id: string; completedAt: string | null; missingCount: number | null } | null;
  morningOverdue: boolean;
}

export interface OwnerNow {
  date: string;
  out: Array<{ id: string; customer: string; codes: string; dueAt: string; releasedAt: string; overdue: boolean; depositMethod: string; drawerSlot: string | null }>;
  overdueCount: number;
  passports: Array<{ rentalId: string; drawerSlot: string; passportName: string; passportLast4: string; customer: string; codes: string | null; dueAt: string }>;
  cashDepositsHeld: { total: number; count: number; rows: Array<{ rentalId: string; amount: number; receivedAt: string; by: string; customer: string; codes: string | null }> };
  /** lines = รายการเงินของกะ ณ คำตอบเดียวกัน (drawer รวมได้เท่าการ์ดเสมอ) */
  openShifts: Array<{ id: string; userId: string; userName: string; openedAt: string; openingFloat: number; expectedCash: number; lineCount: number; lines: LedgerLine[] }>;
  expectedCashNow: number;
  mismatches: Array<{ id: string; userName: string; closedAt: string; expectedCash: number; countedCash: number; difference: number; note: string | null }>;
  cancellationsToday: Array<{ rentalId: string; at: string; reason: string | null; by: string | null; usage: string | null; customer: string | null; codes: string | null }>;
  unreleased: Array<{ rentalId: string; customer: string; createdAt: string; by: string }>;
  /** Q2 คนนอกโรงแรม ไม่มัดจำ จ่ายทีหลัง ที่บิลยังไม่จ่ายครบ */
  riskyTerms?: Array<{ rentalId: string; customer: string; codes: string | null; releasedAt: string | null; createdAt: string; by: string; reason: string | null; balance: number }>;
  fleet: { morning: { id: string; done: boolean; missing: string[] } | null; evening: { id: string; done: boolean; missing: string[] } | null; morningOverdue: boolean };
  releasedToday: number;
  /** เงินเข้าวันนี้แยกช่องทาง (สุทธิหลังคืนเงิน · ช่วง 2e) · rows รวมได้เท่า total ของช่องทาง */
  incomeToday?: {
    total: number;
    channels: Array<{ method: string; total: number; count: number }>;
    rows: Array<{ kind: 'payment' | 'refund'; id: string; at: string; method: string; amount: number; billId: string; customer: string | null; by: string | null }>;
  };
}

export interface Usage {
  month: string;
  feePerRelease: number;
  releases: number;
  freeCancellations: number;
  billableReleases: number;
  amount: number;
  extensions: number;
  perDay: Array<{ date: string; releases: number }>;
  events: Array<{ at: string; kind: 'release' | 'reversal'; amount: number; code: string; staff: string; rentalId: string }>;
  history: Array<{ month: string; releases: number; amount: number }>;
}

/** BIL-01/02 · บิลค่าระบบที่ทีมผู้ให้บริการออกให้ร้าน (อ่านอย่างเดียว) */
export type PlatformInvoiceStatus = 'issued' | 'paid' | 'zero';
export interface PlatformInvoiceRow {
  id: string;
  period: string;
  number: string;
  status: PlatformInvoiceStatus;
  total: number;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  releases: number;
}
export interface PlatformInvoice extends Omit<PlatformInvoiceRow, 'releases'> {
  provider: string | null;
  lines: Array<{ id: string; kind: string; description: string; quantity: number; amount: number; reason: string | null; reference: string | null }>;
  usageCount: number;
  /** B6 สถานะรับชำระ */
  payment: {
    confirmed: number;
    remaining: number;
    /** B10 · ยอดที่โต้แย้งและยังไม่ตัดสิน (ไม่นับว่าเลยกำหนด) */
    disputed: number;
    overdueDays: number;
    pendingReport: { id: string; amount: number; at: string } | null;
    lastRejected: { amount: number; at: string; reason: string | null } | null;
    confirmations: Array<{ amount: number; at: string; status: 'active' | 'reversed'; reason: string | null }>;
    promptPay: { payload: string; id: string; reference: string; amount: number } | null;
  };
}
