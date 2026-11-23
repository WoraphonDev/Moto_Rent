/**
 * B7 · ข้อความแจ้งเตือนเจ้าของ (Q3-A) · ฟังก์ชันล้วน
 * ข้อความไม่มีเลข/ชื่อพาสปอร์ต และไม่มีลิงก์ที่มี token (ลิงก์ = หน้าในแอป ต้องเข้าระบบตามปกติ)
 * คืน null = เหตุการณ์ที่ไม่ต้องแจ้ง
 */
export type NotifyKind = 'cancel_after_release' | 'cash_mismatch' | 'fleet_missing' | 'morning_count_overdue' | 'platform_invoice' | 'recovery_pending' | 'test';

export interface NotifyMessage {
  kind: NotifyKind;
  title: string;
  body: string;
  href: string | null;
}

const UUID = /^[0-9a-f-]{36}$/i;
const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const baht = (minor: number) => (minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });

export function notifyMessage(type: string, payload: Record<string, unknown>): NotifyMessage | null {
  if (type === 'notify.test') return { kind: 'test', title: 'ทดสอบการแจ้งเตือน', body: 'ถ้าเห็นข้อความนี้ เครื่องนี้รับแจ้งเตือนได้แล้ว', href: '/settings/notifications' };
  if (type === 'platform.invoice') {
    const number = clip(payload.number, 30);
    const remaining = typeof payload.remaining === 'number' ? payload.remaining : null;
    const id = typeof payload.invoiceId === 'string' && UUID.test(payload.invoiceId) ? payload.invoiceId : null;
    const href = id ? `/settings/billing/invoices/${id}` : '/settings/billing';
    if (payload.stage === 'issued') return { kind: 'platform_invoice', title: 'บิลค่าบริการระบบออกแล้ว', body: `${number}${typeof payload.total === 'number' ? ` · ${baht(payload.total)} บาท` : ''} · ครบกำหนด 15 วัน`, href };
    if (payload.stage === 'due') return { kind: 'platform_invoice', title: 'บิลค่าบริการครบกำหนดวันนี้', body: `${number}${remaining !== null ? ` · คงเหลือ ${baht(remaining)} บาท` : ''}`, href };
    if (payload.stage === 'overdue7') return { kind: 'platform_invoice', title: 'บิลค่าบริการเลยกำหนด 7 วัน', body: `${number}${remaining !== null ? ` · คงเหลือ ${baht(remaining)} บาท` : ''} · การใช้งานร้านไม่ถูกจำกัด`, href };
    if (payload.stage === 'reminder') return { kind: 'platform_invoice', title: 'เตือนการชำระค่าบริการระบบ', body: `${number}${remaining !== null ? ` · คงเหลือ ${baht(remaining)} บาท` : ''}`, href };
    return null;
  }
  if (type !== 'owner.alert') return null;
  switch (payload.type) {
    case 'cancel_after_release': {
      const id = typeof payload.rentalId === 'string' && UUID.test(payload.rentalId) ? payload.rentalId : null;
      const reason = clip(payload.reason, 120);
      return { kind: 'cancel_after_release', title: 'ยกเลิกสัญญาหลังปล่อยรถ', body: reason ? `เหตุผล: ${reason}` : 'ดูรายละเอียดในสัญญา', href: id ? `/rentals/${id}` : '/owner' };
    }
    case 'cash_mismatch': {
      const diff = typeof payload.difference === 'number' ? payload.difference : 0;
      return { kind: 'cash_mismatch', title: 'ปิดกะแล้วยอดเงินสดไม่ตรง', body: `${diff < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(diff))} บาท`, href: '/shift' };
    }
    case 'fleet_missing': {
      const codes = Array.isArray(payload.codes) ? payload.codes.map((c) => clip(c, 12)).filter(Boolean) : [];
      return { kind: 'fleet_missing', title: 'นับรถแล้วไม่เจอ', body: codes.length ? `${codes.length} คัน: ${codes.slice(0, 8).join(', ')}${codes.length > 8 ? ' …' : ''}` : 'ดูผลนับรถ', href: '/fleet-count' };
    }
    case 'recovery_pending':
      // B8 · Q1-B: ทุกเครื่องของเจ้าของที่ยังเข้าอยู่ต้องรู้ (ยกเลิกได้ถ้าไม่ใช่ตัวเอง)
      return { kind: 'recovery_pending', title: 'มีคำขอกู้บัญชีเจ้าของ', body: 'จะตั้งรหัสผ่านและ 2 ชั้นใหม่ได้ใน 72 ชม. · ถ้าไม่ใช่คุณ เปิดแอปแล้วกดยกเลิกทันที', href: '/' };
    case 'morning_count_overdue':
      return { kind: 'morning_count_overdue', title: 'เลย 9:00 ยังไม่นับรถเช้า', body: 'ให้พนักงานนับรถก่อนเริ่มปล่อยรถ', href: '/fleet-count' };
    default:
      return null;
  }
}
