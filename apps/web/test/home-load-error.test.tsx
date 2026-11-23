// B1 · FIX-DAY-01 หน้าหลัก: โหลดรถ/สัญญาที่ใช้อยู่ไม่สำเร็จ → แถบเตือน + ลองใหม่ (เดิมเงียบ เห็นเป็นว่าง)
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1', displayName: 'นิด' }, org: { id: 'o1' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));

const { default: HomePage } = await import('../src/app/(app)/page');
const today = { date: '2026-11-22', overdue: [], dueToday: [], unpaidCheckouts: [], activeCount: 0, moneyToday: [] };
afterEach(cleanup);

describe('FIX-DAY-01', () => {
  it('รายการรถโหลดไม่ได้ → แถบเตือน · กดลองใหม่แล้วหาย', async () => {
    const u = userEvent.setup();
    let fail = true;
    get.mockImplementation((path: string) => {
      if (path === '/v1/today') return Promise.resolve({ data: today });
      if (path === '/v1/assets') return fail ? Promise.reject(new ApiError(503, 'http_503')) : Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    render(<HomePage />);
    expect(await screen.findByText(/โหลดรายการรถไม่สำเร็จ/)).toBeTruthy();
    fail = false;
    await u.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    await vi.waitFor(() => expect(screen.queryByText(/โหลดรายการรถไม่สำเร็จ/)).toBeNull());
  });
});
