// เจ้าของ 27 พ.ย.: หน้าอื่นนอกจากตั้งค่า · ของที่ยังไม่มี/ไม่ได้ใช้ไม่ต้องแสดง
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1', displayName: 'นิด' }, org: { id: 'o1' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));

const { default: HomePage } = await import('../src/app/(app)/page');
const base = { date: '2026-11-27', overdue: [], dueToday: [], unpaidCheckouts: [], activeCount: 0, moneyToday: [] };

function mock(today: object) {
  get.mockImplementation((path: string) => {
    if (path === '/v1/today') return Promise.resolve({ data: today });
    return Promise.resolve({ data: [] });
  });
}

beforeEach(() => {
  get.mockReset();
});
afterEach(cleanup);

describe('หน้าหลัก · คิวงาน', () => {
  it('ไม่มีงานเลย → ไม่มีแท็บ 0 ทั้งแถว เหลือบรรทัดเดียว', async () => {
    mock(base);
    render(<HomePage />);
    expect(await screen.findByText(/ยังไม่มีงานค้าง/)).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('มีแค่สัญญาเช่าอยู่ → เห็นแท็บ "เช่าอยู่" แท็บเดียวและเปิดให้เลย · แตะตัวเลข "เลยกำหนด" แล้วแท็บนั้นโผล่', async () => {
    mock({ ...base, activeCount: 2 });
    render(<HomePage />);
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['เช่าอยู่2']));
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/เช่าอยู่/);
    fireEvent.click(screen.getByRole('button', { name: /เลยกำหนด/ }));
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/เลยกำหนด/);
    expect(screen.getByText('ไม่มีรถเลยกำหนด')).toBeTruthy();
  });
});
