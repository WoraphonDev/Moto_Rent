// ลูกค้า (หน้าตาใหม่ช่วง 4): ตัวกรองด่วน + ป้ายในรายชื่อ · ธงแดงปิดปุ่มปล่อยเช่า · ทริป + สถิติ · แก้ไขไม่ยืนยันประเภทแทนพนักงาน
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const patch = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => '/customers/c1', useParams: () => ({ id: 'c1' }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: (...a: unknown[]) => patch(...a) } }));
const { CustomersList } = await import('../src/app/(app)/customers/customers-list');
const { default: Profile } = await import('../src/app/(app)/customers/[id]/page');
const { toPayload, emptyCustomer } = await import('../src/app/(app)/customers/customer-form');

const T = '2026-11-20T03:00:00.000Z';
const row = { id: 'c1', fullName: 'Lukas Becker', nationality: 'DE', phone: '+4912345678', hotelRoom: null, checkoutDate: null, doNotRent: false, openBillId: 'b1', balance: 50_000, kind: 'foreign', activeCount: 1, overdue: true, checkoutToday: true, trips: 3, lastStay: 'Mango Bay · ห้อง 112' };
const detail = {
  id: 'c1', fullName: 'Lukas Becker', nationality: 'DE', phone: '+4912345678', email: null, hotelRoom: null, checkoutDate: null, notes: null, doNotRent: true, doNotRentReason: 'ขับประมาท', createdAt: T,
  kind: 'foreign', kindConfirmed: false, docNoMasked: '••••1234', lineId: null, province: null,
  rentals: [
    { id: 'r2', status: 'active', startAt: T, dueAt: '2026-11-21T03:00:00.000Z', returnedAt: null, releasedAt: T, codes: 'C07', amount: 50_000, days: 1, overdue: true, stayName: 'Mango Bay', stayRoom: '112', stayCheckout: null },
    { id: 'r1', status: 'returned', startAt: '2026-06-01T03:00:00.000Z', dueAt: '2026-06-03T03:00:00.000Z', returnedAt: '2026-06-03T03:00:00.000Z', releasedAt: T, codes: 'C02', amount: 100_000, days: 2, overdue: false, stayName: null, stayRoom: null, stayCheckout: null },
  ],
  openBill: { id: 'b1', balance: 50_000 },
  trips: [
    { startAt: T, endAt: '2026-11-21T03:00:00.000Z', rentalIds: ['r2'], stays: ['Mango Bay · ห้อง 112'], amount: 50_000 },
    { startAt: '2026-06-01T03:00:00.000Z', endAt: '2026-06-03T03:00:00.000Z', rentalIds: ['r1'], stays: [], amount: 100_000 },
  ],
  stats: { trips: 2, rentals: 2, days: 3, spent: 100_000 },
};

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  patch.mockResolvedValue({ data: {} });
  get.mockImplementation(async (u: string) => {
    if (u.startsWith('/v1/customers?') || u === '/v1/customers') return { data: [row] };
    if (u === '/v1/customers/c1') return { data: detail };
    if (u.startsWith('/v1/media')) return { data: [] };
    return new Promise(() => {});
  });
});
afterEach(cleanup);

describe('รายชื่อลูกค้า', () => {
  it('ป้าย เลยกำหนด/ค้าง/เช็คเอาท์วันนี้/กลับมาครั้งที่ · ตัวกรองด่วนส่ง f · แถวที่เปิดอยู่ไฮไลต์', async () => {
    render(<CustomersList />);
    const link = await screen.findByRole('link', { name: /Lukas Becker/ });
    expect(link.getAttribute('aria-current')).toBe('page');
    for (const t of ['เลยกำหนด', 'ค้าง ฿500', 'เช็คเอาท์วันนี้', 'กลับมาครั้งที่ 3']) expect(within(link).getByText(t)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ค้างเงิน' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/v1/customers?f=owing'));
  });
});

describe('โปรไฟล์ลูกค้า', () => {
  it('ธงแดงบนสุด + ปุ่มปล่อยเช่ากดไม่ได้ · ตอนนี้: รับคืน/รับเงิน · สถิติ · ทริปพร้อมที่พัก', async () => {
    render(<Profile />);
    expect((await screen.findByRole('alert')).textContent).toContain('ขับประมาท');
    expect((screen.getByRole('button', { name: '+ ปล่อยเช่าให้ลูกค้านี้' }) as HTMLButtonElement).disabled).toBe(true);
    const now = screen.getByRole('heading', { name: 'ตอนนี้' }).closest('section')!;
    expect(within(now).getByRole('link', { name: 'รับคืน' }).getAttribute('href')).toBe('/rentals/r2#return');
    expect(within(now).getByRole('link', { name: 'รับเงิน' }).getAttribute('href')).toBe('/bills/b1');
    expect(screen.getByText('2 ทริป')).toBeTruthy();
    expect(screen.getByText('Mango Bay · ห้อง 112')).toBeTruthy();
    expect(screen.getByText('ไม่ได้บันทึกที่พัก')).toBeTruthy();
  });

  it('แก้ข้อมูล: ประเภทยังไม่ยืนยันและไม่เปลี่ยน = ไม่ส่ง kind · เลขเอกสารว่าง = ไม่ส่ง', async () => {
    render(<Profile />);
    // จัดการลูกค้า = แถวเดียว กดแล้วเปิด popup ที่มีฟอร์มแก้ไขเลย
    fireEvent.click(await screen.findByRole('button', { name: /^จัดการลูกค้า/ }));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการแก้ไข' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const body = patch.mock.calls[0]![1] as Record<string, string>;
    expect(body).not.toHaveProperty('kind');
    expect(body).not.toHaveProperty('docNo');
    expect(body).toMatchObject({ fullName: 'Lukas Becker', nationality: 'DE' });
  });
});

describe('ลูกค้าใหม่ (ผู้ตรวจช่วง 4 ข้อ 2)', () => {
  it('ไม่ได้เลือกไทย/ต่างชาติ = ไม่ส่ง kind (ยังไม่ระบุ ให้ถามตอนปล่อยเช่า) · เลือกแล้วส่ง', () => {
    expect(toPayload({ ...emptyCustomer, fullName: 'สมชาย' })).toEqual({ fullName: 'สมชาย' });
    expect(toPayload({ ...emptyCustomer, fullName: 'สมชาย', kind: 'thai' })).toEqual({ fullName: 'สมชาย', kind: 'thai' });
  });
});
