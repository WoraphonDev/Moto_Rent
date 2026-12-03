import { enqueue, queueLabel, withPaymentClientIds } from './offline';

/** error จาก API อยู่ในรูป { error: 'code', ...ข้อมูลเพิ่ม } · หน้าเว็บแปลง code เป็นข้อความเอง (lib/messages) */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

type Json = Record<string, unknown> | unknown[];

function send(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      // API ยอมรับคำขอที่เปลี่ยนข้อมูลเฉพาะ JSON หรือที่มี header นี้ (กัน CSRF)
      'x-requested-with': 'fetch',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    // อ่านข้อมูลค้างนานเกิน 20 วินาที (เน็ตเกาะ) = ล้มให้หน้าบอก + ลองใหม่ได้ แทนค้างไม่จบ · คำขอเขียนไม่ตัด (มีคิวออฟไลน์ของตัวเอง)
    signal: method === 'GET' && typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(20_000) : undefined,
  });
}

/** ใช้ส่งรายการที่ค้างในโหมดออฟไลน์ (lib/offline) · คืนสถานะ + code โดยไม่โยน error */
export async function sendQueued(path: string, body: unknown, upload?: { fields: Record<string, string>; blob: Blob; filename: string }): Promise<{ status: number; code: string | null }> {
  let res: Response;
  if (upload) {
    const form = new FormData();
    for (const [k, v] of Object.entries(upload.fields)) form.append(k, v);
    form.append('file', upload.blob, upload.filename);
    res = await fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'fetch' }, body: form });
  } else {
    res = await send('POST', path, body);
  }
  if (res.ok) return { status: res.status, code: null };
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return { status: res.status, code: data.error ?? null };
}

/** ใครรับคืนสัญญานี้ (ใช้ตอนส่งรับคืนที่ค้างในเครื่องซ้ำ) · เน็ตหลุด = โยน error ให้ลองรอบหน้า */
export async function rentalReturnedBy(rentalId: string): Promise<string | null> {
  const res = await send('GET', `/v1/rentals/${rentalId}`);
  if (res.status >= 500) throw new Error('server_error');
  if (!res.ok) return null;
  const data = (await res.json()) as { returnedBy?: string | null };
  return data.returnedBy ?? null;
}

async function call<T>(method: string, path: string, body?: Json): Promise<{ status: number; data: T }> {
  const label = queueLabel(method, path);
  const payload = label ? (withPaymentClientIds(path, body) as Json | undefined) : body;
  let res: Response;
  try {
    res = await send(method, path, payload);
  } catch {
    // เน็ตหลุด: งานหลักหน้าร้าน (ปล่อยเช่า รับคืน รับเงิน) เก็บไว้ส่งทีหลัง
    if (label && typeof indexedDB !== 'undefined') {
      try {
        await enqueue(path, payload, label);
        throw new ApiError(0, 'queued_offline');
      } catch (e) {
        if (e instanceof ApiError) throw e;
      }
    }
    throw new ApiError(0, 'network_error');
  }
  // คำขอถึง server แล้ว (ได้ headers) แต่ body ขาดกลางทาง/อ่านไม่ออก: ไม่เก็บเข้าคิวออฟไลน์ และไม่ส่งซ้ำเอง
  // คำตอบสำเร็จที่อ่านไม่ได้ = ไม่รู้ผลจริง → response_incomplete (ผู้เรียกที่ส่งซ้ำได้อย่างปลอดภัยค่อยตัดสินใจเอง)
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new ApiError(res.status, 'response_incomplete');
  }
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.ok) throw new ApiError(res.status, 'response_incomplete');
      // คำตอบ error ที่ไม่ใช่ JSON (เช่น หน้า 502 จาก proxy) · ใช้รหัส HTTP แทน
    }
  }
  if (!res.ok) {
    const { error, ...rest } = (data && typeof data === 'object' ? data : {}) as { error?: string };
    throw new ApiError(res.status, typeof error === 'string' ? error : `http_${res.status}`, rest);
  }
  // บอกรายการที่ค้างอยู่บนจอ (เช่น รายการสัญญา/บิลด้านซ้าย) ว่าข้อมูลเปลี่ยน ให้โหลดใหม่
  // ยกเว้นคำสั่งเข้า/ออกระบบ (ล็อกจอแล้วรายการด้านหลังจะโหลดใหม่ได้ 401)
  if (method !== 'GET' && !path.startsWith('/v1/auth/') && typeof window !== 'undefined') window.dispatchEvent(new Event(DATA_CHANGED));
  return { status: res.status, data: data as T };
}

/** event หลังคำสั่งเขียนสำเร็จ (POST/PATCH/PUT/DELETE) */
export const DATA_CHANGED = 'rental:data-changed';

/** โหลดใหม่เมื่อมีคำสั่งเขียนสำเร็จที่ไหนก็ได้ในแอป (รวบหลายคำสั่งติดกันเป็นครั้งเดียว) */
export function onDataChanged(cb: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  const h = () => {
    if (t) clearTimeout(t);
    t = setTimeout(cb, 250);
  };
  window.addEventListener(DATA_CHANGED, h);
  return () => {
    if (t) clearTimeout(t);
    window.removeEventListener(DATA_CHANGED, h);
  };
}

/** ส่งไปแล้วแต่ไม่รู้ว่า server ทำสำเร็จหรือไม่ (เน็ตขาด / คำตอบไม่ครบ / server ล้มกลางทาง) */
export function isUncertainOutcome(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'network_error' || e.code === 'response_incomplete' || e.status >= 500);
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body?: Json) => call<T>('POST', path, body),
  patch: <T>(path: string, body: Json) => call<T>('PATCH', path, body),
  put: <T>(path: string, body: Json) => call<T>('PUT', path, body),
  delete: <T>(path: string, body?: Json) => call<T>('DELETE', path, body),
};

// ---------- เฟส 1 · เงินทุกช่องเป็นหน่วยย่อย (สตางค์) ----------

export interface AssetVariant {
  id: string;
  label: string;
  quantity: number;
  out: number;
  available: number;
}

export interface AssetType {
  id: string;
  name: string;
  /** ชื่อที่ลูกค้าเห็น (หน้าจอง หน้าเซ็นสัญญา) · null = ใช้ name */
  publicName: string | null;
  /** รูปหน้าปกของประเภท */
  coverMediaId?: string | null;
  tracking: 'unit' | 'quantity';
  codePrefix: string | null;
  pricePerDay: number;
  deposit: number | null;
  listedOnMarketplace: boolean;
  serviceIntervalKm: number | null;
  /** รุ่นรถของประเภท (ข้อมูลหลัก) · null = ตั้งชื่อเอง / ประเภทเดิมที่ยังไม่เลือก */
  modelId?: string | null;
  /** ขอเพิ่มรุ่นไว้ · status pending = รอทีมงานตรวจ · rejected = ทีมงานไม่เพิ่ม */
  modelRequestId?: string | null;
  modelRequestStatus?: string | null;
  modelRequestName?: string | null;
  /** ประเภทเดิม: รถทุกคันเป็นรุ่นเดียวกัน → ระบบเสนอรุ่นนี้ (เจ้าของกดยืนยัน) */
  suggestedModelId?: string | null;
  unitCount: number;
  variants: AssetVariant[];
}

export type AssetState = 'available' | 'rented' | 'overdue' | 'maintenance';

export interface Asset {
  id: string;
  code: string;
  model: string | null;
  /** รุ่นจากข้อมูลหลัก (ADR 0004) · null = รถเก่าที่พิมพ์รุ่นไว้ / คำขอรอตรวจ */
  modelId?: string | null;
  modelYear?: number | null;
  /** คำขอเพิ่มรุ่นที่ผูกอยู่: pending = รอทีมงานตรวจ · rejected = ทีมงานไม่เพิ่ม */
  modelRequestStatus?: string | null;
  /** ชื่อรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (ระบบย้ายแล้ว) */
  legacyModel?: string | null;
  plate: string | null;
  color: string | null;
  odometer: number | null;
  status: 'available' | 'maintenance' | 'retired';
  pricePerDay: number;
  assetTypeId: string;
  typeName: string;
  rentalId: string | null;
  /** เริ่มสัญญาที่ใช้อยู่ (ไว้วาดแถบเวลาเช่า) · ไม่มีสัญญา = null */
  startAt?: string | null;
  dueAt: string | null;
  customerName: string | null;
  hotelRoom: string | null;
  state: AssetState;
  /** รูปหน้าปก (ของคันนี้ ถ้าไม่มีใช้ของประเภท) */
  coverMediaId?: string | null;
  ownCover?: boolean;
  /** รหัสใน QR ที่ติดรถ */
  qrToken?: string;
  /** สั่งพิมพ์สติกเกอร์ของ QR ปัจจุบันแล้วเมื่อไร · null = ยังไม่เคยพิมพ์ */
  qrPrintedAt?: string | null;
  notes?: string | null;
  /** จุดสังเกต (รอย/สติกเกอร์) ไว้แยกคันที่หน้าตาเหมือนกัน */
  marks?: string | null;
}

export interface CustomerSummary {
  id: string;
  fullName: string;
  nationality: string | null;
  phone: string | null;
  hotelRoom: string | null;
  checkoutDate: string | null;
  doNotRent: boolean;
  openBillId: string | null;
  balance: number;
  /** ช่วง 2a */
  kind?: CustomerKind;
  kindConfirmed?: boolean;
  docNoMasked?: string | null;
  /** ช่วง 4 · ป้ายในรายชื่อ */
  activeCount?: number;
  overdue?: boolean;
  checkoutToday?: boolean;
  /** จำนวนทริป · มากกว่า 1 = กลับมาเช่า */
  trips?: number;
  lastStay?: string | null;
}

export type CustomerKind = 'thai' | 'foreign';

/** ที่พักในรายการของร้าน (ช่วง 2a) */
export interface Accommodation {
  id: string;
  name: string;
  payLater: boolean;
  noDeposit: boolean;
  active: boolean;
  sortOrder: number;
}

/** เหตุผลจ่ายภายหลัง (ช่วง 2b) */
export interface PayLaterReason {
  id: string;
  label: string;
  sortOrder: number;
  hidden: boolean;
  partnerDefault: boolean;
}

export interface Customer {
  id: string;
  fullName: string;
  nationality: string | null;
  phone: string | null;
  email: string | null;
  hotelRoom: string | null;
  checkoutDate: string | null;
  notes: string | null;
  doNotRent: boolean;
  doNotRentReason: string | null;
  createdAt: string;
  kind?: CustomerKind;
  kindConfirmed?: boolean;
  docNoMasked?: string | null;
  /** LINE ID ที่พิมพ์ไว้เดิม (ADR 0004: เก็บไว้ดูเท่านั้น · ส่งข้อความไม่ได้) */
  lineId?: string | null;
  /** แชต LINE ที่ผูกกับลูกค้า (เชื่อมด้วยรหัส / ผูกในหน้าแชต) · ADR 0004 ขั้น 3 */
  line?: { conversationId: string; displayName: string | null } | null;
  province?: string | null;
  rentals: Array<{
    id: string;
    status: RentalStatus;
    startAt: string;
    dueAt: string;
    returnedAt: string | null;
    /** ช่วง 4 */
    releasedAt?: string | null;
    stayName?: string | null;
    stayRoom?: string | null;
    stayCheckout?: string | null;
    codes?: string | null;
    amount?: number;
    days?: number;
    overdue?: boolean;
  }>;
  openBill: { id: string; balance: number } | null;
  /** ช่วง 4 · ทริป (ใหม่สุดก่อน) และสถิติ 4 ช่อง */
  trips?: Array<{ startAt: string; endAt: string; rentalIds: string[]; stays: string[]; amount: number }>;
  stats?: { trips: number; rentals: number; days: number; spent: number };
}

export type RentalStatus = 'active' | 'returned' | 'cancelled';

export interface RentalItem {
  id: string;
  assetId: string | null;
  code: string | null;
  variantId: string | null;
  label: string;
  /** ชื่อที่ลูกค้าเห็น (ภาษาอังกฤษ ถ้าร้านตั้งไว้) */
  publicLabel?: string;
  /** รูปหน้าปกของคัน/ประเภท */
  coverMediaId?: string | null;
  quantity: number;
  pricePerDay: number;
  releasedAt: string | null;
  /** ช่วง 5 · ป้ายรถบนหน้าเซ็นสัญญา + จุดสังเกตเดิม */
  model?: string | null;
  color?: string | null;
  plate?: string | null;
  marks?: string | null;
}

export type LineKind = 'rental' | 'extension' | 'late_fee' | 'fuel' | 'damage' | 'gear' | 'discount' | 'cancel' | 'other';

export interface RentalSummary {
  id: string;
  status: RentalStatus;
  startAt: string;
  dueAt: string;
  returnedAt: string | null;
  customerId: string;
  customerName: string;
  hotelRoom: string | null;
  phone: string | null;
  /** null = รถยังไม่ออกจากร้าน (QA U4) */
  releasedAt?: string | null;
  overdue: boolean;
  items: RentalItem[];
}

export interface Rental {
  id: string;
  billId: string | null;
  status: RentalStatus;
  channel: string;
  paymentMode: 'at_checkout' | 'pay_now';
  startAt: string;
  dueAt: string;
  returnedAt: string | null;
  returnedBy?: string | null;
  notes: string | null;
  /** มัดจำ (ADR 0002) */
  deposit: number | null;
  depositMethod: 'passport' | 'cash' | 'none';
  passportNo: string | null;
  passportName: string | null;
  drawerSlot: string | null;
  depositReturnedAt: string | null;
  /** กดปล่อยรถออกจริง (รูปครบแล้ว) · null = รถยังไม่ออก */
  releasedAt: string | null;
  overdue: boolean;
  customer: { id: string; fullName: string; hotelRoom: string | null; phone: string | null; checkoutDate: string | null; kind?: CustomerKind; kindConfirmed?: boolean; lineLinked?: boolean };
  /** ที่พักของสัญญา (ช่วง 2a) · เหตุผลจ่ายภายหลัง (ช่วง 2b) */
  stayName?: string | null;
  stayRoom?: string | null;
  stayCheckoutDate?: string | null;
  stayPayLater?: boolean | null;
  stayNoDeposit?: boolean | null;
  payLaterReasonLabel?: string | null;
  items: RentalItem[];
  lines: Array<{ id: string; billId: string; kind: LineKind; description: string; amount: number; reason: string | null; createdAt: string }>;
  total: number;
  /** เวลาของระบบตอนตอบ (ใช้แทนนาฬิกาเครื่องเมื่อนับหน้าต่างยกเลิก 15 นาที) */
  serverNow?: string;
}

export interface ReturnPreview {
  lateMinutes: number;
  suggestedLateFee: number;
}

export interface BillSummary {
  id: string;
  status: 'open' | 'paid' | 'void';
  receiptNo: string | null;
  paidAt: string | null;
  createdAt: string;
  customerId: string;
  customerName: string;
  hotelRoom: string | null;
  checkoutDate: string | null;
  total: number;
  balance: number;
}

export type PaymentMethod = 'cash' | 'promptpay' | 'transfer' | 'card';

export interface Bill {
  id: string;
  status: 'open' | 'paid' | 'void';
  receiptNo: string | null;
  paidAt: string | null;
  voidReason: string | null;
  customer: { id: string; fullName: string; hotelRoom: string | null; phone: string | null; checkoutDate: string | null };
  lines: Array<{ id: string; rentalId: string | null; kind: LineKind; description: string; amount: number; reason: string | null; createdAt: string; by: string }>;
  /** clientId = รหัสรายการจากเครื่องที่กด (ใช้ตรวจว่าการรับเงินที่ไม่แน่ใจผลถึงระบบแล้วหรือยัง) */
  /** reference = เลขอ้างอิงสลิป/รหัสอนุมัติ (ADR 0004 ขั้น 5 · เงินสดและรายการเก่า = null) */
  payments: Array<{ id: string; method: PaymentMethod; amount: number; clientId?: string | null; reference?: string | null; createdAt: string; by: string }>;
  total: number;
  paid: number;
  balance: number;
  /** ลูกค้าจ่ายเกิน (ยกเลิกสัญญาหลังจ่ายแล้ว) · ร้านต้องคืนเงินเท่านี้ */
  refundDue?: number;
  /** Q9 คืนเงินที่บันทึกแล้ว */
  refunds?: Array<{ id: string; method: RefundMethod; amount: number; reason: string; clientId: string; createdAt: string; by: string }>;
  refunded?: number;
  /** พนักงานคืนเงินบิลนี้ได้ (ยกเลิกก่อนปล่อย/ภายใน 15 นาที) · เจ้าของ/ผู้จัดการคืนได้เสมอ */
  staffMayRefund?: boolean;
}

export type RefundMethod = 'cash' | 'promptpay' | 'transfer';

export interface Today {
  date: string;
  /** releasedAt: null = รถยังไม่ออกจากร้าน (QA U4) */
  overdue: Array<{ id: string; dueAt: string; releasedAt?: string | null; customerId: string; customerName: string; hotelRoom: string | null; phone: string | null; items: string[] }>;
  dueToday: Array<{ id: string; dueAt: string; releasedAt?: string | null; customerId: string; customerName: string; hotelRoom: string | null; phone: string | null; items: string[] }>;
  unpaidCheckouts: Array<{ billId: string; customerId: string; customerName: string; hotelRoom: string | null; balance: number }>;
  activeCount: number;
  moneyToday: Array<{ method: PaymentMethod; total: number }>;
}

// ---------- รูปข้อมูลจาก API ----------

export type Role = 'owner' | 'manager' | 'staff';

export type LoginResponse =
  | { status: 'ok'; orgId: string; userId: string; role: Role }
  | { status: 'choose_org'; orgs: Array<{ orgId: string; name: string; role: Role }> }
  | { status: 'device_pending'; deviceId: string; approvalCode: string; expiresInSeconds: number }
  | { status: 'totp_required'; expiresInSeconds: number }
  | { status: 'expired' };

export interface Me {
  user: { id: string; username: string; displayName: string; phone: string | null };
  org: { id: string; name: string; slug: string; timezone: string; currency: string; locale: string };
  role: Role;
  deviceId: string | null;
  /** อยู่ในโหมดลูกค้า (ยื่นเครื่องให้เซ็นสัญญานี้) */
  customerModeRentalId?: string | null;
  /** เฉพาะเจ้าของ: สถานะแถบบัญชี (ยืนยันอีเมล · คำขอกู้บัญชี) มากับ me เพื่อแสดงพร้อมหน้าแรก */
  account?: { emailVerified: boolean; mailEnabled?: boolean; recoveryPending: { requestedAt: string; waitUntil: string | null } | null };
  settings: {
    idleLockMinutes: number;
    staffDiscountCap: number;
    maxRentalDays: number | null;
    docRetentionDays: number;
    depositNonGuest?: number | null;
    /** หน้าเซ็นสัญญา (ช่วง 5): กฎคืนช้าเป็นตัวเลข + ช่องทางติดต่อร้าน */
    lateGraceMinutes?: number;
    lateHalfDayUntilMinutes?: number;
    contactWhatsapp?: string | null;
    contactPhone?: string | null;
    contactLine?: string | null;
    contactMessenger?: string | null;
    contactInstagram?: string | null;
  };
}

export interface Member {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
  status: 'active' | 'closed';
  closedAt: string | null;
}

export interface PendingInvitation {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  kind: 'invite' | 'reset';
  expiresAt: string;
}

export interface Device {
  id: string;
  name: string;
  /** cancelled = คำขอที่ถูกยกเลิก (API ไม่ส่งมาในรายการ) */
  status: 'pending' | 'approved' | 'revoked' | 'cancelled';
  requestedBy: string;
  createdAt: string;
  approvedAt: string | null;
  lastSeenAt: string | null;
}

export interface InvitationInfo {
  kind: 'invite' | 'reset';
  orgName: string;
  username: string;
  displayName: string;
  role: Role;
  expiresAt: string;
}
