// ตั้งค่า ช่วง 5: แถบบันทึกจุดเดียว (แก้ N ช่อง · ยกเลิก · บันทึก) · ข้อมูลร้าน (เวลาเปิด + LINE/Messenger/IG) · 3 หน้าใหม่เจ้าของเท่านั้น
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();
const put = vi.fn();
let role = 'owner';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) } }));
const { default: ShopPage } = await import('../src/app/(app)/settings/shop/page');
const { default: RulesPage } = await import('../src/app/(app)/settings/rules/page');
const { default: StaysPage } = await import('../src/app/(app)/settings/stays/page');
const { default: PayLaterPage } = await import('../src/app/(app)/settings/pay-later/page');
const { default: RiskPage } = await import('../src/app/(app)/settings/risk/page');

const settings = { orgId: 'o1', lateGraceMinutes: 30, lateHalfDayUntilMinutes: 240, maxRentalDays: 15, depositNonGuest: 100_000, staffDiscountCap: 10_000, docRetentionDays: 90, idleLockMinutes: 15, publicBookingEnabled: false, contactWhatsapp: null, contactPhone: null, openTime: null, closeTime: null, cashDrawerCap: null, expiryWarnDays: 30, contactLine: null, contactMessenger: null, contactInstagram: null };
const org = { id: 'o1', name: 'ร้านทดลอง', slug: 'qa', timezone: 'Asia/Bangkok', currency: 'THB' };

beforeEach(() => {
  role = 'owner';
  for (const m of [get, patch, post, put]) m.mockReset();
  patch.mockResolvedValue({ data: {} });
  post.mockResolvedValue({ data: {} });
  put.mockResolvedValue({ data: {} });
  get.mockImplementation(async (u: string) => {
    if (u === '/v1/settings') return { data: { settings, org, staff: [{ userId: 'u2', displayName: 'นิด', username: 'nid', role: 'staff', discountLimit: null }] } };
    if (u === '/v1/asset-types') return { data: [] };
    if (u === '/v1/accommodations') return { data: [{ id: 's1', name: 'Mango Bay', payLater: false, noDeposit: false, active: true, sortOrder: 1 }] };
    if (u === '/v1/pay-later-reasons')
      return { data: [{ id: 'p1', label: 'แขกที่พักคู่ค้า', sortOrder: 1, hidden: false, partnerDefault: true }, { id: 'p2', label: 'ลูกค้าประจำ', sortOrder: 2, hidden: false, partnerDefault: false }] };
    if (u === '/v1/risk/rules')
      return {
        data: {
          groups: [{ id: 'cash', title: 'เงินสด' }],
          rules: [{ id: 'cash_short', group: 'cash', title: 'ปิดกะยอดไม่ตรง', fixedHigh: false, needs: null, enabled: true, params: { mediumAmount: 5_000, highAmount: 20_000 }, paramDefs: [{ key: 'mediumAmount', label: 'ขาดเกิน (กลาง)', unit: 'baht', default: 5_000 }, { key: 'highAmount', label: 'ขาดเกิน (สูง)', unit: 'baht', default: 20_000 }], mediumText: 'ขาด ฿50', highText: 'ขาด ฿200' }],
        },
      };
    return new Promise(() => {});
  });
});
afterEach(cleanup);

const bar = () => screen.queryByRole('region', { name: 'บันทึกการแก้ไข' });

describe('แถบบันทึกจุดเดียว', () => {
  it('ไม่ได้แก้ = ไม่มีแถบ · แก้ 2 ช่อง = "แก้ 2 ช่อง" · ยกเลิก = ค่าเดิม แถบหาย', async () => {
    render(<RulesPage />);
    const grace = (await screen.findByLabelText('ผ่อนผัน (นาที)')) as HTMLInputElement;
    expect(bar()).toBeNull();
    fireEvent.change(grace, { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText('เพดานเงินสดในลิ้นชัก (บาท)'), { target: { value: '15000' } });
    expect(within(bar()!).getByText('แก้ 2 ช่อง')).toBeTruthy();
    fireEvent.click(within(bar()!).getByRole('button', { name: 'ยกเลิก' }));
    expect(grace.value).toBe('30');
    expect(bar()).toBeNull();
  });

  it('บันทึกเพดานส่วนลดรายคนแล้ว ช่องกฎที่กำลังแก้ไม่หาย (ผู้ตรวจช่วง 5 รอบ 2)', async () => {
    render(<RulesPage />);
    const grace = (await screen.findByLabelText('ผ่อนผัน (นาที)')) as HTMLInputElement;
    fireEvent.change(grace, { target: { value: '45' } });
    // เพดานรายคน = แถวเดียว กดแล้วเปิด popup
    fireEvent.click(screen.getByRole('button', { name: /^เพดานส่วนลดรายคน/ }));
    const lim = screen.getByLabelText(/เพดานส่วนลดของ นิด/);
    fireEvent.change(lim, { target: { value: '50' } });
    fireEvent.submit(lim.closest('form')!);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/members/u2/discount-limit', { limit: 5_000 }));
    await waitFor(() => expect(screen.getByText(/บันทึกเพดานส่วนลดของ นิด แล้ว/)).toBeTruthy());
    expect((screen.getByLabelText('ผ่อนผัน (นาที)') as HTMLInputElement).value).toBe('45');
  });

  it('กฎ: ส่งเฉพาะกลุ่มที่แก้ · เพดานลิ้นชักเป็นสตางค์ · เตือนเอกสาร', async () => {
    render(<RulesPage />);
    fireEvent.change(await screen.findByLabelText('เพดานเงินสดในลิ้นชัก (บาท)'), { target: { value: '15000' } });
    fireEvent.change(screen.getByLabelText('เตือนล่วงหน้า (วัน)'), { target: { value: '45' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', { cashDrawerCap: 1_500_000, expiryWarnDays: 45 }));
  });
});

describe('ข้อมูลร้าน', () => {
  it('เวลาเปิด–ปิด + LINE/Messenger/Instagram → PATCH settings อย่างเดียว (ชื่อร้านไม่เปลี่ยน ไม่ส่ง) · เวลาไม่ครบคู่ = แจ้ง', async () => {
    render(<ShopPage />);
    fireEvent.change(await screen.findByLabelText('เปิด'), { target: { value: '08:00' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText(/ใส่เวลาเปิดและเวลาปิดให้ครบทั้งคู่/)).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('ปิด'), { target: { value: '20:00' } });
    // ช่องทางที่ยังไม่ใช้หุบเป็นปุ่ม "+ ช่องทาง" · กดก่อนจึงมีช่องกรอก
    fireEvent.click(screen.getByRole('button', { name: '+ LINE ID' }));
    fireEvent.change(screen.getByLabelText('LINE ID'), { target: { value: '@kohtao' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', { openTime: '08:00', closeTime: '20:00', contactLine: '@kohtao' }));
    expect(patch).not.toHaveBeenCalledWith('/v1/orgs/current', expect.anything());
  });

  it('ตำแหน่งร้าน (ปุ่มในแชต): หุบไว้จนกด · ลิงก์ที่ไม่ใช่ Google/Apple Maps = แจ้ง ไม่ส่ง', async () => {
    render(<ShopPage />);
    expect(screen.queryByLabelText('ลิงก์แผนที่')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: '+ ที่อยู่และลิงก์แผนที่' }));
    fireEvent.change(screen.getByLabelText('ลิงก์แผนที่'), { target: { value: 'https://evil.example/x' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText(/Google Maps หรือ Apple Maps/)).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('ที่อยู่ร้าน'), { target: { value: '12 Sairee Beach' } });
    fireEvent.change(screen.getByLabelText('ลิงก์แผนที่'), { target: { value: 'https://maps.app.goo.gl/AbC' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/settings', { shopAddress: '12 Sairee Beach', mapUrl: 'https://maps.app.goo.gl/AbC' }));
  });
});

describe('หน้าใหม่ (เจ้าของเท่านั้น)', () => {
  it('ที่พักคู่ค้า: ติ๊กจ่ายภายหลังได้ → PATCH เฉพาะช่องที่แก้ · เพิ่มที่พักใหม่', async () => {
    render(<StaysPage />);
    fireEvent.click(await screen.findByLabelText('Mango Bay จ่ายภายหลังได้'));
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/accommodations/s1', { payLater: true }));
    fireEvent.change(screen.getByLabelText('ชื่อที่พักใหม่'), { target: { value: 'Sairee Hut' } });
    fireEvent.click(screen.getByLabelText('ที่พักใหม่ ไม่ต้องมัดจำ'));
    fireEvent.click(screen.getByRole('button', { name: '+ เพิ่ม' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/accommodations', { name: 'Sairee Hut', payLater: false, noDeposit: true }));
  });

  it('เหตุผลจ่ายภายหลัง: ย้ายค่าเริ่มต้นคู่ค้า → ส่งเฉพาะข้อใหม่ (ระบบเอาข้อเดิมออกเอง)', async () => {
    render(<PayLaterPage />);
    const radios = await screen.findAllByRole('radio', { name: 'ค่าเริ่มต้นคู่ค้า' });
    fireEvent.click(radios[1]!);
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/pay-later-reasons/p2', { partnerDefault: true }));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('เกณฑ์ความเสี่ยง: ใส่เป็นบาท ส่งเป็นสตางค์ · ปิดเรื่อง', async () => {
    render(<RiskPage />);
    // หมวด = แถวเดียว กดแล้วเปิด popup · ตัวเลขซ่อนจนกด "ปรับเกณฑ์" ของเรื่องนั้น
    fireEvent.click(await screen.findByRole('button', { name: /^เงินสด/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับเกณฑ์ ปิดกะยอดไม่ตรง' }));
    fireEvent.change(await screen.findByLabelText('ขาดเกิน (สูง) (บาท)'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('switch', { name: 'เปิดเรื่อง ปิดกะยอดไม่ตรง' }));
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/v1/risk/rules/cash_short', { enabled: false, params: { highAmount: 30_000 } }));
  });

  it('เกณฑ์: ลบตัวเลขจนว่าง = ไม่บันทึก (ไม่กลายเป็น 0) · บอกชื่อเรื่อง', async () => {
    render(<RiskPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^เงินสด/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับเกณฑ์ ปิดกะยอดไม่ตรง' }));
    fireEvent.change(await screen.findByLabelText('ขาดเกิน (กลาง) (บาท)'), { target: { value: '' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText(/ปิดกะยอดไม่ตรง: ขาดเกิน \(กลาง\) ไม่ถูกต้อง/)).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
  });

  it('เหตุผล: เลือก "ไม่มีค่าเริ่มต้น" → ปิดค่าเริ่มต้นของข้อเดิม', async () => {
    render(<PayLaterPage />);
    fireEvent.click(await screen.findByRole('radio', { name: /ไม่มีค่าเริ่มต้นสำหรับคู่ค้า/ }));
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/pay-later-reasons/p1', { partnerDefault: false }));
  });

  it('ข้อมูลร้าน: Messenger มีช่องว่าง = แจ้งก่อนส่ง', async () => {
    render(<ShopPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Messenger' }));
    fireEvent.change(await screen.findByLabelText('Messenger'), { target: { value: 'Koh Tao Rent' } });
    fireEvent.click(within(bar()!).getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText(/Messenger ใส่ชื่อผู้ใช้ของเพจ/)).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
  });

  it('ผู้จัดการเปิดหน้าใหม่ = บอกว่าเจ้าของเท่านั้น · ไม่เรียก API', async () => {
    role = 'manager';
    for (const P of [StaysPage, PayLaterPage, RiskPage]) {
      const { unmount } = render(<P />);
      expect(screen.getByText('หน้านี้สำหรับเจ้าของร้านเท่านั้น')).toBeTruthy();
      unmount();
    }
    expect(get).not.toHaveBeenCalled();
  });
});
