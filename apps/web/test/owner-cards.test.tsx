// ภาพรวมร้าน รอบ 3 (หน้าตาใหม่ช่วง 4): ต้องดูวันนี้ [ด่วน] ก่อน [ควรรู้] · 4 การ์ด ตัวเลขใหญ่ = ผลรวมของแถว · popup ‹ › ข้ามการ์ด
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { default: OwnerPage } = await import('../src/app/(app)/owner/page');

const T = '2026-11-22T03:00:00.000Z';
const ch = (method: string, total: number, count: number) => ({ method, total, count });
const now = {
  date: '2026-11-22',
  out: [
    { id: 'r1', customer: 'Emma', codes: 'C-03, C-04', dueAt: '2026-11-25T02:15:00.000Z', releasedAt: T, overdue: false, depositMethod: 'none', drawerSlot: null },
    { id: 'r2', customer: 'Noah', codes: 'C-05', dueAt: '2026-11-21T02:15:00.000Z', releasedAt: T, overdue: true, depositMethod: 'none', drawerSlot: null },
  ],
  overdueCount: 1,
  passports: [],
  cashDepositsHeld: { total: 0, count: 0, rows: [] },
  openShifts: [],
  expectedCashNow: 0,
  mismatches: [],
  cancellationsToday: [],
  unreleased: [{ rentalId: 'r9', customer: 'Lea', createdAt: T, by: 'นิด' }],
  fleet: { morning: null, evening: { id: 'f2', done: true, missing: ['C-07'] }, morningOverdue: false },
  releasedToday: 3,
  incomeToday: {
    total: 950_000,
    channels: [ch('cash', 500_000, 2), ch('promptpay', 220_000, 3), ch('transfer', 230_000, 1), ch('card', 0, 0)],
    rows: [
      { kind: 'payment', id: 'p1', at: T, method: 'promptpay', amount: 100_000, billId: 'b1', customer: 'Emma', by: 'นิด' },
      { kind: 'payment', id: 'p2', at: T, method: 'promptpay', amount: 70_000, billId: 'b2', customer: 'Noah', by: 'นิด' },
      { kind: 'payment', id: 'p3', at: T, method: 'promptpay', amount: 50_000, billId: 'b3', customer: 'Lea', by: 'ฝน' },
      { kind: 'payment', id: 'p4', at: T, method: 'cash', amount: 500_000, billId: 'b4', customer: 'Mia', by: 'ฝน' },
      { kind: 'payment', id: 'p5', at: T, method: 'transfer', amount: 230_000, billId: 'b5', customer: 'Ola', by: 'ฝน' },
    ],
  },
};

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/now') return { data: now };
    if (url === '/v1/auth/2fa') return { data: { enabled: true } };
    if (url === '/v1/assets') return { data: [] };
    return new Promise(() => {});
  });
});
afterEach(cleanup);

describe('ภาพรวมร้าน รอบ 3', () => {
  it('ต้องดูวันนี้: [ด่วน] อยู่บนสุดก่อน [ควรรู้]', async () => {
    render(<OwnerPage />);
    const list = (await screen.findByRole('heading', { name: 'ต้องดูวันนี้' })).closest('section')!;
    const items = within(list).getAllByRole('listitem');
    expect(items[0]!.textContent).toMatch(/^ด่วน.*นับรถเย็นไม่เจอ 1 คัน/);
    expect(items[1]!.textContent).toMatch(/^ควรรู้.*ยังไม่กดปล่อยรถ/);
  });

  it('การ์ดรถ: ตัวเลขใหญ่ = ยังไม่ถึงกำหนด + เลยกำหนด (นับเป็นคัน)', async () => {
    render(<OwnerPage />);
    expect(await screen.findByRole('button', { name: 'รถออกตอนนี้ 3 คัน' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /ยังไม่ถึงกำหนดคืน 2 คัน/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /เลยกำหนดคืน 1 คัน/ })).toBeTruthy();
  });

  it('เงินเข้า: กด PromptPay → 3 รายการ รวม = ยอดบนการ์ด · › ไปช่องทางถัดไป · ท้ายกลุ่ม = ถัดไป: เงินสดในลิ้นชัก', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /PromptPay.*฿2,200/ }));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getAllByRole('link')).toHaveLength(3);
    expect(within(dlg).getByText('รวม PromptPay').closest('tr')!.textContent).toContain('฿2,200');
    // บัตรวันนี้ 0 รายการ = ไม่มีแถวบนการ์ดและไม่อยู่ในลำดับ ‹ › (เจ้าของ 27 พ.ย.: ของที่ไม่ได้ใช้ไม่ต้องแสดง)
    expect(within(dlg).getByText(/เงินเข้าวันนี้ · 3 จาก 4/)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'เรื่องถัดไป' }));
    expect(within(screen.getByRole('dialog')).getByText('รวม โอน').closest('tr')!.textContent).toContain('฿2,300');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'ถัดไป: เงินสดในลิ้นชัก' })).toBeTruthy();
  });
});
