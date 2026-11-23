// B1 · FIX-SHELL: API ล่ม/เน็ตไม่มีตอนเปิดแอป → บอกว่าเชื่อมต่อระบบไม่ได้ + ลองใหม่ + รายการในเครื่องยังอยู่ (เดิม skeleton ค้างตลอด)
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), usePathname: () => '/' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn().mockResolvedValue({ data: {} }), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({
  ...(await orig<object>()),
  listQueued: () => Promise.resolve([{ id: 'q1', path: '/v1/bills/x/payments', body: {}, label: 'รับเงิน', createdAt: 0, attempts: 0 }]),
}));

const { Shell } = await import('../src/components/shell');

beforeEach(() => {
  get.mockReset();
  replace.mockReset();
});
afterEach(cleanup);

describe('FIX-SHELL', () => {
  it('API ตอบ 502 → หน้าจอเชื่อมต่อไม่ได้ + จำนวนรายการรอส่ง · ไม่พาไปหน้าเข้าระบบ', async () => {
    get.mockRejectedValue(new ApiError(502, 'http_502'));
    render(<Shell>เนื้อหา</Shell>);
    expect(await screen.findByText('เชื่อมต่อระบบไม่ได้')).toBeTruthy();
    expect(screen.getByText(/รายการที่ทำไว้ในเครื่องยังอยู่ · รอส่ง 1 รายการ \(รับเงิน 1\)/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('กดลองใหม่ → โหลดสำเร็จแล้วเข้าแอปตามปกติ', async () => {
    const u = userEvent.setup();
    get.mockRejectedValueOnce(new ApiError(0, 'network_error'));
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เชื่อมต่อระบบไม่ได้');
    get.mockResolvedValueOnce({
      data: { user: { id: 'u1', displayName: 'นิด' }, org: { id: 'o1', name: 'ร้านตัวอย่าง' }, role: 'staff', settings: { idleLockMinutes: 15 } },
    });
    await u.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByText('เนื้อหา')).toBeTruthy();
  });

  it('401 → ไปหน้าเข้าระบบเหมือนเดิม', async () => {
    get.mockRejectedValue(new ApiError(401, 'unauthorized'));
    render(<Shell>เนื้อหา</Shell>);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login?next=%2F'));
  });
});
