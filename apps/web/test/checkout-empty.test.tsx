import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/checkout' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', settings: { maxRentalDays: 15 } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));

const { default: CheckoutPage } = await import('../src/app/(app)/checkout/page');
afterEach(cleanup);

/** ปุ่มหลักของขั้น 1/2 (flow ADR 0002: ยืนยันแล้วไปถ่ายรูปรถ 2/2) */
const NEXT = 'ต่อไป: ถ่ายรูปรถ';
const why = (b: HTMLElement) => document.getElementById(b.getAttribute('aria-describedby')!)!.textContent;

describe('F02 checkout ไม่มีรถว่าง', () => {
  // หน้าตาใหม่ (mock checkout แบบ 2): กระดานรถเต็ม · คันไม่ว่างแสดงจางและกดเลือกไม่ได้ (เดิมซ่อน)
  it('รถคันเดียวเช่าอยู่ → เลือกไม่ได้ (จาง) · มีทางไปดูสัญญาที่เช่าอยู่ · ปุ่มบอกเหตุผล', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') return { data: [{ id: 'a1', code: 'QA-01', state: 'rented', assetTypeId: 't1', status: 'available' }] };
      if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
      return { data: [] };
    });
    render(<CheckoutPage />);
    const link = await screen.findByRole('link', { name: /ดูสัญญาที่เช่าอยู่และเวลาคืน/ });
    expect(link.getAttribute('href')).toBe('/rentals');
    expect(screen.getByText(/ไม่มีรถที่ว่างตอนนี้/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'QA-01 ไม่ว่าง' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /^เลือก QA-01/ })).toBeNull();
    const confirm = screen.getAllByRole('button', { name: NEXT })[0] as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(why(confirm)).toContain('เลือกลูกค้าก่อน');
  });

  it('เลือกลูกค้าและรถแล้วแต่มัดจำพาสปอร์ตยังไม่ครบ → ปุ่มยังกดไม่ได้ และบอกว่าขาดมัดจำ', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') return { data: [{ id: 'a2', code: 'QA-02', state: 'available', typeName: 'Scooter', color: null, pricePerDay: 25000, assetTypeId: 't1' }] };
      if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
      if (url.startsWith('/v1/customers?')) return { data: [{ id: 'c1', fullName: 'Emma Test', hotelRoom: null, checkoutDate: null, doNotRent: false, nationality: null, balance: 0 }] };
      return { data: [] };
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Emma Test/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^เลือก QA-02/ }));
    // Q2-A: คนนอกโรงแรม ค่าเริ่มต้นเป็นจ่ายเลย (ร้านไม่ได้ตั้งมัดจำ = ไม่มัดจำ) · เลือกยึดพาสปอร์ตเอง แล้วกรอกไม่ครบ
    fireEvent.click(screen.getByRole('radio', { name: /ยึดพาสปอร์ต/ }));
    const confirm = screen.getAllByRole('button', { name: NEXT })[0] as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(why(confirm)).toContain('พาสปอร์ต');
  });
});
