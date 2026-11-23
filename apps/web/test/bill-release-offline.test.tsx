// B1 · FIX-DAY-03 ปล่อยรถตอนเน็ตหลุดแล้วมาหน้าบิล (?released=offline) → บอกว่ายังรอส่ง · ส่งถึงแล้วบอกว่าถึงแล้ว
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
let queue: Array<{ id: string; path: string; failed?: unknown }> = [];
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'b1' }) }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', org: { name: 'ร้าน' } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), listQueued: () => Promise.resolve(queue) }));

const { default: BillPage } = await import('../src/app/(app)/bills/[id]/page');
const { OUTBOX_EVENT } = await import('../src/lib/offline');

beforeEach(() => {
  window.history.replaceState(null, '', '/bills/b1?released=offline');
  queue = [{ id: 'q1', path: '/v1/rentals/r1/release' }];
  get.mockResolvedValue({
    data: { id: 'b1', status: 'open', receiptNo: null, customer: { fullName: 'Emma', hotelRoom: '204', phone: null, checkoutDate: null }, lines: [], payments: [], total: 75000, paid: 0, balance: 75000 },
  });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('FIX-DAY-03', () => {
  it('ยังมีคำสั่งปล่อยรถรอส่ง → แถบเหลือง · ส่งถึงแล้ว → แถบเขียว', async () => {
    render(<BillPage />);
    expect(await screen.findByText('ปล่อยรถรอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    queue = [];
    await act(async () => {
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    });
    expect(await screen.findByText('ส่งการปล่อยรถถึงระบบแล้ว')).toBeTruthy();
  });
});
