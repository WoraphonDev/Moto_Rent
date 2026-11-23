// B1b · Q2-A DAY-02 ค่าเริ่มต้นจ่าย/มัดจำตามประเภทลูกค้า (mock V2DAY02Deposit · อนุมัติ 2026-11-23)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/checkout' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { displayName: 'นิด' }, settings: { maxRentalDays: 15, depositNonGuest: 100_000 } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: CheckoutPage } = await import('../src/app/(app)/checkout/page');

const customers = [
  { id: 'g1', fullName: 'Ken Tanaka', hotelRoom: '305', checkoutDate: null, doNotRent: false, nationality: null, balance: 0 },
  { id: 'w1', fullName: 'Lukas Weber', hotelRoom: null, checkoutDate: null, doNotRent: false, nationality: null, balance: 0 },
];
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/assets') return { data: [{ id: 'a2', code: 'QA-02', state: 'available', typeName: 'Scooter', color: null, pricePerDay: 25000, assetTypeId: 't1' }] };
    if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
    if (url.startsWith('/v1/customers?')) return { data: customers };
    return { data: [] };
  });
});
afterEach(cleanup);

const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLInputElement;

describe('Q2-A', () => {
  it('แขกโรงแรม: จ่ายตอนเช็คเอาท์ + ไม่มัดจำ (ค่าเริ่มต้น)', async () => {
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Ken Tanaka/ }, { timeout: 5_000 }));
    await waitFor(() => expect(radio(/จ่ายตอนเช็คเอาท์/).checked).toBe(true));
    expect(radio(/ไม่มีมัดจำ/).checked).toBe(true);
    expect(screen.getByText('ค่าเริ่มต้น · แขกโรงแรม ไม่มัดจำ')).toBeTruthy();
    expect(screen.queryByText(/คนนอกโรงแรม · ไม่มัดจำ · จ่ายทีหลัง/)).toBeNull();
  });

  it('คนนอก: จ่ายเลย + มัดจำเงินสด 1,000 ตามร้าน · เปลี่ยนเป็นไม่มัดจำ+จ่ายทีหลัง → เตือน + เหตุผลส่งไปด้วย', async () => {
    post.mockResolvedValue({ data: { id: 'r1', billId: 'b1', items: [] } });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Lukas Weber/ }, { timeout: 5_000 }));
    await waitFor(() => expect(radio(/จ่ายเลย/).checked).toBe(true));
    expect(radio(/^เงินสด/).checked).toBe(true);
    expect((screen.getByLabelText(/ยอดมัดจำ/) as HTMLInputElement).value).toBe('1000');
    fireEvent.click(radio(/จ่ายตอนเช็คเอาท์/));
    fireEvent.click(radio(/ไม่มีมัดจำ/));
    expect(await screen.findByText(/คนนอกโรงแรม · ไม่มัดจำ · จ่ายทีหลัง/)).toBeTruthy();
    expect(screen.getAllByText('เปลี่ยนจากค่าเริ่มต้น')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(/เหตุผล \(ไม่บังคับ\)/), { target: { value: 'ลูกค้าประจำ' } });
    fireEvent.click(await screen.findByRole('button', { name: /^เลือก QA-02/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'ต่อไป: ถ่ายรูปรถ' })[0]!);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ paymentMode: 'at_checkout', depositMethod: 'none', termsReason: 'ลูกค้าประจำ' });
  });
});
