import { describe, expect, it } from 'vitest';
import { notifyMessage } from '../src/index.ts';

describe('notifyMessage', () => {
  it('ยกเลิกหลังปล่อย: เหตุผล + ลิงก์หน้าในแอป (ไม่มี token)', () => {
    const m = notifyMessage('owner.alert', { type: 'cancel_after_release', rentalId: '0190aaaa-0000-7000-8000-000000000001', reason: 'ลูกค้าเปลี่ยนใจ', by: 'x' });
    expect(m).toEqual({ kind: 'cancel_after_release', title: 'ยกเลิกสัญญาหลังปล่อยรถ', body: 'เหตุผล: ลูกค้าเปลี่ยนใจ', href: '/rentals/0190aaaa-0000-7000-8000-000000000001' });
  });
  it('rentalId แปลก ๆ ไม่กลายเป็นลิงก์', () => {
    expect(notifyMessage('owner.alert', { type: 'cancel_after_release', rentalId: '../../x?t=1' })?.href).toBe('/owner');
  });
  it('ยอดเงินไม่ตรง / นับรถไม่เจอ / ยังไม่นับเช้า', () => {
    expect(notifyMessage('owner.alert', { type: 'cash_mismatch', difference: -10_000 })?.body).toBe('ขาด 100 บาท');
    expect(notifyMessage('owner.alert', { type: 'fleet_missing', codes: ['C-07'] })?.body).toBe('1 คัน: C-07');
    expect(notifyMessage('owner.alert', { type: 'morning_count_overdue', date: '2026-11-23' })?.kind).toBe('morning_count_overdue');
  });
  it('บิลค่าบริการ: ออกแล้ว / ครบกำหนด / เลย 7 วัน', () => {
    expect(notifyMessage('platform.invoice', { stage: 'issued', number: 'SV-2569-10-0001', total: 85_200, invoiceId: '0190aaaa-0000-7000-8000-000000000001' })).toMatchObject({ title: 'บิลค่าบริการระบบออกแล้ว', body: 'SV-2569-10-0001 · 852 บาท · ครบกำหนด 15 วัน' });
    expect(notifyMessage('platform.invoice', { stage: 'overdue7', number: 'SV', remaining: 600 })?.body).toContain('การใช้งานร้านไม่ถูกจำกัด');
  });
  it('เหตุการณ์อื่น = ไม่แจ้ง', () => {
    expect(notifyMessage('rental.created', {})).toBeNull();
    expect(notifyMessage('owner.alert', { type: 'unknown' })).toBeNull();
  });
  it('ข้อความยาว/ขึ้นบรรทัดถูกตัด', () => {
    expect(notifyMessage('owner.alert', { type: 'cancel_after_release', reason: 'a\n'.repeat(200) })!.body.length).toBeLessThanOrEqual(130);
  });
});
