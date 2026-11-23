// B1 · FIX-DAY-11c ปิดกะ: คำตอบไม่ครบ = ถามผลก่อน (ไม่แดง ไม่ส่งซ้ำเอง) · ปิดแล้วเปิดกะใหม่ได้ทันทีไม่ต้องรีโหลด
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: ShiftPage } = await import('../src/app/(app)/shift/page');

const open = { id: '33333333-3333-4333-8333-333333333333', userId: 'u1', userName: 'นิด', openedAt: '2026-11-22T01:00:00.000Z', openingFloat: 100_000, closedAt: null, expectedCash: 100_000, countedCash: null, difference: null, countedDetail: null, note: null, floatLeft: null, reopenedAt: null, reopenReason: null, lines: [] };
const closed = { ...open, closedAt: '2026-11-22T10:30:00.000Z', countedCash: 100_000, difference: 0, floatLeft: 100_000 };
let current: unknown;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  current = { shift: open, suggestedFloat: 100_000 };
  get.mockImplementation((path: string) => {
    if (path === '/v1/shifts/current') return Promise.resolve({ data: current });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(cleanup);

async function countExact(u: ReturnType<typeof userEvent.setup>) {
  await u.type(await screen.findByLabelText('แบงก์ 1000 จำนวนใบ'), '1');
}

describe('FIX-DAY-11c', () => {
  it('ส่งปิดยอดแล้วคำตอบไม่ครบ → "ไม่แน่ใจว่าปิดกะสำเร็จหรือยัง" + ตรวจผล → ปิดแล้ว = แสดงผลปิดกะ', async () => {
    const u = userEvent.setup();
    render(<ShiftPage />);
    await countExact(u);
    post.mockRejectedValueOnce(new ApiError(200, 'response_incomplete'));
    await u.click(screen.getByRole('button', { name: 'ส่งปิดยอด' }));
    expect(await screen.findByText('ไม่แน่ใจว่าปิดกะสำเร็จหรือยัง')).toBeTruthy();
    expect(document.querySelector('.alert-danger')).toBeNull();
    get.mockImplementation((path: string) => (path === `/v1/shifts/${open.id}` ? Promise.resolve({ data: closed }) : Promise.resolve({ data: { shift: null, suggestedFloat: 100_000 } })));
    await u.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText(/ปิดกะแล้ว/)).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ตรวจผลแล้วยังไม่ปิด → ส่งปิดยอดอีกครั้งได้ · ส่งซ้ำได้ shift_closed = ถือว่าปิดแล้ว แสดงผลจากระบบ', async () => {
    const u = userEvent.setup();
    render(<ShiftPage />);
    await countExact(u);
    post.mockRejectedValueOnce(new ApiError(502, 'http_502'));
    await u.click(screen.getByRole('button', { name: 'ส่งปิดยอด' }));
    await screen.findByText('ไม่แน่ใจว่าปิดกะสำเร็จหรือยัง');
    get.mockImplementation((path: string) => (path === `/v1/shifts/${open.id}` ? Promise.resolve({ data: open }) : Promise.resolve({ data: current })));
    await u.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText(/ยังไม่ปิด/)).toBeTruthy();
    post.mockRejectedValueOnce(new ApiError(409, 'shift_closed'));
    get.mockImplementation((path: string) => (path === `/v1/shifts/${open.id}` ? Promise.resolve({ data: closed }) : Promise.resolve({ data: { shift: null, suggestedFloat: 100_000 } })));
    await u.click(screen.getByRole('button', { name: 'ส่งปิดยอด' }));
    expect(await screen.findByText(/ปิดกะแล้ว/)).toBeTruthy();
    expect(document.querySelector('.alert-danger')).toBeNull();
  });

  it('ปิดกะสำเร็จ → เห็นปุ่มเปิดกะใหม่ทันที (ไม่ต้องรีโหลด)', async () => {
    const u = userEvent.setup();
    render(<ShiftPage />);
    await countExact(u);
    post.mockImplementationOnce(() => {
      current = { shift: null, suggestedFloat: 100_000 };
      return Promise.resolve({ data: closed });
    });
    await u.click(screen.getByRole('button', { name: 'ส่งปิดยอด' }));
    expect(await screen.findByText(/ปิดกะแล้ว/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'เปิดกะ' })).toBeTruthy());
  });
});
