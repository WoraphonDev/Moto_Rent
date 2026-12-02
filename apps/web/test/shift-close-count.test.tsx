// ปิดยอดแบบ 2 (หน้าตาใหม่ช่วง 3): นับก่อน · ปุ่ม +/− ต่อแบงก์ · แถบล่างบอก นับได้/ควรมี/ต่าง ทันที · ไม่ตรง = ต้องใส่เหตุผล
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: ShiftPage } = await import('../src/app/(app)/shift/page');

const open = { id: '33333333-3333-4333-8333-333333333333', userId: 'u1', userName: 'นิด', openedAt: '2026-11-22T01:00:00.000Z', openingFloat: 100_000, closedAt: null, expectedCash: 150_000, countedCash: null, difference: null, countedDetail: null, note: null, floatLeft: null, reopenedAt: null, reopenReason: null, lines: [] };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation((path: string) => (path === '/v1/shifts/current' ? Promise.resolve({ data: { shift: open, suggestedFloat: 100_000 } }) : Promise.reject(new Error(path))));
});
afterEach(cleanup);

describe('ปิดยอดแบบนับก่อน', () => {
  it('กด + − แล้วยอดต่างเปลี่ยนทันที · ตรงแล้วไม่ต้องใส่เหตุผล', async () => {
    const u = userEvent.setup();
    render(<ShiftPage />);
    await u.click(await screen.findByRole('button', { name: 'เพิ่มแบงก์ 1000' }));
    expect((screen.getByLabelText('แบงก์ 1000 จำนวนใบ') as HTMLInputElement).value).toBe('1');
    expect(screen.getByRole('status').textContent).toContain('ขาด');
    expect(screen.getByText(/ต้องเลือกเมื่อยอดไม่ตรง/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ส่งปิดยอด' }) as HTMLButtonElement).disabled).toBe(true);
    await u.click(screen.getByRole('button', { name: 'เพิ่มแบงก์ 500' }));
    expect(screen.getByRole('status').textContent).toContain('ตรง');
    expect(screen.queryByText(/ต้องกรอกเมื่อยอดไม่ตรง/)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'ลดแบงก์ 500' }));
    await u.click(screen.getByRole('button', { name: 'ลดแบงก์ 500' }));
    expect((screen.getByLabelText('แบงก์ 500 จำนวนใบ') as HTMLInputElement).value).toBe('0');
  });

  it('รายการ "ควรมีในลิ้นชัก" เป็นแถวเดียวใต้การนับ · กดแล้วเปิด popup (เจ้าของ 27 พ.ย.)', async () => {
    render(<ShiftPage />);
    const row = await screen.findByRole('button', { name: /ควรมีในลิ้นชัก/ });
    expect(row.getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(row);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
