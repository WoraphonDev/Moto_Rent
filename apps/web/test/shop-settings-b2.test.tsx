// B2 · SET-02 กฎและข้อมูลร้าน: ความปลอดภัยแจ้งตรงช่อง (02a) · บันทึกได้บางส่วนบอกชัด + กำลังบันทึก (02b)
// ตัวอย่างค่าปรับใช้ราคาประเภทแรกของร้าน (02c) · หน้าจองออนไลน์เปิด/ปิดได้ใน popup (02d) · เปลี่ยนเขตเวลาต้องยืนยัน (02e)
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const patch = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a), post: vi.fn() } }));
// ช่วง 5: หน้าเดิมแยกเป็น ข้อมูลร้าน (/settings/shop) · กฎเช่าและเงิน (/settings/rules) · เอกสารและความปลอดภัย (/settings/security)
const { default: ShopSettingsPage } = await import('../src/app/(app)/settings/shop/page');
const { default: RulesSettingsPage } = await import('../src/app/(app)/settings/rules/page');
const { default: SecuritySettingsPage } = await import('../src/app/(app)/settings/security/page');

const settings = (over: Record<string, unknown> = {}) => ({
  orgId: 'o1', lateGraceMinutes: 30, lateHalfDayUntilMinutes: 240, maxRentalDays: 15, depositNonGuest: null, staffDiscountCap: 10_000,
  docRetentionDays: 90, idleLockMinutes: 15, publicBookingEnabled: false, contactWhatsapp: null, contactPhone: null, ...over,
});
let s = settings();
beforeEach(() => {
  s = settings();
  get.mockReset();
  patch.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/asset-types') return { data: [{ id: 't1', name: 'ATV', pricePerDay: 70_000 }] };
    return { data: { settings: s, org: { id: 'o1', name: 'ร้านตัวอย่าง', slug: 'sairee', timezone: 'Asia/Bangkok', currency: 'THB' }, staff: [] } };
  });
  patch.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('SET-02', () => {
  it('02a เก็บเอกสาร 0 วัน / ล็อกจอ 500 นาที → แจ้งตรงช่อง · ไม่บันทึก', async () => {
    render(<SecuritySettingsPage />);
    const ret = (await screen.findByLabelText(/ลบรูปเอกสารหลังคืนรถ/)) as HTMLInputElement;
    const idle = screen.getByLabelText(/ล็อกหน้าจอเมื่อไม่ได้แตะ/) as HTMLInputElement;
    fireEvent.change(ret, { target: { value: '0' } });
    fireEvent.change(idle, { target: { value: '500' } });
    fireEvent.submit(ret.closest('form')!);
    expect(ret.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(ret.getAttribute('aria-describedby')!)!.textContent).toBe('ใส่ 1–3650 วัน');
    expect(document.getElementById(idle.getAttribute('aria-describedby')!)!.textContent).toBe('ใส่ 1–240 นาที');
    expect(patch).not.toHaveBeenCalled();
  });

  it('02b ข้อมูลร้าน: ชื่อบันทึกแล้วแต่เบอร์ล้ม → บอกว่าบันทึกได้บางส่วน', async () => {
    render(<ShopSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ WhatsApp ร้าน' }));
    const wa = (await screen.findByLabelText('WhatsApp ร้าน')) as HTMLInputElement;
    // ช่วง 5: บันทึกเฉพาะส่วนที่แก้ · แก้ทั้งชื่อร้านและเบอร์ = สองคำสั่ง
    fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: 'ร้านตัวอย่างใหม่' } });
    fireEvent.change(wa, { target: { value: '+66812345678' } });
    patch.mockImplementation(async (url: string) => {
      if (url === '/v1/settings') throw new ApiError(0, 'network_error');
      return { data: {} };
    });
    fireEvent.submit(wa.closest('form')!);
    expect(await screen.findByText(/บันทึกได้บางส่วน/)).toBeTruthy();
    expect(screen.getByText(/ชื่อร้านและเขตเวลาบันทึกแล้ว · เวลาเปิดร้าน\/ช่องทางติดต่อยังไม่ได้บันทึก/)).toBeTruthy();
  });

  it('02b ระหว่างบันทึก ปุ่มเป็น "กำลังบันทึก…" และกดซ้ำไม่ได้', async () => {
    let done!: () => void;
    patch.mockImplementation(() => new Promise((r) => (done = () => r({ data: {} }))));
    render(<SecuritySettingsPage />);
    const ret = (await screen.findByLabelText(/ลบรูปเอกสารหลังคืนรถ/)) as HTMLInputElement;
    fireEvent.submit(ret.closest('form')!);
    const btn = (await screen.findByRole('button', { name: 'กำลังบันทึก…' })) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    done();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'กำลังบันทึก…' })).toBeNull());
  });

  it('02c ตัวอย่างค่าปรับใช้ราคาประเภทแรกของร้าน', async () => {
    render(<RulesSettingsPage />);
    expect(await screen.findByText('ตัวอย่าง (ATV ฿700/วัน)')).toBeTruthy();
  });

  it('02d หน้าจองออนไลน์ = แถวเดียวพร้อมสถานะ · กดแล้วเปิด popup มีสวิตช์เปิด/ปิด · ไม่มีข้อความ "ยังไม่เปิด" / Marketplace', async () => {
    render(<ShopSettingsPage />);
    const row = await screen.findByRole('button', { name: /^หน้าจองออนไลน์/ });
    expect(row.textContent).toContain('ปิด');
    expect(screen.queryByText(/ยังไม่เปิด|Marketplace/)).toBeNull();
    fireEvent.click(row);
    const sw = within(screen.getByRole('dialog')).getByRole('switch') as HTMLInputElement;
    expect(sw.checked).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', { publicBookingEnabled: true }));
  });

  it('02d ร้านที่เปิดหน้าจองอยู่ → สถานะ "เปิดอยู่" · ปิดได้', async () => {
    s = settings({ publicBookingEnabled: true });
    render(<ShopSettingsPage />);
    const row = await screen.findByRole('button', { name: /^หน้าจองออนไลน์/ });
    expect(row.textContent).toContain('เปิดอยู่');
    fireEvent.click(row);
    const sw = within(screen.getByRole('dialog')).getByRole('switch') as HTMLInputElement;
    expect(sw.checked).toBe(true);
  });

  it('02e เปลี่ยนเขตเวลา → ต้องยืนยันก่อน · ยกเลิกแล้วไม่บันทึก · ยืนยันแล้วบันทึก', async () => {
    render(<ShopSettingsPage />);
    const tz = (await screen.findByLabelText(/เขตเวลา/)) as HTMLSelectElement;
    fireEvent.change(tz, { target: { value: 'Asia/Yangon' } });
    fireEvent.submit(tz.closest('form')!);
    expect(await screen.findByText(/เปลี่ยนเขตเวลาจะย้ายขอบ “วันนี้”/)).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ยกเลิก' }));
    expect(patch).not.toHaveBeenCalled();
    fireEvent.submit(tz.closest('form')!);
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันเปลี่ยน' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/orgs/current', { name: 'ร้านตัวอย่าง', timezone: 'Asia/Yangon' }));
  });
});
