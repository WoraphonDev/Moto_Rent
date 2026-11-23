// B1 · FIX-DAY-05a/b ต่อเวลา: รหัสคำขอเดิมจนรู้ผล · ไม่แน่ใจ = "ตรวจผล" · ไม่มีเน็ต = ปุ่มปิดพร้อมเหตุผล
// หน้าต่างยกเลิก 15 นาทีนับจากเวลาของระบบ · แบบ DAY-05 บน canvas หน้า p13
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Rental } from '../src/lib/api';
import { cancelWindow, clockOffset } from '../src/lib/rental-time';

const post = vi.fn();
const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { setOutboxOwner } = await import('../src/lib/offline');
const { ExtendCard } = await import('../src/app/(app)/rentals/[id]/extend-card');

const rental = {
  id: '22222222-2222-4222-8222-222222222222',
  startAt: '2026-11-22T02:15:00.000Z',
  dueAt: '2026-11-25T02:15:00.000Z',
  items: [{ pricePerDay: 25_000, quantity: 1 }],
} as unknown as Rental;
const reqId = (call: number) => (post.mock.calls[call]![1] as { requestId: string }).requestId;
const extendBtn = () => screen.getByRole('button', { name: /ยืนยันต่อ/ }) as HTMLButtonElement;

beforeEach(() => {
  // มีคนเข้าระบบอยู่ (เหมือนในแอปจริง) · รายการค้างในเครื่องผูกกับคนนี้
  window.localStorage.clear();
  setOutboxOwner('u1', 'o1');
  post.mockReset();
  get.mockReset();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FIX-DAY-05a', () => {
  it('ส่ง requestId · คำตอบไม่ครบ → "ไม่แน่ใจ" + ตรวจผล (ซ่อนปุ่มต่อ) · ยังไม่ถึง → ส่งอีกครั้งใช้ requestId เดิม', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    const onError = vi.fn();
    post.mockRejectedValueOnce(new ApiError(200, 'response_incomplete'));
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    expect(await screen.findByText('ไม่แน่ใจว่าต่อเวลาสำเร็จหรือยัง')).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
    expect(reqId(0)).toMatch(/^[0-9a-f-]{36}$/);
    // หลัง Codex review ข้อ 3: ตรวจผลก่อนส่งซ้ำ (อีกเครื่องอาจต่อไปแล้ว)
    expect(screen.queryByRole('button', { name: /ยืนยันต่อ/ })).toBeNull();
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [], rental } });
    await u.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    post.mockResolvedValueOnce({ data: { ...rental, dueAt: '2026-11-26T02:15:00.000Z' } });
    await u.click(await screen.findByRole('button', { name: /ส่งอีกครั้ง \(คำขอเดิม/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(reqId(1)).toBe(reqId(0));
  });

  it('ตรวจผลด้วยรหัสคำขอ: applied = ต่อแล้ว (ไม่ส่งซ้ำ) · unknown + วันคืนเท่าเดิม = ยังไม่ต่อ', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(503, 'http_503'));
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await screen.findByText('ไม่แน่ใจว่าต่อเวลาสำเร็จหรือยัง');
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [], rental } });
    await u.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText(/ระบบยังไม่มีคำขอนี้/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith(`/v1/rentals/${rental.id}/extensions/${reqId(0)}`);
  });

  it('ตรวจผลด้วยรหัสคำขอ: ระบบยืนยันรหัสนี้ → ต่อแล้ว ไม่ส่งซ้ำ', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(503, 'http_503'));
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await screen.findByText('ไม่แน่ใจว่าต่อเวลาสำเร็จหรือยัง');
    const extended = { ...rental, dueAt: '2026-11-26T02:15:00.000Z' };
    get.mockResolvedValueOnce({ data: { status: 'applied', extension: { days: 1 }, recent: [], rental: extended } });
    await u.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(extended, 1));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ถูกปฏิเสธแน่นอน → แจ้ง error · กดใหม่ได้ requestId ใหม่', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    post.mockRejectedValueOnce(new ApiError(409, 'asset_reserved', { code: 'C-03', bookingCode: 'BK1' }));
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    post.mockResolvedValueOnce({ data: rental });
    await u.click(extendBtn());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(reqId(1)).not.toBe(reqId(0));
  });

  it('ไม่มีเน็ต → ปุ่มปิด + บอกว่าต่อเวลาต้องต่ออินเทอร์เน็ต', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={vi.fn()} />);
    await screen.findByRole('button', { name: /ยืนยันต่อ/ });
    expect(extendBtn().disabled).toBe(true);
    expect(screen.getByText(/ต่อเวลาและยกเลิกต้องต่ออินเทอร์เน็ต/)).toBeTruthy();
  });
});

describe('FIX-DAY-05b หน้าต่างยกเลิกใช้เวลาของระบบ', () => {
  const released = '2026-11-22T02:15:00.000Z';
  it('นาฬิกาเครื่องช้า 20 นาที แต่ระบบบอกว่าผ่านไป 16 นาที → เลยหน้าต่างแล้ว', () => {
    const local = Date.parse(released) - 4 * 60_000; // เครื่องคิดว่ายังไม่ถึงเวลาปล่อย
    const offset = clockOffset('2026-11-22T02:31:00.000Z', local);
    const w = cancelWindow(released, offset, local);
    expect(w.free).toBe(false);
    expect(w.minutesSince).toBe(16);
    expect(w.until).toBe('2026-11-22T02:30:00.000Z');
  });
  it('ระบบบอกผ่านไป 6 นาที → ยังยกเลิกได้ · ยังไม่ปล่อย = ได้เสมอ', () => {
    const local = Date.parse(released) + 60 * 60_000; // นาฬิกาเครื่องเร็ว
    expect(cancelWindow(released, clockOffset('2026-11-22T02:21:00.000Z', local), local).free).toBe(true);
    expect(cancelWindow(null, 0).free).toBe(true);
  });
});
