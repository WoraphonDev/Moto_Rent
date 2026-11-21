import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fleetIntent, useFleetQuery } from '../src/app/(app)/fleet/use-fleet-query';

const q = (s: string) => new URLSearchParams(s);

describe('fleetIntent', () => {
  it('อ่าน edit / asset / scan', () => {
    expect(fleetIntent(q('edit=a1'))).toEqual({ edit: 'a1' });
    expect(fleetIntent(q('asset=a1&scan=1'))).toEqual({ asset: 'a1', scan: true });
    expect(fleetIntent(q('asset=a1'))).toEqual({ asset: 'a1', scan: false });
    expect(fleetIntent(q(''))).toBeNull();
  });
});

describe('useFleetQuery', () => {
  it('ลิงก์ตรง /fleet?edit=… (เปิดหน้าใหม่) → เปิด editor แล้วล้าง query', () => {
    const apply = vi.fn();
    const clear = vi.fn();
    renderHook(() => useFleetQuery(q('edit=a1'), apply, clear));
    expect(apply).toHaveBeenCalledWith({ edit: 'a1' });
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('BUG-01: กด “แก้ไข / รูป / QR” ใน popup = เปลี่ยน query บนหน้าเดิม (ไม่ mount ใหม่) → ต้องเปิด editor', () => {
    const apply = vi.fn();
    const clear = vi.fn();
    const { rerender } = renderHook(({ p }) => useFleetQuery(p, apply, clear), { initialProps: { p: q('') } });
    expect(apply).not.toHaveBeenCalled();
    rerender({ p: q('edit=a1') });
    expect(apply).toHaveBeenCalledWith({ edit: 'a1' });
    expect(clear).toHaveBeenCalledTimes(1);
    // ล้าง query แล้ว (กลับเป็น /fleet) ไม่เรียกซ้ำ · เปิดคันอื่นต่อได้
    rerender({ p: q('') });
    rerender({ p: q('edit=a2') });
    expect(apply).toHaveBeenLastCalledWith({ edit: 'a2' });
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('query ไม่เปลี่ยนระหว่าง render ซ้ำ → ไม่เปิดซ้ำ', () => {
    const apply = vi.fn();
    const { rerender } = renderHook(({ p }) => useFleetQuery(p, apply, () => {}), { initialProps: { p: q('asset=a1') } });
    rerender({ p: q('asset=a1') });
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
