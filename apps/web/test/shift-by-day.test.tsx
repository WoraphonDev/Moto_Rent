// B3 · FIX-DAY-11a/b ปิดยอดเงินสด: เจ้าของเลือกวันย้อนหลัง · กดแถวเปิดรายการเงินสดของกะ (รวม = ควรมี) · เปิดกะใหม่ต้องมีเหตุผล
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', user: { id: 'u0' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: ShiftPage } = await import('../src/app/(app)/shift/page');

const T = '2026-11-21T01:00:00.000Z';
const nid = { id: 's21', userId: 'u1', userName: 'นิด', openedAt: T, openingFloat: 100_000, closedAt: '2026-11-21T10:30:00.000Z', expectedCash: 398_000, countedCash: 388_000, difference: -10_000, countedDetail: null, note: 'ทอนผิดให้ลูกค้าห้อง 305', floatLeft: 100_000, reopenedAt: null, reopenReason: null,
  lines: [{ at: T, kind: 'float', label: 'เงินทอนต้นกะ', amount: 100_000, rentalId: null, billId: null }, { at: T, kind: 'payment', label: 'รับเงิน · Ken Tanaka', amount: 298_000, rentalId: null, billId: 'b9' }] };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/shifts/current') return { data: { shift: null, suggestedFloat: 100_000 } };
    if (url === '/v1/shifts') return { data: [] };
    if (url === '/v1/shifts?date=2026-11-21') return { data: [nid] };
    if (url === '/v1/shifts/s21') return { data: nid };
    throw new Error(url);
  });
  post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('FIX-DAY-11a/b', () => {
  it('เลือกวัน 21 พ.ย. → เห็นกะนิด · กดแถว → รายการเงินสด รวม = ควรมี · เหตุผลเดิม', async () => {
    render(<ShiftPage />);
    fireEvent.change(await screen.findByLabelText('วันที่'), { target: { value: '2026-11-21' } });
    const row = await screen.findByRole('button', { name: /นิด/ });
    expect(get).toHaveBeenCalledWith('/v1/shifts?date=2026-11-21');
    fireEvent.click(row);
    const dlg = await screen.findByRole('dialog');
    expect(await within(dlg).findByText('รับเงิน · Ken Tanaka')).toBeTruthy();
    expect(within(dlg).getByText(/รวม = เงินที่ควรมี/).closest('tr')!.textContent).toContain('฿3,980');
    expect(within(dlg).getByText(/ทอนผิดให้ลูกค้าห้อง 305/)).toBeTruthy();
  });

  it('เปิดกะใหม่: ไม่ใส่เหตุผล = แจ้งตรงช่อง · ใส่แล้วส่ง reopen', async () => {
    render(<ShiftPage />);
    fireEvent.change(await screen.findByLabelText('วันที่'), { target: { value: '2026-11-21' } });
    fireEvent.click(await screen.findByRole('button', { name: /นิด/ }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(await within(dlg).findByRole('button', { name: 'เปิดกะใหม่' }));
    const buttons = within(dlg).getAllByRole('button', { name: 'เปิดกะใหม่' });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(within(dlg).getByText('เลือกหรือพิมพ์เหตุผล (บังคับ)', { selector: '.field-error' })).toBeTruthy();
    fireEvent.change((await within(dlg).findByLabelText(/เหตุผล \(บังคับ\)/)), { target: { value: 'ลูกค้าห้อง 305 คืนเงินทอน 100 บาทแล้ว ให้นับใหม่' } });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/shifts/s21/reopen', { reason: 'ลูกค้าห้อง 305 คืนเงินทอน 100 บาทแล้ว ให้นับใหม่' }));
  });

  it('server ไม่ยอมเปิดกะใหม่ (มีกะเปิดอยู่) → ข้อความบอกทางแก้ · ไม่ใช่ error ที่ช่องเหตุผล', async () => {
    post.mockRejectedValueOnce(new ApiError(409, 'shift_already_open'));
    render(<ShiftPage />);
    fireEvent.change(await screen.findByLabelText('วันที่'), { target: { value: '2026-11-21' } });
    fireEvent.click(await screen.findByRole('button', { name: /นิด/ }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(await within(dlg).findByRole('button', { name: 'เปิดกะใหม่' }));
    const reason = (await within(dlg).findByLabelText(/เหตุผล \(บังคับ\)/));
    fireEvent.change(reason, { target: { value: 'นับใหม่' } });
    const buttons = within(dlg).getAllByRole('button', { name: 'เปิดกะใหม่' });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(await within(dlg).findByText(/นิดยังมีกะที่เปิดอยู่ · ให้นิดปิดกะนั้นก่อน/)).toBeTruthy();
    expect(reason.getAttribute('aria-invalid')).toBeNull();
  });

  it('Codex 7: เลือกสองวันเร็ว ๆ คำตอบวันแรกมาช้า → ไม่แสดงกะของวันแรกใต้หัววันที่สอง · โหลดล้มไม่ค้างแถวเก่า', async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    get.mockImplementation((url: string) => {
      if (url === '/v1/shifts/current') return Promise.resolve({ data: { shift: null, suggestedFloat: 100_000 } });
      if (url === '/v1/shifts') return Promise.resolve({ data: [] });
      if (url === '/v1/shifts?date=2026-11-19') return Promise.reject(new ApiError(503, 'http_503'));
      return new Promise((ok) => (pending[url] = ok));
    });
    render(<ShiftPage />);
    const input = await screen.findByLabelText('วันที่');
    fireEvent.change(input, { target: { value: '2026-11-21' } });
    fireEvent.change(input, { target: { value: '2026-11-20' } });
    await waitFor(() => expect(pending['/v1/shifts?date=2026-11-20']).toBeTruthy());
    pending['/v1/shifts?date=2026-11-20']!({ data: [] });
    pending['/v1/shifts?date=2026-11-21']!({ data: [nid] });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(/กะวันที่ .*20 พ\.ย\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /นิด/ })).toBeNull();
    // วันที่โหลดล้ม: ไม่ค้างแถวของวันก่อน
    fireEvent.change(input, { target: { value: '2026-11-21' } });
    pending['/v1/shifts?date=2026-11-21']!({ data: [nid] });
    expect(await screen.findByRole('button', { name: /นิด/ })).toBeTruthy();
    fireEvent.change(input, { target: { value: '2026-11-19' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: /นิด/ })).toBeNull());
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
