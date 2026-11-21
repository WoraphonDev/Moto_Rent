import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/checkout' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', settings: { maxRentalDays: 15 } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));

const { default: CheckoutPage } = await import('../src/app/(app)/checkout/page');
afterEach(cleanup);

describe('F02 checkout ไม่มีรถว่าง', () => {
  it('รถคันเดียวเช่าอยู่ → ไม่ขึ้นเป็นตัวเลือก · มีทางไปดูสัญญาที่เช่าอยู่ · ปุ่มบอกเหตุผล', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') return { data: [{ id: 'a1', code: 'QA-01', state: 'rented', assetTypeId: 't1', status: 'available' }] };
      if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
      return { data: [] };
    });
    render(<CheckoutPage />);
    const link = await screen.findByRole('link', { name: /ดูสัญญาที่เช่าอยู่และเวลาคืน/ });
    expect(link.getAttribute('href')).toBe('/rentals');
    expect(screen.getByText(/ไม่มีรถที่ว่างตอนนี้/)).toBeTruthy();
    expect(screen.queryByText('QA-01')).toBeNull();
    const confirm = screen.getAllByRole('button', { name: 'ยืนยันปล่อยเช่า' })[0] as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(document.getElementById(confirm.getAttribute('aria-describedby')!)!.textContent).toContain('เลือกลูกค้าก่อน');
  });
});
