// B3 · FIX-DAY-14 ภาพรวมร้าน: กดตัวเลขใดก็ได้ → drawer "ที่มาของตัวเลข" · แถวรวมกัน = ตัวเลขบนการ์ด
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
let role = 'owner';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: OwnerPage } = await import('../src/app/(app)/owner/page');

const T = '2026-11-22T03:00:00.000Z';
const now = {
  date: '2026-11-22',
  out: [{ id: 'r1', customer: 'Emma Schmidt', codes: 'C-03', dueAt: '2026-11-25T02:15:00.000Z', releasedAt: T, overdue: false, depositMethod: 'passport', drawerSlot: 'P-07' }],
  overdueCount: 0,
  passports: [{ rentalId: 'r1', drawerSlot: 'P-07', passportName: 'Emma Schmidt', passportLast4: '0092', customer: 'Emma Schmidt', codes: 'C-03', dueAt: '2026-11-25T02:15:00.000Z' }],
  cashDepositsHeld: { total: 200_000, count: 2, rows: [
    { rentalId: 'r2', amount: 100_000, receivedAt: T, by: 'นิด', customer: 'Lukas Weber', codes: 'A-02' },
    { rentalId: 'r3', amount: 100_000, receivedAt: T, by: 'บอล', customer: 'Sven Olsen', codes: 'A-01' },
  ] },
  openShifts: [{ id: 's1', userId: 'u1', userName: 'นิด', openedAt: T, openingFloat: 100_000, expectedCash: 475_000, lineCount: 3, lines: [
    { at: T, kind: 'float', label: 'เงินทอนตั้งต้น', amount: 100_000, rentalId: null, billId: null },
    { at: T, kind: 'payment', label: 'รับเงิน · Emma Schmidt', amount: 275_000, rentalId: null, billId: 'b1' },
    { at: T, kind: 'deposit_in', label: 'มัดจำเงินสด · A-02 · Lukas Weber', amount: 100_000, rentalId: 'r2', billId: null },
  ] }],
  expectedCashNow: 475_000,
  mismatches: [
    { id: 's0', userName: 'นิด', closedAt: T, expectedCash: 398_000, countedCash: 388_000, difference: -10_000, note: 'ทอนผิดให้ลูกค้าห้อง 305' },
    { id: 's9', userName: 'บอล', closedAt: T, expectedCash: 320_000, countedCash: 315_000, difference: -5_000, note: null },
  ],
  cancellationsToday: [{ rentalId: 'r4', at: T, reason: 'ลูกค้าขอเปลี่ยนเป็นรถสีอื่น', by: 'ต้น', usage: 'within_grace', customer: 'Mia Rossi', codes: 'C-05' }],
  unreleased: [],
  fleet: { morning: { id: 'f1', done: true, missing: [] }, evening: { id: 'f2', done: true, missing: ['C-07'] }, morningOverdue: false },
  releasedToday: 7,
};
const shift = {
  id: 's1', userId: 'u1', userName: 'นิด', openedAt: T, openingFloat: 100_000, closedAt: null, expectedCash: 475_000, countedCash: null, difference: null, countedDetail: null, note: null, floatLeft: null, reopenedAt: null, reopenReason: null,
  lines: [
    { at: T, kind: 'float', label: 'เงินทอนตั้งต้น', amount: 100_000, rentalId: null, billId: null },
    { at: T, kind: 'payment', label: 'รับเงิน · Emma Schmidt', amount: 275_000, rentalId: null, billId: 'b1' },
    { at: T, kind: 'deposit_in', label: 'มัดจำเงินสด · A-02 · Lukas Weber', amount: 100_000, rentalId: 'r2', billId: null },
  ],
};
const count = { id: 'f2', kind: 'evening', date: '2026-11-22', by: 'บอล', completedAt: T, counts: { total: 3, seen: 1, out: 1, maintenance: 0, missing: 1, seen_but_rented: 0 },
  assets: [{ id: 'a7', code: 'C-07', status: 'available', scannedAt: null, rentalId: null, customer: null, result: 'missing' }, { id: 'a3', code: 'C-03', status: 'available', scannedAt: null, rentalId: 'r1', customer: 'Emma', result: 'out' }, { id: 'a1', code: 'C-01', status: 'available', scannedAt: T, rentalId: null, customer: null, result: 'seen' }] };

beforeEach(() => {
  role = 'owner';
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/now') return { data: now };
    if (url === '/v1/auth/2fa') return { data: { enabled: true } };
    if (url === '/v1/shifts/s1') return { data: shift };
    if (url === '/v1/shifts/s0') return { data: { ...shift, id: 's0', closedAt: T, expectedCash: 398_000, countedCash: 388_000, difference: -10_000, note: 'ทอนผิดให้ลูกค้าห้อง 305', lines: [{ ...shift.lines[0], amount: 398_000 }] } };
    if (url === '/v1/fleet-counts/f2') return { data: count };
    throw new Error(url);
  });
});
afterEach(cleanup);

const dialog = () => screen.getByRole('dialog');
const total = (name: RegExp) => within(dialog()).getByText(name).closest('tr')!.textContent;

describe('FIX-DAY-14', () => {
  it('มัดจำเงินสด → แถวต่อสัญญา · รวม = ยอดบนการ์ด', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /มัดจำเงินสดที่ถืออยู่/ }));
    expect(within(dialog()).getByText(/A-02 · Lukas Weber/)).toBeTruthy();
    expect(total(/^รวม$/)).toContain('฿2,000');
  });

  it('เงินสดที่ควรมี → รายการเงินของกะที่เปิด · รวม = เงินที่ควรมี · ลิงก์ไปบิล/สัญญา', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /เงินสดที่ควรมี/ }));
    expect(await within(dialog()).findByText('รับเงิน · Emma Schmidt')).toBeTruthy();
    expect(total(/รวม = เงินที่ควรมี/)).toContain('฿4,750');
    expect(within(dialog()).getByRole('link', { name: 'รับเงิน · Emma Schmidt' }).getAttribute('href')).toBe('/bills/b1');
    // Codex 6: รายการมาจากคำตอบเดียวกับการ์ด ไม่โหลดกะซ้ำ (ยอดจึงตรงกันเสมอ)
    expect(get).not.toHaveBeenCalledWith('/v1/shifts/s1');
  });

  it('ยอดไม่ตรง 7 วัน → แถวต่อกะ · รวมต่าง · กดแถวเปิดรายการของกะนั้น', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /ยอดไม่ตรง 7 วัน/ }));
    expect(total(/รวม 7 วัน/)).toContain('−฿150');
    fireEvent.click(within(dialog()).getByRole('button', { name: /นิด/ }));
    expect(await within(dialog()).findByText(/ทอนผิดให้ลูกค้าห้อง 305/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/v1/shifts/s0');
  });

  it('ยกเลิกวันนี้ → แถวมีรถ ลูกค้า คนยกเลิก เหตุผล · ลิงก์ไปสัญญา', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /ยกเลิกวันนี้/ }));
    const link = within(dialog()).getByRole('link', { name: /C-05 · Mia Rossi/ });
    expect(link.getAttribute('href')).toBe('/rentals/r4');
    expect(within(dialog()).getByText(/ลูกค้าขอเปลี่ยนเป็นรถสีอื่น/)).toBeTruthy();
    expect(within(dialog()).getByText('คืน (ภายใน 15 นาที)')).toBeTruthy();
  });

  it('นับรถเย็น → ผลรายคันจากรอบนับ (ไม่เจอ/อยู่กับลูกค้า/เจอในลาน)', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^นับรถเย็น:/ }));
    expect(await within(dialog()).findByText('C-07')).toBeTruthy();
    expect(within(dialog()).getByText('ไม่เจอ')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/v1/fleet-counts/f2');
  });

  it('พาสปอร์ต → แสดงเลข 4 ตัวท้ายเท่านั้น', async () => {
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /พาสปอร์ตในลิ้นชัก/ }));
    expect(within(dialog()).getByText('···0092')).toBeTruthy();
  });

  it('Codex 5: รอบนับเก่าที่ไม่มีผลรายคัน → บอกว่าแสดงเฉพาะคันที่ไม่เจอ · รอบใหม่บอกว่าเป็นผลตอนจบรอบ', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/owner/now') return { data: now };
      if (url === '/v1/auth/2fa') return { data: { enabled: true } };
      if (url === '/v1/fleet-counts/f2') return { data: { ...count, snapshot: 'missing_only', assets: [count.assets[0]] } };
      throw new Error(url);
    });
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^นับรถเย็น:/ }));
    expect(await within(dialog()).findByText(/แสดงเฉพาะคันที่ไม่เจอตอนจบรอบ/)).toBeTruthy();
  });

  it('Codex รอบ 2: เปิด drawer เงินสดอยู่ แล้วกะนั้นปิด (รีเฟรช) → บอกว่ากะปิดแล้ว ไม่แสดงรายการเก่าเป็นเงินที่ควรมี · ไม่โหลดกะเก่ามาแทน', async () => {
    let current = now;
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/owner/now') return { data: current };
      if (url === '/v1/auth/2fa') return { data: { enabled: true } };
      throw new Error(url);
    });
    render(<OwnerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /เงินสดที่ควรมี/ }));
    expect(await within(dialog()).findByText('รับเงิน · Emma Schmidt')).toBeTruthy();
    current = { ...now, openShifts: [], expectedCashNow: 0 };
    fireEvent.click(screen.getByRole('button', { name: 'รีเฟรช', hidden: true }));
    expect(await within(dialog()).findByText(/กะนี้ปิดไปแล้ว/)).toBeTruthy();
    expect(within(dialog()).queryByText(/รวม = เงินที่ควรมี/)).toBeNull();
    expect(get).not.toHaveBeenCalledWith('/v1/shifts/s1');
  });
});
