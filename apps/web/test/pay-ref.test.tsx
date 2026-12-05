// ADR 0004 ขั้น 5 · รับเงินที่ไม่ใช่เงินสดต้องมีเลขอ้างอิง (สลิป / รหัสอนุมัติ) · เลขซ้ำบอกบิลเดิม
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), listQueued: async () => [], listQueuedStrict: async () => [] }));
const { PayCard } = await import('../src/app/(app)/bills/[id]/pay-card');
const { setOutboxOwner } = await import('../src/lib/offline');
const { ApiError } = await import('../src/lib/api');
type Bill = import('../src/lib/api').Bill;

beforeEach(() => {
  window.localStorage.clear();
  setOutboxOwner('u1', 'o1');
});
afterEach(() => {
  cleanup();
  post.mockReset();
  localStorage.clear();
});
const bill = { id: 'b1', status: 'open', balance: 100000 } as Bill;
const submit = () => screen.getByRole('button', { name: /^รับ/ }) as HTMLButtonElement;

describe('เลขอ้างอิงการรับเงิน', () => {
  it('เลือก PromptPay = ต้องใส่เลขก่อน · ส่งเลขที่ตัดเว้นวรรค/ขีดแล้ว ตัวใหญ่', async () => {
    const u = userEvent.setup();
    post.mockResolvedValue({ data: { ...bill, status: 'paid', balance: 0 } });
    const onDone = vi.fn();
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    await u.click(screen.getByRole('button', { name: 'PromptPay' }));
    const ref = screen.getByPlaceholderText('เลขอ้างอิงจากสลิป');
    // ยังไม่กด = คำใบ้สีเทา · กดตอนยังว่าง (mock p15) = ไม่ส่ง · คำใบ้กลายเป็นเหตุผลสีแดงที่บรรทัดเดิม
    expect(ref.getAttribute('aria-invalid')).toBeNull();
    expect(submit().disabled).toBe(false);
    await u.click(submit());
    expect(post).not.toHaveBeenCalled();
    expect(ref.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('textbox', { description: 'ใส่เลขอ้างอิงจากสลิป' })).toBe(ref);
    await u.type(ref, 'ab-12 34');
    expect(ref.getAttribute('aria-invalid')).toBeNull();
    await u.click(submit());
    await waitFor(() => expect(post).toHaveBeenCalled());
    const body = post.mock.calls[0]![1] as { payments: Array<{ method: string; reference?: string }> };
    expect(body.payments[0]).toMatchObject({ method: 'promptpay', reference: 'AB1234' });
  });
  it('บัตร = รหัสอนุมัติ · รูปแบบผิดบอกที่ช่อง', async () => {
    const u = userEvent.setup();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click(screen.getByRole('button', { name: 'บัตร' }));
    const ref = screen.getByPlaceholderText('รหัสอนุมัติ (APPR CODE)');
    await u.type(ref, 'ก1');
    expect(ref.getAttribute('aria-invalid')).toBe('true');
    await u.click(submit());
    await new Promise((r) => setTimeout(r, 30));
    expect(post).not.toHaveBeenCalled();
  });
  it('เลขซ้ำ (409) = บอกลูกค้า/ใบเสร็จของบิลเดิม', async () => {
    const u = userEvent.setup();
    post.mockRejectedValue(new ApiError(409, 'payment_reference_used', { customer: 'Lukas B.', receiptNo: 'R-0412' }));
    const onError = vi.fn();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click(screen.getByRole('button', { name: 'โอน' }));
    await u.type(screen.getByPlaceholderText('เลขอ้างอิงจากสลิป'), 'KBK0412');
    await u.click(submit());
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onError.mock.calls[0]![0]).toContain('Lukas B.');
    expect(onError.mock.calls[0]![0]).toContain('R-0412');
  });
});
