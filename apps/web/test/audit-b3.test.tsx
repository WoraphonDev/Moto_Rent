// B3 · FIX-DAY-16 ประวัติการใช้งาน: คำไทยของ rental.released / shift.* / fleet.counted / customer_mode · ลิงก์ไปต้นทาง · กลุ่มตัวกรองใหม่
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { default: AuditPage } = await import('../src/app/(app)/audit/page');
afterEach(cleanup);

const T = '2026-11-22T03:00:00.000Z';
const item = (id: number, action: string, entityType: string, entityId: string | null) => ({ id, createdAt: T, action, entityType, entityId, risk: 'normal', before: null, after: null, reason: null, ip: null, actorId: 'u1', actorName: 'นิด', deviceName: null });

describe('FIX-DAY-16', () => {
  it('คำไทย + ลิงก์สัญญา/บิล + ปุ่มดูกะ · มีกลุ่มกะเงินสด/นับรถ', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/v1/shifts/')) return { data: { id: 's1', userId: 'u1', userName: 'นิด', openedAt: T, openingFloat: 100_000, closedAt: null, expectedCash: 100_000, countedCash: null, difference: null, countedDetail: null, note: null, floatLeft: null, reopenedAt: null, reopenReason: null, lines: [{ at: T, kind: 'float', label: 'เงินทอนตั้งต้น', amount: 100_000, rentalId: null, billId: null }] } };
      return {
        data: {
          items: [item(5, 'rental.released', 'rental', 'r1'), item(4, 'shift.closed', 'cash_shift', 's1'), item(3, 'fleet.counted', 'fleet_count', 'f1'), item(2, 'rental.customer_mode_started', 'rental', 'r1'), item(1, 'bill.payment', 'bill', 'b1')],
          nextCursor: null,
          actors: [],
        },
      };
    });
    render(<AuditPage />);
    const released = await screen.findByText('ปล่อยรถออก');
    expect(screen.getByText('ส่งปิดยอดกะ')).toBeTruthy();
    expect(screen.getByText('นับรถเสร็จ')).toBeTruthy();
    expect(screen.getByText('ยื่นเครื่องให้ลูกค้าเซ็น')).toBeTruthy();
    expect(within(released.closest('td')!).getByRole('link').getAttribute('href')).toBe('/rentals/r1');
    expect(within(screen.getByText('รับเงิน').closest('td')!).getByRole('link').getAttribute('href')).toBe('/bills/b1');
    fireEvent.click(screen.getByRole('button', { name: 'ดูกะ' }));
    expect(await screen.findByText(/รวม = เงินที่ควรมี/)).toBeTruthy();
    const groups = Array.from(document.querySelectorAll('option')).map((o) => o.textContent);
    expect(groups).toContain('กะเงินสด');
    expect(groups).toContain('นับรถ');
  });
});
