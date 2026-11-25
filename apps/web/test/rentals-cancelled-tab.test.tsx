// B1 · FIX-DAY-04 รายการสัญญามีแท็บ "ยกเลิก" (API รองรับ status=cancelled อยู่แล้ว)
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
vi.mock('next/navigation', () => ({ usePathname: () => '/rentals', useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
// หน้าตาใหม่: รายการสัญญาเป็นคอลัมน์ซ้ายของหน้าสัญญา (layout) ใช้คอมโพเนนต์ RentalsList
const { RentalsList: RentalsPage } = await import('../src/app/(app)/rentals/rentals-list');
afterEach(cleanup);

describe('FIX-DAY-04', () => {
  it('กดแท็บยกเลิก → เรียก status=cancelled · แสดงป้ายยกเลิก', async () => {
    get.mockImplementation(async (url: string) =>
      url === '/v1/rentals?status=cancelled'
        ? { data: [{ id: 'r1', status: 'cancelled', startAt: '2026-11-22T02:15:00.000Z', dueAt: '2026-11-23T02:15:00.000Z', returnedAt: null, customerName: 'Lukas Weber', hotelRoom: null, overdue: false, items: [{ label: 'A-02' }] }] }
        : { data: [] },
    );
    render(<RentalsPage />);
    fireEvent.click(await screen.findByRole('radio', { name: 'ยกเลิก' }).catch(() => screen.getByRole('button', { name: 'ยกเลิก' })));
    expect(await screen.findByText('Lukas Weber')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/v1/rentals?status=cancelled');
    expect(screen.getByText(/ยกเลิก · เริ่ม/)).toBeTruthy();
  });
});
