// B1 · FIX-DAY-02a ปล่อยเช่า: คำตอบไม่ครบ = "ไม่แน่ใจ · ตรวจผล" (ไม่ใช่ข้อความแดง) · ตรวจด้วยเลขสัญญาเดิม
// FIX-DAY-02b ร้านไม่ได้ตั้งเพดานวันเช่า = ใช้เพดานของ server (365) ไม่ใช่ 15
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
const push = vi.fn();
let maxRentalDays: number | null = 15;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/checkout' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', settings: { maxRentalDays } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: CheckoutPage } = await import('../src/app/(app)/checkout/page');
const NEXT = 'ต่อไป: ถ่ายรูปรถ';
// เครื่องที่รับโหลด (dev server รันอยู่) การกรอกทั้งหน้าใช้เวลาเกิน 1 วิ · ขยายเวลารอ
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  push.mockReset();
  maxRentalDays = 15;
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/assets') return { data: [{ id: 'a2', code: 'C-03', state: 'available', typeName: 'Click', color: null, pricePerDay: 25000, assetTypeId: 't1' }] };
    if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Click', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
    if (url.startsWith('/v1/customers?')) return { data: [{ id: 'c1', fullName: 'Emma Schmidt', hotelRoom: '204', checkoutDate: null, doNotRent: false, nationality: null, balance: 0 }] };
    return { data: [] };
  });
});
afterEach(cleanup);

async function fill() {
  render(<CheckoutPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Emma Schmidt/ }, { timeout: 5000 }));
  fireEvent.click(await screen.findByRole('button', { name: /^เลือก C-03/ }, { timeout: 5000 }));
  fireEvent.click(screen.getByRole('radio', { name: /ไม่มีมัดจำ/ }));
}

describe('FIX-DAY-02a', () => {
  it('คำตอบไม่ครบ → ไม่แน่ใจ + ตรวจผล · ตรวจเจอ (GET เลขเดิม) → ไปหน้าถ่ายรูปของสัญญานั้น', async () => {
    await fill();
    post.mockRejectedValueOnce(new ApiError(201, 'response_incomplete'));
    fireEvent.click(screen.getAllByRole('button', { name: NEXT })[0]!);
    expect(await screen.findByText('ไม่แน่ใจว่าบันทึกสัญญาแล้วหรือยัง', {}, { timeout: 5000 })).toBeTruthy();
    expect(document.querySelector('.alert-danger')).toBeNull();
    const id = (post.mock.calls[0]![1] as { id: string }).id;
    get.mockImplementationOnce(async (url: string) => {
      expect(url).toBe(`/v1/rentals/${id}`);
      return { data: { id, billId: 'b1' } };
    });
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/rentals/${id}/release`), { timeout: 5000 });
  });

  it('ตรวจแล้ว 404 → บอกว่ายังไม่ถึง · กดต่อไปอีกครั้งใช้เลขสัญญาเดิม', async () => {
    await fill();
    post.mockRejectedValueOnce(new ApiError(502, 'http_502'));
    fireEvent.click(screen.getAllByRole('button', { name: NEXT })[0]!);
    await screen.findByText('ไม่แน่ใจว่าบันทึกสัญญาแล้วหรือยัง', {}, { timeout: 5000 });
    get.mockRejectedValueOnce(new ApiError(404, 'not_found'));
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText(/ยังไม่ถึงระบบ/, {}, { timeout: 5000 })).toBeTruthy();
    post.mockResolvedValueOnce({ data: { id: 'x', billId: 'b1' } });
    fireEvent.click(screen.getAllByRole('button', { name: NEXT })[0]!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect((post.mock.calls[1]![1] as { id: string }).id).toBe((post.mock.calls[0]![1] as { id: string }).id);
  });
});

describe('FIX-DAY-02b', () => {
  it('ร้านไม่ได้ตั้งเพดาน → เลือกเกิน 15 วันได้', async () => {
    maxRentalDays = null;
    await fill();
    const plus = screen.getAllByRole('button', { name: /เพิ่ม/ })[0]!;
    for (let i = 0; i < 20; i++) fireEvent.click(plus);
    expect(screen.getAllByText(/21 วัน/).length).toBeGreaterThan(0);
  });
});
