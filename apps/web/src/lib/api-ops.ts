/** ฝั่งทีมแพลตฟอร์ม (B4 · /v1/ops/*) · cookie แยกจากร้าน · ข้อมูลระดับร้านเท่านั้น */
import { ApiError } from './api';
import { messageFor } from './messages';

export type OperatorRole = 'admin' | 'support' | 'billing' | 'payments';
export type OpsStage = 'totp' | 'enroll' | 'full';

export const OPS_ROLE_LABEL: Record<OperatorRole, string> = {
  admin: 'ผู้ดูแลแพลตฟอร์ม',
  support: 'ซัพพอร์ต',
  billing: 'ออกบิล',
  payments: 'ตรวจรับชำระ',
};
export const OPS_ROLES: OperatorRole[] = ['admin', 'support', 'billing', 'payments'];

export interface OpsMe {
  stage: OpsStage;
  expiresAt: string;
  operator: { id: string; username: string; displayName: string; roles: OperatorRole[] };
}

export type ShopStatus = 'active' | 'suspended' | 'closed';
export const SHOP_STATUS_LABEL: Record<ShopStatus, string> = { active: 'ใช้งาน', suspended: 'ระงับ', closed: 'ปิด' };

export type ReadinessKey = 'types' | 'fleet' | 'totp' | 'staff';
export const READINESS_LABEL: Record<ReadinessKey, string> = {
  types: 'ประเภท+ราคา',
  fleet: 'รถ',
  totp: '2 ชั้นเจ้าของ',
  staff: 'พนักงาน',
};
export interface Readiness {
  done: number;
  total: number;
  missing: ReadinessKey[];
}

export interface OpsOverview {
  shops: { active: number; suspended: number; closed: number; total: number };
  notReady: { count: number; sample: Array<{ orgId: string; name: string; readiness: number }> };
  releasesMonth: { count: number; amount: number };
  invoices: { awaitingCheck: number; overdue: number; openCases: number };
  at: string;
}

export interface OpsShopRow {
  orgId: string;
  name: string;
  slug: string;
  status: ShopStatus;
  createdAt: string;
  readiness: Readiness;
  /** null = บทบาทนี้ไม่เห็นข้อมูลเจ้าของ (ออกบิล/ตรวจรับชำระ) */
  owner: { username: string | null; displayName: string | null; totp: boolean } | null;
  releasesMonth: number;
  lastActiveAt: string | null;
}

export interface OpsShopDetail {
  orgId: string;
  name: string;
  slug: string;
  status: ShopStatus;
  timezone: string;
  createdAt: string;
  readiness: Readiness;
  counts: { types: number; assets: number; members: number; staff: number; devicesApproved: number };
  firstReleaseAt: string | null;
  releasesMonth: number;
  lastActiveAt: string | null;
  owner: {
    username: string | null;
    displayName: string | null;
    phone: string | null;
    email: string | null;
    totp: boolean;
    backupCodesLeft: number;
  } | null;
}

export interface OpsUsageMonth {
  month: string;
  releases: number;
  reversals: number;
  extensions: number;
  amount: number;
}

export interface OpsNote {
  id: string;
  body: string;
  at: string;
  by: string;
}

export interface OpsAuditRow {
  id: number;
  at: string;
  operator: { username: string; displayName: string | null } | null;
  orgId: string | null;
  shop: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  detail: Record<string, unknown> | null;
}

export interface OpsTeamRow {
  id: string;
  username: string;
  displayName: string;
  roles: OperatorRole[];
  totp: boolean;
  lastLoginAt: string | null;
  disabled: boolean;
  createdAt: string;
}
export interface OpsInvitation {
  id: string;
  username: string;
  displayName: string;
  roles: OperatorRole[];
  expiresAt: string;
}

/** คำของ action ในประวัติการกระทำ · ที่ไม่มีในรายการแสดงรหัสเดิม */
export const OPS_ACTION_LABEL: Record<string, string> = {
  'auth.login': 'เข้าระบบ',
  'auth.logout': 'ออกจากระบบ',
  'auth.login_failed': 'เข้าระบบไม่สำเร็จ',
  'auth.totp_enabled': 'เปิดยืนยันตัวตน 2 ชั้น',
  'overview.view': 'เปิดดูภาพรวม',
  'shops.list': 'เปิดดูรายชื่อร้าน',
  'shop.view': 'เปิดดูรายละเอียดร้าน',
  'shop.usage_view': 'เปิดดูการใช้งานของร้าน',
  'shop.notes_view': 'เปิดดูโน้ตภายใน',
  'shop.note_added': 'บันทึกโน้ตภายใน',
  'shop.audit_view': 'เปิดดูประวัติทีมงานของร้าน',
  'team.view': 'เปิดดูทีมงาน',
  'team.invite': 'เชิญทีมงาน',
  'team.invite_revoked': 'ยกเลิกลิงก์เชิญ',
  'team.invite_accepted': 'รับคำเชิญ ตั้งรหัสผ่าน',
  'team.roles_changed': 'แก้บทบาท',
  'team.disable': 'ปิดบัญชีทีมงาน',
  'audit.view': 'เปิดดูประวัติการกระทำ',
  'audit.export': 'ดาวน์โหลดประวัติ (CSV)',
  'billing.periods_view': 'เปิดดูรอบบิล',
  'billing.preview': 'ตรวจก่อนออกบิล',
  'billing.issue': 'ออกบิลรอบเดือน',
  'invoice.issued': 'ออกบิล',
  'invoice.view': 'เปิดดูบิล',
  'invoice.adjust': 'ปรับยอดบิล',
  'payments.queue_view': 'เปิดดูคิวตรวจรับชำระ',
  'receivables.view': 'เปิดดูยอดค้าง',
  'payment.slip_view': 'เปิดดูสลิป',
  'payment.confirmed': 'ยืนยันเงินเข้า',
  'payment.report_rejected': 'ปฏิเสธการแจ้งโอน',
  'payment.reversed': 'ยกเลิกการยืนยันเงิน',
  'support.list': 'เปิดดูเรื่องช่วยเหลือ',
  'support.view': 'เปิดดูเรื่องช่วยเหลือ',
  'support.replied': 'ตอบเรื่องช่วยเหลือ',
  'support.updated': 'เปลี่ยนสถานะเรื่องช่วยเหลือ',
  'support.dispute_accepted': 'ยอมรับข้อโต้แย้งยอดบิล',
  'support.dispute_rejected': 'ไม่ยอมรับข้อโต้แย้งยอดบิล',
  'invoice.reminder_sent': 'ส่งเตือนการชำระ',
  'notifications.view': 'เปิดดูสถานะแจ้งเตือน',
  'notifications.retry': 'ลองส่งแจ้งเตือนใหม่',
};

const OPS_MESSAGES: Record<string, string> = {
  invalid_credentials: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง · ผิด 5 ครั้งล็อก 15 นาที',
  account_disabled: 'บัญชีนี้ถูกปิดแล้ว · ติดต่อผู้ดูแลแพลตฟอร์ม',
  totp_invalid: 'รหัสไม่ถูกต้อง หรือใช้ไปแล้ว · รอรหัสใหม่ในแอปแล้วลองอีกครั้ง',
  ops_totp_required: 'ต้องยืนยันตัวตน 2 ชั้นก่อนใช้งาน',
  ops_disabled: 'ระบบฝั่งทีมแพลตฟอร์มยังไม่เปิดบนเซิร์ฟเวอร์นี้',
  unauthenticated: 'หมดเวลาใช้งาน กรุณาเข้าระบบอีกครั้ง',
  case_closed: 'เรื่องนี้ปิดแล้ว',
  reason_required: 'ใส่เหตุผลที่ร้านจะเห็นก่อนตัดสิน',
  forbidden: 'บทบาทของคุณไม่มีสิทธิ์ทำรายการนี้',
  invitation_invalid: 'ลิงก์เชิญหมดอายุหรือถูกใช้ไปแล้ว · ขอลิงก์ใหม่จากผู้ดูแลแพลตฟอร์ม',
  username_taken: 'ชื่อผู้ใช้นี้มีทีมงานใช้แล้ว หรือมีลิงก์เชิญที่ยังไม่หมดอายุ',
  last_admin: 'ต้องมีผู้ดูแลแพลตฟอร์มที่ใช้งานอยู่อย่างน้อย 1 คน',
  cannot_disable_self: 'ปิดบัญชีของตัวเองไม่ได้',
  already_disabled: 'บัญชีนี้ถูกปิดไปแล้ว',
  shop_not_found: 'ไม่พบร้านนี้',
  invoice_not_found: 'ไม่พบบิลนี้',
  confirm_mismatch: 'พิมพ์ชื่อเดือนไม่ตรง',
  preview_stale: 'มีรายการเข้ามาหลังเปิดหน้านี้ · กด "ตรวจใหม่" ก่อนออกบิล',
  adjustment_exceeds_total: 'ลดยอดเกินยอดบิล · ลดได้ไม่เกินยอดรวมของบิลนี้',
  adjustment_exceeds_remaining: 'ลดยอดเกินส่วนที่ยังไม่ได้รับเงิน · ส่วนที่เกินให้ปรับในบิลถัดไป',
  separation_of_duty: 'คนปรับยอดกับคนยืนยันเงินของบิลเดียวกันต้องเป็นคนละคน (Q4) · ให้ทีมงานคนอื่นทำรายการนี้',
  bank_entry_matched: 'รายการธนาคารนี้ถูกจับคู่ไปแล้ว · ไม่บันทึกซ้ำ',
  match_exceeds_remaining: 'ยอดเงินเข้ามากกว่ายอดคงเหลือของบิล',
  invoice_not_payable: 'บิลนี้ชำระครบแล้วหรือไม่มียอดต้องจ่าย',
  report_not_pending: 'การแจ้งนี้มีผลตรวจไปแล้ว · โหลดหน้าใหม่',
  already_reversed: 'ยกเลิกการยืนยันนี้ไปแล้ว',
  reminder_too_soon: 'ส่งเตือนบิลนี้ไปแล้วใน 24 ชม. · ส่งซ้ำได้หลังครบ 24 ชม.',
  not_failed: 'รายการนี้ไม่ได้อยู่ในสถานะล้มเหลว',
  totp_already_enabled: 'บัญชีนี้ตั้ง 2 ชั้นแล้ว · เข้าระบบใหม่',
  totp_setup_not_started: 'เริ่มตั้ง 2 ชั้นใหม่อีกครั้ง',
  username_format: 'ชื่อผู้ใช้ 3–32 ตัว ใช้ a-z 0-9 . _ - ขึ้นต้นด้วยตัวอักษรหรือตัวเลข',
};

export function opsMessage(e: unknown): string {
  if (e instanceof ApiError && OPS_MESSAGES[e.code]) return OPS_MESSAGES[e.code]!;
  return messageFor(e);
}

export const hasOpsRole = (me: Pick<OpsMe, 'operator'> | null | undefined, ...roles: OperatorRole[]) =>
  !!me && roles.some((r) => me.operator.roles.includes(r));

export function baht(satang: number): string {
  return (satang / 100).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function thaiDate(iso: string | null): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function thaiDateTime(iso: string | null): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function thaiMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y!, m! - 1, 1).toLocaleDateString('th-TH', { month: 'short', year: 'numeric' });
}
/** "เมื่อสักครู่" / "12 นาทีก่อน" / "เมื่อวาน" / "3 วันก่อน" */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'ยังไม่เคย';
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 2) return 'เมื่อสักครู่';
  if (min < 60) return `${min} นาทีก่อน`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ชม.ก่อน`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'เมื่อวาน' : `${d} วันก่อน`;
}

// ---------------- B5 · บิลค่าระบบ ----------------
export type InvoiceStatus = 'issued' | 'paid' | 'zero';
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { issued: 'รอชำระ', paid: 'ชำระแล้ว', zero: '0 บาท' };
export const INVOICE_LINE_LABEL: Record<string, string> = { release: 'ปล่อยรถ', reversal: 'คืนค่าบริการ', late: 'รายการย้อนหลัง', adjustment: 'ปรับยอด' };

export interface OpsPeriods {
  current: { period: string; label: string };
  previous: { period: string; label: string; issued: boolean };
  rows: Array<{ period: string; label: string; invoices: number; issued: number; paid: number; zero: number; total: number; issuedAt: string }>;
}
export interface OpsPeriodShop {
  orgId: string;
  name: string;
  timezone: string;
  eligible: boolean;
  eligibleAt: string;
  invoice: { id: string; number: string; total: number; status: InvoiceStatus } | null;
  releases: number;
  reversals: number;
  late: number;
  pendingAdjustments: number;
  total: number;
  carryForward: number;
  events: number;
}
export interface OpsPeriodPreview {
  period: string;
  label: string;
  fingerprint: string;
  shops: OpsPeriodShop[];
  totals: { toIssue: number; zero: number; noUsage: number; notEligible: number; issued: number; amount: number; releases: number };
  created?: number;
  alreadyIssued?: boolean;
}
export interface OpsInvoice {
  id: string;
  orgId: string;
  shop: string | null;
  period: string;
  label: string;
  number: string;
  timezone: string;
  status: InvoiceStatus;
  total: number;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  lines: Array<{ id: string; kind: string; description: string; quantity: number; amount: number; reason: string | null; reference: string | null; createdAt: string }>;
  usage: Array<{ eventId: string; kind: 'release' | 'reversal'; amount: number; occurredAt: string; assetCode: string | null; late: boolean }>;
  pendingAdjustments: Array<{ id: string; amount: number; reason: string; reference: string | null; appliedInvoiceId: string | null; createdAt: string }>;
  history: Array<{ at: string; action: string; by: string | null; detail: Record<string, unknown> | null }>;
  payments: Array<{ id: string; amount: number; matchedAt: string; by: string; receivedAt: string; reference: string | null; reversedAt: string | null; reverseReason: string | null }>;
}

// ---------------- B6 · รับชำระ ----------------
export interface OpsOpenInvoice {
  id: string;
  orgId: string;
  shop: string | null;
  number: string;
  period: string;
  total: number;
  confirmed: number;
  remaining: number;
  dueAt: string;
  reported: boolean;
}
export interface OpsPaymentQueue {
  reported: Array<{ reportId: string; invoice: OpsOpenInvoice; amount: number; transferredAt: string; bankRef: string | null; hasSlip: boolean; reportedAt: string }>;
  notReported: OpsOpenInvoice[];
}
export type ArBucket = 'not_due' | 'd1_15' | 'd16_30' | 'd30_plus';
export const AR_BUCKET_LABEL: Record<ArBucket, string> = { not_due: 'ยังไม่ถึงกำหนด', d1_15: 'เลย 1–15 วัน', d16_30: 'เลย 16–30 วัน', d30_plus: 'เลย 30 วัน' };
export interface OpsReceivables {
  buckets: Record<ArBucket, { count: number; amount: number }>;
  rows: Array<OpsOpenInvoice & { bucket: ArBucket; overdueDays: number }>;
}

// ---------------- B7 · สถานะการส่งแจ้งเตือน ----------------
export interface OpsNotifications {
  health: { pending: number; oldestPendingAt: string | null; sent24h: number; retrying: number; failed: number; lastTickAt: string | null };
  rows: Array<{ id: string; at: string; orgId: string; shop: string; kind: string; recipient: string; recipientRole: string | null; channel: string; attempts: number; status: string; lastError: string | null; sentAt: string | null }>;
}

/** ops › ตั้งค่า › อีเมลระบบ */
export type MailFailureCode =
  | 'mail_auth_failed'
  | 'mail_connect_failed'
  | 'mail_timeout'
  | 'mail_tls_failed'
  | 'mail_host_not_found'
  | 'mail_host_not_allowed'
  | 'mail_sender_rejected'
  | 'mail_recipient_rejected'
  | 'mail_disabled'
  | 'mail_not_configured'
  | 'mail_failed';
export interface OpsMailSettings {
  /** db = ตั้งจากหน้านี้ · env = SMTP_URL ใน .env · none = ยังไม่มี */
  source: 'db' | 'env' | 'none';
  enabled: boolean;
  account: { host: string; port: number; security: 'tls' | 'starttls'; username: string; fromName: string; fromEmail: string; hasPassword: boolean } | null;
  envFallback: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  lastTest: { at: string; ok: boolean } | null;
  stats: { today: { sent: number; failed: number }; week: { sent: number; failed: number }; lastFailure: { at: string; code: MailFailureCode } | null };
  history: Array<{ at: string; action: 'update' | 'enable' | 'disable' | 'test_send'; by: string | null; detail: Record<string, unknown> | null }>;
}
