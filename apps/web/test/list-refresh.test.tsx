// ผู้ตรวจช่วง 3 ข้อ 2: รายการสัญญา/บิลอยู่ใน layout (ไม่ mount ใหม่) · ทำรายการด้านขวาสำเร็จ (คำสั่งเขียน) → โหลดรายการใหม่
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_CHANGED } from '../src/lib/api';

const get = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => '/rentals/r1', useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { RentalsList } = await import('../src/app/(app)/rentals/rentals-list');
const { BillsList } = await import('../src/app/(app)/bills/bills-list');

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: [] });
});
afterEach(cleanup);

describe('รายการซ้ายโหลดใหม่หลังทำรายการ', () => {
  it.each([
    ['สัญญา', RentalsList, '/v1/rentals'],
    ['บิล', BillsList, '/v1/bills'],
  ])('%s', async (_n, List, path) => {
    render(<List />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(get.mock.calls[0]![0]).toBe(path);
    act(() => {
      window.dispatchEvent(new Event(DATA_CHANGED));
      window.dispatchEvent(new Event(DATA_CHANGED));
    });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2), { timeout: 1500 });
  });
});
