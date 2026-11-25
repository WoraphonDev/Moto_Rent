// รายงาน แบบ A (หน้าตาใหม่ช่วง 4): การ์ดคำถาม 5 ใบ · ใบที่ 5 (ความเสี่ยง) เจ้าของเท่านั้น · ตรวจแล้วส่งรายการที่เห็น
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
let role = 'owner';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: ReportsPage } = await import('../src/app/(app)/reports/page');

const summary = {
  range: { from: '2026-11-01', to: '2026-11-25', timezone: 'Asia/Bangkok', hours: 600 },
  totals: { revenue: 1_000_000, payments: 800_000, openBills: 200_000, openBillCount: 2, rentals: 12, avgUtilizationPct: 41, maintenanceCost: 150_000, unattributedRevenue: 0 },
  paymentsByMethod: [{ method: 'cash', amount: 800_000 }],
  revenueByKind: [],
  revenueByType: [],
  channels: { hotelGuests: 7, nonHotel: 5, byChannel: [] },
  daily: [],
  assets: [],
};
const rule = (id: string, level: string, extra: Record<string, unknown> = {}) => ({
  id, group: 'cash', title: id === 'cash_short' ? 'ปิดกะยอดไม่ตรง' : 'ส่วนลด', fixedHigh: false, needs: null, enabled: true, mediumText: 'ขาด ฿50', highText: 'ขาด ฿200',
  unavailable: null, level, prevLevel: 'normal', count: 1, total: 30_000, prevCount: 0, prevTotal: 0, review: null,
  items: [{ at: '2026-11-20T10:00:00.000Z', key: 'shift:s1::2026-11-20T10:00:00.000Z', actorId: 'u1', ref: { kind: 'shift', id: 's1' }, text: 'ขาด ฿300', amount: 30_000 }],
  ...extra,
});
const risk = {
  month: '2026-11', prevMonth: '2026-10', summary: { high: 1, medium: 0 }, groups: [{ id: 'cash', title: 'เงินสด' }],
  rules: [rule('cash_short', 'high'), rule('disc', 'normal', { count: 0, total: 0, items: [] })],
  staff: [{ userId: 'u1', name: 'นิด', role: 'staff', shifts: 4, counts: { cash_short: 1 } }],
};

beforeEach(() => {
  role = 'owner';
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: {} });
  get.mockImplementation(async (u: string) => {
    if (u.startsWith('/v1/reports/summary')) return { data: summary };
    if (u.startsWith('/v1/risk/report')) return { data: risk };
    throw new Error(u);
  });
});
afterEach(cleanup);

describe('รายงานแบบการ์ดคำถาม', () => {
  it('ผู้จัดการเห็น 4 การ์ด · ไม่เรียกรายงานความเสี่ยง (ไม่เพิ่มสิทธิ์)', async () => {
    role = 'manager';
    render(<ReportsPage />);
    expect(await screen.findByRole('tab', { name: /ได้เงินเท่าไร/ })).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.queryByRole('tab', { name: /มีอะไรน่าห่วง/ })).toBeNull();
    expect(get.mock.calls.some(([u]) => String(u).startsWith('/v1/risk'))).toBe(false);
  });

  it('เจ้าของ: การ์ดที่ 5 บอกเรื่องสูง · กดเรื่อง → รายการ + เกณฑ์ · ตรวจแล้วส่งรายการที่เห็น · กดตัวเลขพนักงาน = กรองเฉพาะคนนั้น', async () => {
    render(<ReportsPage />);
    fireEvent.click(await screen.findByRole('tab', { name: /มีอะไรน่าห่วง\?.*1 เรื่องสูง/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^สูง\s*ปิดกะยอดไม่ตรง/ }));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByText(/สูง = ขาด ฿200/)).toBeTruthy();
    expect(within(dlg).getByRole('link', { name: 'เปิด ›' }).getAttribute('href')).toBe('/shift');
    fireEvent.click(within(dlg).getByRole('button', { name: 'ตรวจแล้ว' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/v1/risk/reviews', { ruleId: 'cash_short', month: expect.stringMatching(/^\d{4}-\d{2}$/), shown: { 'shift:s1::2026-11-20T10:00:00.000Z': 30_000 } }),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'ปิดกะยอดไม่ตรง ของ นิด 1 รายการ' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'เลิกกรองเฉพาะ นิด' })).toBeTruthy();
  });
});
