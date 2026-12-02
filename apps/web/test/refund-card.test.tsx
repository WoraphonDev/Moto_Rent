// B1b · Q9 DAY-08 บันทึกคืนเงินลูกค้า
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Bill } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { RefundCard } = await import('../src/app/(app)/bills/[id]/refund-card');

const bill = (over: Partial<Bill> = {}): Bill => ({
  id: 'b1',
  status: 'open',
  receiptNo: null,
  paidAt: null,
  voidReason: null,
  customer: { id: 'c1', fullName: 'Lukas', hotelRoom: null, phone: null, checkoutDate: null },
  lines: [],
  payments: [],
  total: -70_000,
  paid: 0,
  balance: -70_000,
  refundDue: 70_000,
  refunds: [],
  refunded: 0,
  staffMayRefund: false,
  ...over,
});

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});
afterEach(cleanup);

describe('RefundCard', () => {
  it('ไม่มียอดต้องคืน → ไม่แสดง', () => {
    const { container } = render(<RefundCard bill={bill({ refundDue: 0, balance: 0 })} role="owner" onDone={vi.fn()} />);
    expect(container.textContent).toBe('');
  });

  it('พนักงาน + บิลที่ยกเลิกเกิน 15 นาที → บอกให้เจ้าของ/ผู้จัดการทำ ไม่มีปุ่ม', () => {
    render(<RefundCard bill={bill()} role="staff" onDone={vi.fn()} />);
    expect(screen.getByText(/ต้องคืนเงินลูกค้า/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'บันทึกคืนเงิน' })).toBeNull();
    expect(screen.getByText(/ให้เจ้าของหรือผู้จัดการบันทึกคืนเงิน/)).toBeTruthy();
  });

  it('พนักงาน + ยกเลิกภายใน 15 นาที → บันทึกได้', () => {
    render(<RefundCard bill={bill({ staffMayRefund: true })} role="staff" onDone={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'บันทึกคืนเงิน' })).toBeTruthy();
  });

  it('เกินยอด/ไม่มีเหตุผล → แจ้งตรงช่อง ไม่ส่ง · ถูกต้อง → ส่งพร้อม clientId', async () => {
    const onDone = vi.fn();
    post.mockResolvedValue({ data: bill({ status: 'paid', receiptNo: 'RC-1', refundDue: 0, balance: 0 }) });
    render(<RefundCard bill={bill()} role="manager" onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกคืนเงิน' }));
    fireEvent.change(screen.getByLabelText('จำนวนที่คืน (บาท)'), { target: { value: '800' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันคืนเงิน' }));
    expect(await screen.findByText(/คืนได้ไม่เกิน/)).toBeTruthy();
    expect(screen.getByText('เลือกหรือพิมพ์เหตุผล')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('จำนวนที่คืน (บาท)'), { target: { value: '700' } });
    fireEvent.change(await screen.findByLabelText(/เหตุผลที่คืนเงิน/), { target: { value: 'ยกเลิกสัญญา' } });
    fireEvent.click(screen.getByRole('button', { name: 'โอน' }));
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันคืนเงิน' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/v1/bills/b1/refunds', expect.objectContaining({ method: 'transfer', amount: 70_000, reason: 'ยกเลิกสัญญา', clientId: expect.any(String) }));
    expect(onDone.mock.calls[0]![1]).toContain('ใบเสร็จ RC-1');
  });

  it('คำตอบหาย → "ไม่แน่ใจ" · ตรวจผลเจอรหัสเดิมแล้ว = ไม่ส่งซ้ำ', async () => {
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(0, 'network_error'));
    render(<RefundCard bill={bill()} role="owner" onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกคืนเงิน' }));
    fireEvent.change(await screen.findByLabelText(/เหตุผลที่คืนเงิน/), { target: { value: 'ยกเลิก' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันคืนเงิน' }));
    expect(await screen.findByText(/ไม่แน่ใจว่าบันทึกคืนเงินสำเร็จหรือยัง/)).toBeTruthy();
    const sent = post.mock.calls[0]![1] as { clientId: string };
    get.mockResolvedValue({ data: bill({ refundDue: 0, refunds: [{ id: 'r1', method: 'cash', amount: 70_000, reason: 'ยกเลิก', clientId: sent.clientId, createdAt: '', by: 'x' }] }) });
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจผล' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(post).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0]![1]).toContain('ไม่ได้บันทึกซ้ำ');
  });

  it('ตรวจผลแล้วยังไม่มี → ส่งซ้ำด้วยรหัสเดิม', async () => {
    post.mockRejectedValueOnce(new ApiError(502, 'http_502')).mockResolvedValueOnce({ data: bill({ refundDue: 0, balance: 0 }) });
    get.mockResolvedValue({ data: bill() });
    render(<RefundCard bill={bill()} role="owner" onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกคืนเงิน' }));
    fireEvent.change(await screen.findByLabelText(/เหตุผลที่คืนเงิน/), { target: { value: 'ยกเลิก' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันคืนเงิน' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect((post.mock.calls[1]![1] as { clientId: string }).clientId).toBe((post.mock.calls[0]![1] as { clientId: string }).clientId);
  });
});
