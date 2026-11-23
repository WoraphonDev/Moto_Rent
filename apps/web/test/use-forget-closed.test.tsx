// B1 Codex รอบ 3 ข้อ 7 · บิลถูกยกเลิก / สัญญาจบแล้ว → ล้างรายการค้างในเครื่องของบิล/สัญญานั้น (ไม่ค้างจนที่เก็บเต็ม)
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const clear = vi.fn();
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), clearUnresolved: (...a: unknown[]) => clear(...a) }));
const { useForgetWhenClosed } = await import('../src/lib/use-forget-closed');

beforeEach(() => clear.mockReset());

describe('useForgetWhenClosed', () => {
  it('ปิดแล้ว → ล้าง · ยังเปิด → ไม่ล้าง', () => {
    const { rerender } = renderHook(({ closed }) => useForgetWhenClosed('extension', 'r1', closed), { initialProps: { closed: false } });
    expect(clear).not.toHaveBeenCalled();
    rerender({ closed: true });
    expect(clear).toHaveBeenCalledWith('extension', 'r1');
  });
});
