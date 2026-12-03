// B3 · FIX-DAY-16 ประวัติการใช้งาน: คำไทยของ rental.released / shift.* / fleet.counted / customer_mode · ลิงก์ไปต้นทาง · กลุ่มตัวกรองใหม่
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closed } from './pick';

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
    // หน้าตาใหม่ช่วง 4: รายการซ้าย (คำไทย) · กดรายการ → รายละเอียดขวามีลิงก์ไปต้นทาง/ปุ่มดูกะ
    await screen.findByText('ปล่อยรถออก');
    const list = screen.getByRole('region', { name: 'รายการ' });
    for (const t of ['ปล่อยรถออก', 'ส่งปิดยอดกะ', 'นับรถเสร็จ', 'ยื่นเครื่องให้ลูกค้าเซ็น', 'รับเงิน']) expect(within(list).getByText(t)).toBeTruthy();
    const detail = () => screen.getByRole('region', { name: /นิด ·/ });
    fireEvent.click(within(list).getByRole('button', { name: /ปล่อยรถออก/ }));
    expect(within(detail()).getByRole('link', { name: 'เปิดสัญญา ›' }).getAttribute('href')).toBe('/rentals/r1');
    fireEvent.click(within(list).getByRole('button', { name: /รับเงิน/ }));
    expect(within(detail()).getByRole('link', { name: 'เปิดบิล ›' }).getAttribute('href')).toBe('/bills/b1');
    fireEvent.click(within(list).getByRole('button', { name: /ส่งปิดยอดกะ/ }));
    fireEvent.click(within(detail()).getByRole('button', { name: 'ดูกะ' }));
    expect(await screen.findByText(/รวม = เงินที่ควรมี/)).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: 'เรื่อง' }));
    const groups = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(groups).toContain('กะเงินสด');
    expect(groups).toContain('นับรถ');
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
  });
});
