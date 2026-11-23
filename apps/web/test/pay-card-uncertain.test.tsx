// B1 · FIX-DAY-08a/b รับเงิน: รหัสรายการ (clientId) สร้างครั้งเดียวต่อการกดหนึ่งรอบ · ผลไม่แน่นอน = "ไม่แน่ใจ" ไม่ใช่สำเร็จ/แดง
// แบบที่อนุมัติ: canvas หน้า p13 · DAY-08 (สถานะ กรอก / ไม่แน่ใจ / ตรวจ: มีแล้ว / ตรวจ: ยังไม่ถึง / รอส่ง)
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Bill } from '../src/lib/api';

const post = vi.fn();
const get = vi.fn();
const queued = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), listQueued: () => queued(), listQueuedStrict: () => queued() }));

const { setOutboxOwner } = await import('../src/lib/offline');
const { PayCard } = await import('../src/app/(app)/bills/[id]/pay-card');

const bill = { id: '11111111-1111-4111-8111-111111111111', status: 'open', balance: 70_000, payments: [] } as unknown as Bill;
const sentIds = (call: number) => (post.mock.calls[call]![1] as { payments: Array<{ clientId: string }> }).payments.map((p) => p.clientId);

beforeEach(() => {
  // มีคนเข้าระบบอยู่ (เหมือนในแอปจริง) · รายการค้างในเครื่องผูกกับคนนี้
  window.localStorage.clear();
  setOutboxOwner('u1', 'o1');
  post.mockReset();
  get.mockReset();
  queued.mockReset();
  queued.mockResolvedValue([]);
});
afterEach(cleanup);

describe('FIX-DAY-08a/b', () => {
  it('คำตอบไม่ครบ → "ไม่แน่ใจ" · ไม่เรียก onDone/onError · ซ่อนปุ่มรับเงินใหม่', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    const onError = vi.fn();
    post.mockRejectedValueOnce(new ApiError(200, 'response_incomplete'));
    render(<PayCard bill={bill} onDone={onDone} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    expect(await screen.findByText('ไม่แน่ใจว่ารับเงินสำเร็จหรือยัง')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^รับ/ })).toBeNull();
    expect(sentIds(0)[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ตรวจยอดล่าสุด: บิลมีรายการ clientId นี้แล้ว → สำเร็จ "ไม่ได้บันทึกซ้ำ" · ไม่ส่งรับเงินอีก', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(502, 'http_502'));
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    await screen.findByText('ไม่แน่ใจว่ารับเงินสำเร็จหรือยัง');
    const id = sentIds(0)[0]!;
    const fresh = { ...bill, status: 'paid', balance: 0, payments: [{ id: 'p1', method: 'cash', amount: 70_000, clientId: id }] };
    get.mockResolvedValueOnce({ data: fresh });
    await u.click(screen.getByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(fresh, 'already'));
    expect(get).toHaveBeenCalledWith(`/v1/bills/${bill.id}`);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ตรวจแล้วยังไม่ถึงระบบ → "ส่งอีกครั้ง (รายการเดิม)" ใช้ clientId เดิม', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(200, 'response_incomplete'));
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    await screen.findByText('ไม่แน่ใจว่ารับเงินสำเร็จหรือยัง');
    get.mockResolvedValueOnce({ data: bill });
    await u.click(screen.getByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    expect(await screen.findByText('ระบบยังไม่มีรายการนี้')).toBeTruthy();
    post.mockResolvedValueOnce({ data: { ...bill, balance: 0, status: 'paid' } });
    await u.click(screen.getByRole('button', { name: 'ส่งอีกครั้ง (รายการเดิม)' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(sentIds(1)).toEqual(sentIds(0));
  });

  it('ถูกปฏิเสธแน่นอน (400) → แจ้ง error · กดใหม่ได้รหัสใหม่ (รายการใหม่)', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    post.mockRejectedValueOnce(new ApiError(400, 'overpayment', { balance: 0 }));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    post.mockResolvedValueOnce({ data: bill });
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(sentIds(1)[0]).not.toBe(sentIds(0)[0]);
  });

  it('เน็ตหลุด เก็บรอส่ง → "รอส่ง · ยังไม่ยืนยันกับระบบ" สีเหลือง · ไม่ใช่ error · ซ่อนฟอร์ม', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    // เหมือนของจริง: api.post เก็บคำขอเข้ากล่องรอส่งก่อนโยน queued_offline
    post.mockImplementationOnce(async (path: string, body: unknown) => {
      queued.mockResolvedValue([{ id: 'q1', path, body, label: 'รับเงิน', createdAt: 0, attempts: 0 }]);
      throw new ApiError(0, 'queued_offline');
    });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /^รับ/ }));
    const box = await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ');
    expect(box.closest('.alert-warn')).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^รับ/ })).toBeNull();
  });

  it('เปิดหน้าบิลที่มีรับเงินรอส่งในเครื่อง → แสดงรอส่งแทนฟอร์ม (กันรับซ้ำ)', async () => {
    queued.mockResolvedValue([{ id: 'q1', path: `/v1/bills/${bill.id}/payments`, body: {}, label: 'รับเงิน', createdAt: 0, attempts: 0 }]);
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^รับ/ })).toBeNull();
  });
});
