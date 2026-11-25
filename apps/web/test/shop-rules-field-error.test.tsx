// P02 A3 · ตั้ง "คิดครึ่งวันถึง" สั้นกว่า "ผ่อนผัน" → แจ้งตรงช่อง (mock NRulesFieldError ที่ Zo อนุมัติ 2026-11-23)
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const patch = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a), post: vi.fn() } }));

// ช่วง 5: กฎเวลาอยู่หน้า "กฎเช่าและเงิน" (/settings/rules) แยกจากข้อมูลร้าน
const { default: ShopSettingsPage } = await import('../src/app/(app)/settings/rules/page');

const settings = {
  orgId: 'o1',
  lateGraceMinutes: 30,
  lateHalfDayUntilMinutes: 240,
  maxRentalDays: 15,
  depositNonGuest: null,
  staffDiscountCap: 10_000,
  docRetentionDays: 90,
  idleLockMinutes: 15,
  publicBookingEnabled: false,
  contactWhatsapp: null,
  contactPhone: null,
};

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  get.mockResolvedValue({ data: { settings, org: { id: 'o1', name: 'ร้านทดลอง', slug: 'qa', timezone: 'Asia/Bangkok', currency: 'THB' }, staff: [] } });
  patch.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

async function rulesForm() {
  const grace = await screen.findByLabelText('ผ่อนผัน (นาที)');
  const half = screen.getByLabelText('คิดครึ่งวันถึง (นาที)');
  return { grace: grace as HTMLInputElement, half: half as HTMLInputElement, form: grace.closest('form')! };
}

describe('A3 · กฎเวลา: ครึ่งวันสั้นกว่าผ่อนผัน', () => {
  it('แจ้งใต้ช่อง "คิดครึ่งวันถึง" + aria-invalid + โฟกัสช่องนั้น · ไม่มีกล่องแดงท้ายฟอร์ม · ไม่ส่งไปบันทึก', async () => {
    render(<ShopSettingsPage />);
    const { grace, half, form } = await rulesForm();
    fireEvent.change(grace, { target: { value: '90' } });
    fireEvent.change(half, { target: { value: '60' } });
    fireEvent.submit(form);

    expect(half.getAttribute('aria-invalid')).toBe('true');
    const errId = half.getAttribute('aria-describedby');
    expect(errId).toBeTruthy();
    expect(document.getElementById(errId!)?.textContent).toBe('ต้องไม่น้อยกว่าช่องผ่อนผัน (90 นาที)');
    expect(half.parentElement?.contains(document.getElementById(errId!))).toBe(true);
    expect(grace.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(half);
    expect(form.querySelector('.alert')).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([
    { field: 'half' as const, value: '240', saved: { lateGraceMinutes: 90, lateHalfDayUntilMinutes: 240, maxRentalDays: 15 } },
    { field: 'grace' as const, value: '30', saved: { lateGraceMinutes: 30, lateHalfDayUntilMinutes: 60, maxRentalDays: 15 } },
  ])('แก้ช่อง $field → ข้อความใต้ช่องหาย (ข้อความ + aria-invalid + aria-describedby) · ค่าถูกแล้วบันทึกตามเดิม', async ({ field, value, saved }) => {
    render(<ShopSettingsPage />);
    const inputs = await rulesForm();
    const { grace, half, form } = inputs;
    fireEvent.change(grace, { target: { value: '90' } });
    fireEvent.change(half, { target: { value: '60' } });
    fireEvent.submit(form);
    expect(half.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(inputs[field], { target: { value } });
    expect(half.getAttribute('aria-invalid')).toBeNull();
    expect(half.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText(/ต้องไม่น้อยกว่าช่องผ่อนผัน/)).toBeNull();

    fireEvent.submit(form);
    await vi.waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', saved));
  });

  it('ครึ่งวันเท่ากับผ่อนผันยังบันทึกได้ (กฎเดิมไม่เปลี่ยน)', async () => {
    render(<ShopSettingsPage />);
    const { grace, half, form } = await rulesForm();
    fireEvent.change(grace, { target: { value: '60' } });
    fireEvent.change(half, { target: { value: '60' } });
    fireEvent.submit(form);
    await vi.waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', { lateGraceMinutes: 60, lateHalfDayUntilMinutes: 60, maxRentalDays: 15 }));
    expect(half.getAttribute('aria-invalid')).toBeNull();
  });
});
