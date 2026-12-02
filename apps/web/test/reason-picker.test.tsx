// ADR 0004 ขั้น 4 · เหตุผลแบบรายการ + ตารางช่องลิ้นชัก
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { emptyReason, OTHER_REASON, ReasonPicker, reasonPayload, reasonReady } = await import('../src/components/reason-picker');
const { SlotGrid } = await import('../src/components/drawer-slots');
afterEach(cleanup);

const R = (id: string, label: string, hidden = false) => ({ id, kind: 'rental_cancel', label, sortOrder: 0, hidden, uses30d: null });

function Harness({ spy }: { spy: (v: unknown) => void }) {
  const [v, setV] = useState(emptyReason);
  return (
    <ReasonPicker
      kind="rental_cancel"
      value={v}
      onChange={(x) => {
        setV(x);
        spy(x);
      }}
    />
  );
}

describe('reasonPayload / reasonReady', () => {
  it('เลือกจากรายการ = พร้อม (รายละเอียดไม่บังคับ) · อื่น ๆ ต้องพิมพ์ ≥ 2 ตัว', () => {
    expect(reasonReady({ reasonId: 'r1', text: '' })).toBe(true);
    expect(reasonPayload({ reasonId: 'r1', text: ' โทรมา ' })).toEqual({ reasonId: 'r1', reason: 'โทรมา' });
    expect(reasonReady({ reasonId: OTHER_REASON, text: 'ก' })).toBe(false);
    expect(reasonPayload({ reasonId: OTHER_REASON, text: 'ฝนตก' })).toEqual({ reason: 'ฝนตก' });
    expect(reasonReady(emptyReason)).toBe(false);
  });
});

describe('ReasonPicker', () => {
  it('แสดงเฉพาะเหตุผลที่ไม่ซ่อนของชนิดนั้น + "อื่น ๆ" · แตะแล้วมีช่องรายละเอียด', async () => {
    get.mockResolvedValue({ data: [R('r1', 'ลูกค้าเปลี่ยนใจ'), R('r2', 'ซ่อนไว้', true), { ...R('r3', 'ส่วนลด'), kind: 'discount' }] });
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    const chip = await screen.findByRole('radio', { name: 'ลูกค้าเปลี่ยนใจ' });
    expect(screen.queryByRole('radio', { name: 'ซ่อนไว้' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'ส่วนลด' })).toBeNull();
    fireEvent.click(chip);
    expect(spy).toHaveBeenLastCalledWith({ reasonId: 'r1', text: '' });
    expect(screen.getByLabelText(/รายละเอียดเพิ่ม/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'อื่น ๆ' }));
    expect(screen.getByLabelText(/เหตุผล \(พิมพ์\)/)).toBeTruthy();
  });
});

describe('SlotGrid', () => {
  it('ช่องที่มีพาสปอร์ตอยู่เลือกไม่ได้ (เห็นชื่อ) · ช่องว่างแตะเลือกได้ · ช่องปิดใช้ไม่แสดง', () => {
    const onChange = vi.fn();
    const data = {
      slots: [
        { id: '1', label: 'A1', active: true, sortOrder: 1 },
        { id: '2', label: 'A2', active: true, sortOrder: 2 },
        { id: '3', label: 'A3', active: false, sortOrder: 3 },
      ],
      held: [{ slot: 'A2', rentalId: 'x', customerName: 'Anna S.' }],
    };
    render(<SlotGrid data={data} value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /A2/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Anna S.')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /A3/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'A1' }));
    expect(onChange).toHaveBeenCalledWith('A1');
  });
});
