// B1b · Q2-A ค่าเริ่มต้นจ่าย/มัดจำ · หน้าตาใหม่ ช่วง 2a/3: ตัดสินจาก "พักที่พักคู่ค้า" แทน "มีเลขห้อง" (เจ้าของอนุมัติ 25 พ.ย. 2569)
// จ่ายภายหลังต้องเลือกเหตุผล (ช่วง 2b) · ที่พักและเหตุผลส่งไปกับสัญญา
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closed, pick, valueOf } from './pick';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/checkout' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { displayName: 'นิด' }, settings: { maxRentalDays: 15, depositNonGuest: 100_000 } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: CheckoutPage } = await import('../src/app/(app)/checkout/page');

const customers = [
  { id: 'g1', fullName: 'Ken Tanaka', hotelRoom: '305', checkoutDate: null, doNotRent: false, nationality: null, balance: 0, kind: 'foreign', kindConfirmed: true },
  { id: 'w1', fullName: 'Lukas Weber', hotelRoom: null, checkoutDate: null, doNotRent: false, nationality: null, balance: 0, kind: 'foreign', kindConfirmed: true },
  { id: 't1', fullName: 'สมชาย ใจดี', hotelRoom: null, checkoutDate: null, doNotRent: false, nationality: 'Thai', balance: 0, kind: 'thai', kindConfirmed: true },
];
const stays = [
  { id: 's1', name: 'Sairee Cottage', payLater: true, noDeposit: true, active: true, sortOrder: 0 },
  { id: 's2', name: 'Koh Tao Hillside', payLater: false, noDeposit: false, active: true, sortOrder: 1 },
];
const reasons = [
  { id: 'r1', label: 'แขกที่พักคู่ค้า · จ่ายตอนเช็คเอาท์', sortOrder: 1, hidden: false, partnerDefault: true },
  { id: 'r2', label: 'ลูกค้าประจำ', sortOrder: 2, hidden: false, partnerDefault: false },
];
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/assets') return { data: [{ id: 'a2', code: 'QA-02', state: 'available', status: 'available', typeName: 'Scooter', color: null, pricePerDay: 25000, assetTypeId: 't1' }] };
    if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, variants: [] }] };
    if (url === '/v1/accommodations') return { data: stays };
    if (url === '/v1/pay-later-reasons') return { data: reasons };
    if (url.startsWith('/v1/customers?')) return { data: customers };
    return { data: [] };
  });
});
afterEach(cleanup);

const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLInputElement;
const select = (label: RegExp) => screen.getByLabelText(label);

describe('Q2-A · ค่าเริ่มต้นจากที่พักคู่ค้า', () => {
  it('พักที่พักคู่ค้า (จ่ายภายหลัง + ไม่มัดจำ): ค่าเริ่มต้นจ่ายภายหลัง + ไม่มัดจำ + เหตุผล "แขกที่พักคู่ค้า" · ไม่ใช่รายการเสี่ยง', async () => {
    post.mockResolvedValue({ data: { id: 'r1', billId: 'b1', items: [] } });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Ken Tanaka/ }, { timeout: 5_000 }));
    fireEvent.click(await screen.findByRole('combobox', { name: /^ที่พัก/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Sairee Cottage/ }));
    await closed();
    await waitFor(() => expect(radio(/จ่ายภายหลัง/).checked).toBe(true));
    expect(radio(/ไม่มีมัดจำ/).checked).toBe(true);
    expect(screen.getByText('ค่าเริ่มต้น · ที่พักคู่ค้า ไม่ต้องมัดจำ')).toBeTruthy();
    expect(valueOf(select(/เหตุผลจ่ายภายหลัง/))).toBe('r1');
    expect(screen.queryByText(/ไม่ใช่ที่พักคู่ค้า<\/b>/)).toBeNull();
    expect(screen.queryByText('จ่ายภายหลัง · ไม่มัดจำ · ไม่ใช่ที่พักคู่ค้า')).toBeNull();
    // ห้องเดิมของลูกค้าเติมให้ (แก้ได้)
    expect((screen.getByLabelText(/^ห้อง$/) as HTMLInputElement).value).toBe('305');
    fireEvent.click(await screen.findByRole('button', { name: /^เลือก QA-02/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'ต่อไป: ถ่ายรูปรถ' })[0]!);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ paymentMode: 'at_checkout', depositMethod: 'none', payLaterReasonId: 'r1', stay: { accommodationId: 's1', room: '305' } });
  });

  it('ไม่ใช่คู่ค้า (มีเลขห้องก็ไม่นับ): จ่ายเลย + มัดจำเงินสดตามร้าน · เปลี่ยนเป็นจ่ายภายหลัง+ไม่มัดจำ → เตือน · ต้องเลือกเหตุผลก่อน', async () => {
    post.mockResolvedValue({ data: { id: 'r1', billId: 'b1', items: [] } });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Ken Tanaka/ }, { timeout: 5_000 }));
    await waitFor(() => expect(radio(/จ่ายเลย/).checked).toBe(true));
    expect(radio(/^เงินสด/).checked).toBe(true);
    expect((screen.getByLabelText(/ยอดมัดจำ/) as HTMLInputElement).value).toBe('1000');
    fireEvent.click(radio(/จ่ายภายหลัง/));
    fireEvent.click(radio(/ไม่มีมัดจำ/));
    expect(await screen.findByText('จ่ายภายหลัง · ไม่มัดจำ · ไม่ใช่ที่พักคู่ค้า')).toBeTruthy();
    expect(screen.getAllByText('เปลี่ยนจากค่าเริ่มต้น')).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: /^เลือก QA-02/ }));
    const next = screen.getAllByRole('button', { name: 'ต่อไป: ถ่ายรูปรถ' })[0] as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(document.getElementById(next.getAttribute('aria-describedby')!)!.textContent).toContain('เหตุผลจ่ายภายหลัง');
    await pick(select(/เหตุผลจ่ายภายหลัง/), 'อื่นๆ (กรอกเอง)');
    fireEvent.change(screen.getByLabelText(/^เหตุผล$/), { target: { value: 'รอโอนพรุ่งนี้' } });
    fireEvent.click(next);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ paymentMode: 'at_checkout', depositMethod: 'none', payLaterReasonText: 'รอโอนพรุ่งนี้', termsReason: 'รอโอนพรุ่งนี้' });
  });

  it('คนไทย: ไม่มีตัวเลือกยึดพาสปอร์ต (ไม่ยึดบัตรประชาชน)', async () => {
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByRole('button', { name: /สมชาย ใจดี/ }, { timeout: 5_000 }));
    await waitFor(() => expect(radio(/^เงินสด/)).toBeTruthy());
    expect(screen.queryByRole('radio', { name: /ยึดพาสปอร์ต/ })).toBeNull();
    expect(screen.getByText(/ไม่ยึดบัตรประชาชน/)).toBeTruthy();
  });
});
