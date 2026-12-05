import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ส่งได้จริงถ้าผ่านตัวกัน (กล่องรอส่งว่าง · api.post เป็นตัวจับ) → "ไม่ส่ง" ในเทสต์นี้พิสูจน์ตัวกันของหน้า ไม่ใช่เพราะส่งพังเอง
const post = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), listQueued: async () => [], listQueuedStrict: async () => [] }));
const { PayCard } = await import('../src/app/(app)/bills/[id]/pay-card');
const { setOutboxOwner } = await import('../src/lib/offline');
type Bill = import('../src/lib/api').Bill;

beforeEach(() => {
  localStorage.clear();
  setOutboxOwner('u1', 'o1');
  post.mockResolvedValue({ data: { ...bill, status: 'paid', balance: 0 } });
});
afterEach(() => {
  cleanup();
  post.mockReset();
  localStorage.clear();
});
const bill = { id: 'b1', status: 'open', balance: 100000 } as Bill; // ฿1,000 ค้าง
const submit = () => screen.getByRole('button', { name: /^รับ/ }) as HTMLButtonElement;
const settle = () => new Promise((r) => setTimeout(r, 30));
const shaking = (el: Element) => el.closest('.field')!.classList.contains('shake');

describe('F03 รับเงินแยกหลายวิธี: บอกแถวที่ยังไม่ครบ', () => {
  it('ยอดเต็มแถวเดียว → ไม่มีข้อความผิด · ใต้ช่องเป็นคำใบ้สีเทา "ยอดค้าง" · กดแล้วส่ง', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(submit().disabled).toBe(false);
    expect(document.getElementById('pay-why')).toBeNull();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(screen.getByRole('textbox', { description: 'ยอดค้าง ฿1,000' })).toBeTruthy();
    // ตัวคุม: ทางส่งในเทสต์นี้ใช้งานได้จริง
    await u.click(submit());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('กดแยกจ่ายเมื่อแถวแรกเต็มยอด → แถวใหม่ว่าง บอกที่แถวนั้น · กด = ไม่ส่ง ไม่ขึ้นแถบแดงทั้งหน้า ช่องที่ผิดสั่นและได้โฟกัส · ลบแล้วหาย', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click(screen.getByRole('button', { name: '+ แยกจ่ายอีกวิธี' }));
    const inputs = screen.getAllByRole('textbox');
    const row2 = inputs[1]!;
    expect(row2.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(row2.getAttribute('aria-describedby')!)!.textContent).toContain('ใส่จำนวนเงินของรายการนี้ หรือกด “ลบ”');
    expect(inputs[0]!.getAttribute('aria-invalid')).toBeNull();
    // ช่องเลขอ้างอิงของแถวใหม่ยังไม่แดงจนกว่าจะกด
    const ref = screen.getByPlaceholderText('เลขอ้างอิงจากสลิป');
    expect(ref.getAttribute('aria-invalid')).toBeNull();
    expect(submit().disabled).toBe(false);
    await u.click(submit());
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(ref.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(shaking(row2)).toBe(true));
    expect(shaking(ref)).toBe(true);
    expect(shaking(inputs[0]!)).toBe(false);
    expect(document.activeElement).toBe(row2);
    await u.click(screen.getAllByRole('button', { name: 'ลบรายการจ่ายนี้' })[1]!);
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('กดแล้วยังผิด → แถวที่เพิ่มใหม่/แถวที่เปลี่ยนวิธีจ่าย ยังไม่แดงจนกว่าจะกดอีกครั้ง · แถวอื่นที่ยังผิดคงแดง', async () => {
    const u = userEvent.setup();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    const refs = () => screen.getAllByPlaceholderText('เลขอ้างอิงจากสลิป');
    await u.click(screen.getByRole('button', { name: 'PromptPay' }));
    await u.click(submit());
    expect(refs()[0]!.getAttribute('aria-invalid')).toBe('true');
    // เพิ่มแถว: แถวใหม่ (PromptPay ว่าง) ยังเทา · แถวแรกยังแดง
    await u.click(screen.getByRole('button', { name: '+ แยกจ่ายอีกวิธี' }));
    expect(refs()[1]!.getAttribute('aria-invalid')).toBeNull();
    expect(refs()[0]!.getAttribute('aria-invalid')).toBe('true');
    // กดวิธีเดิมซ้ำ = ไม่ล้าง · เปลี่ยนวิธีของแถวแรก = แถวแรกเริ่มใหม่ (เทา)
    await u.click(screen.getAllByRole('button', { name: 'PromptPay' })[0]!);
    expect(refs()[0]!.getAttribute('aria-invalid')).toBe('true');
    await u.click(screen.getAllByRole('button', { name: 'โอน' })[0]!);
    expect(refs()[0]!.getAttribute('aria-invalid')).toBeNull();
    await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it('แถวเดียวเกินยอดค้าง → คำใบ้ใต้ช่องกลายเป็นเหตุผลสีแดงที่บรรทัดเดิม (กฎเดิม: ห้ามเกิน) · กดแล้วไม่ส่ง', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    const onError = vi.fn();
    render(<PayCard bill={bill} onDone={onDone} onError={onError} />);
    const a = screen.getAllByRole('textbox')[0]!;
    await u.clear(a);
    await u.type(a, '1200');
    expect(a.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('textbox', { description: 'เกินยอดค้าง ฿200 · รับได้ไม่เกิน ฿1,000' })).toBe(a);
    expect(screen.queryByText(/^ยอดค้าง ฿1,000$/)).toBeNull();
    expect(document.getElementById('pay-why')).toBeNull();
    await u.click(submit());
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    await waitFor(() => expect(shaking(a)).toBe(true));
    await u.clear(a);
    await u.type(a, '1000');
    expect(a.getAttribute('aria-invalid')).toBeNull();
  });

  it('หลายแถวรวมเกินยอด → บอกรวมใต้ยอด (ไม่มีช่องเดียวให้ชี้) · กดแล้วไม่ส่ง', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    await u.click(screen.getByRole('button', { name: '+ แยกจ่ายอีกวิธี' }));
    await u.type(screen.getAllByRole('textbox')[1]!, '300');
    await u.type(screen.getByPlaceholderText('เลขอ้างอิงจากสลิป'), 'AB1234');
    expect(screen.getByRole('status').textContent).toContain('รวมเกินยอดค้าง ฿300');
    expect(submit().getAttribute('aria-describedby')).toBe('pay-why');
    await u.click(submit());
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
