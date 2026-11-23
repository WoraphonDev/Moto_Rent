import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayCard } from '../src/app/(app)/bills/[id]/pay-card';
import type { Bill } from '../src/lib/api';

afterEach(cleanup);
const bill = { id: 'b1', status: 'open', balance: 100000 } as Bill; // ฿1,000 ค้าง
const submit = () => screen.getByRole('button', { name: /^รับ/ }) as HTMLButtonElement;

describe('F03 รับเงินแยกหลายวิธี: บอกแถวที่ยังไม่ครบ', () => {
  it('ยอดเต็มแถวเดียว → ไม่มีข้อความ · ปุ่มใช้ได้', () => {
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    expect(submit().disabled).toBe(false);
    expect(document.getElementById('pay-why')).toBeNull();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('กดแยกจ่ายเมื่อแถวแรกเต็มยอด → แถวใหม่ว่าง · บอกที่แถวนั้น (aria-describedby) และเหตุผลของปุ่ม · ลบแล้วกลับมาใช้ได้', async () => {
    const u = userEvent.setup();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click(screen.getByRole('button', { name: '+ แยกจ่ายอีกวิธี' }));
    const inputs = screen.getAllByRole('textbox');
    const row2 = inputs[1]!;
    expect(row2.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(row2.getAttribute('aria-describedby')!)!.textContent).toContain('ใส่จำนวนเงินของรายการนี้ หรือกด “ลบ”');
    expect(inputs[0]!.getAttribute('aria-invalid')).toBeNull();
    expect(submit().disabled).toBe(true);
    expect(submit().getAttribute('aria-describedby')).toBe('pay-why');
    expect(screen.getByRole('status').textContent).toContain('แก้จำนวนเงินในรายการ');
    await u.click(screen.getAllByRole('button', { name: 'ลบรายการจ่ายนี้' })[1]!);
    expect(submit().disabled).toBe(false);
  });

  it('รวมเกินยอดค้าง → บอกว่าเกินเท่าไร (กฎเดิม: ห้ามเกิน)', async () => {
    const u = userEvent.setup();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    const a = screen.getAllByRole('textbox')[0]!;
    await u.clear(a);
    await u.type(a, '1200');
    expect(submit().disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('เกินยอดค้าง');
  });
});
