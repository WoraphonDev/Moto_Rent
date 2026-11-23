// B6 · BIL-02/03 จ่าย/แจ้งโอน (ร้าน) · PLT-09 จับคู่เงินเข้า (ทีมงาน)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { OpsMeContext } from '../src/components/ops-me';
import type { PlatformInvoice } from '../src/lib/api-owner';
import type { OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/ops/payments', useParams: () => ({ id: 'inv1' }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('qrcode', () => ({ default: { toString: async () => '<svg></svg>' } }));
const { PaySection } = await import('../src/app/(app)/settings/billing/invoices/[id]/pay-section');
const { default: PaymentsPage } = await import('../src/app/ops/(shell)/payments/page');

const inv = (over: Partial<PlatformInvoice['payment']> = {}, status: PlatformInvoice['status'] = 'issued'): PlatformInvoice => ({
  id: 'inv1',
  period: '2026-10',
  number: 'SV-2569-10-0001',
  status,
  total: 85_200,
  issuedAt: '2026-11-03T02:00:00Z',
  dueAt: '2026-11-18T02:00:00Z',
  paidAt: status === 'paid' ? '2026-11-04T03:00:00Z' : null,
  provider: 'ผู้ให้บริการทดสอบ',
  lines: [],
  usageCount: 146,
  payment: { confirmed: 0, remaining: 85_200, disputed: 0, overdueDays: 0, pendingReport: null, lastRejected: null, confirmations: [], promptPay: { payload: '000201', id: 'xxxxxx5678', reference: 'SV2569100001', amount: 85_200 }, ...over },
});

const fetchMock = vi.fn();
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('B10 · ผู้จัดการดูบิลค่าบริการได้อย่างเดียว (Codex #8)', () => {
  it('ไม่มีปุ่มแจ้งโอน · บอกว่าเจ้าของเป็นคนแจ้ง · ยอดโต้แย้งไม่นับเลยกำหนด', async () => {
    render(<PaySection inv={inv({ overdueDays: 3, disputed: 600 })} onChange={vi.fn()} canReport={false} />);
    expect(screen.queryByRole('button', { name: 'แจ้งว่าโอนแล้ว' })).toBeNull();
    expect(screen.getByText(/เจ้าของร้านเป็นคนแจ้งโอน/)).toBeTruthy();
    expect(screen.getByText(/ยอดที่โต้แย้ง .* ไม่นับว่าเลยกำหนด/)).toBeTruthy();
  });
});

describe('PaySection (ร้าน)', () => {
  it('รอชำระ: QR + ผู้รับ + เลขปิดบางส่วน + อ้างอิง', async () => {
    render(<PaySection inv={inv()} onChange={vi.fn()} />);
    expect(await screen.findByRole('img', { name: /QR PromptPay/ })).toBeTruthy();
    expect(screen.getByText('ผู้ให้บริการทดสอบ')).toBeTruthy();
    expect(screen.getByText('xxxxxx5678')).toBeTruthy();
    expect(screen.getByText('SV2569100001')).toBeTruthy();
  });
  it('แจ้งแล้วรอตรวจ → ปุ่มแจ้งกดไม่ได้ · ปฏิเสธ → เห็นเหตุผล · บางส่วน → คงเหลือ · เลยกำหนด → ไม่จำกัดการใช้งาน', () => {
    render(<PaySection inv={inv({ pendingReport: { id: 'r', amount: 85_200, at: '2026-11-04T03:00:00Z' } })} onChange={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'แจ้งว่าโอนแล้ว' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    render(<PaySection inv={inv({ lastRejected: { amount: 85_200, at: '', reason: 'ไม่พบรายการ' }, confirmed: 80_000, remaining: 5_200, overdueDays: 3 })} onChange={vi.fn()} />);
    expect(screen.getByText(/"ไม่พบรายการ"/)).toBeTruthy();
    expect(screen.getByText(/คงเหลือ/)).toBeTruthy();
    expect(screen.getByText('เลยกำหนดชำระ 3 วัน')).toBeTruthy();
    expect(screen.getByText(/การใช้งานร้านไม่ถูกจำกัด/)).toBeTruthy();
  });
  it('ชำระแล้ว → ลิงก์ใบรับเงิน ไม่มี QR', () => {
    render(<PaySection inv={inv({ promptPay: null, remaining: 0, confirmed: 85_200 }, 'paid')} onChange={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'ใบรับเงิน' }).getAttribute('href')).toBe('/settings/billing/invoices/inv1/receipt');
    expect(screen.queryByRole('button', { name: 'แจ้งว่าโอนแล้ว' })).toBeNull();
  });
  it('แจ้งโอน: คำตอบหาย → "ไม่แน่ใจ" · ส่งอีกครั้งด้วยรหัสเดิม', async () => {
    const onChange = vi.fn();
    fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(new Response(JSON.stringify(inv({ pendingReport: { id: 'r', amount: 85_200, at: '' } })), { status: 200 }));
    render(<PaySection inv={inv()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'แจ้งว่าโอนแล้ว' }));
    fireEvent.click(screen.getByRole('button', { name: 'ส่งการแจ้งโอน' }));
    expect(await screen.findByText(/ไม่แน่ใจว่าส่งการแจ้งโอนถึงแล้ว/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ส่งอีกครั้ง' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const ids = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).clientId);
    expect(ids[0]).toBe(ids[1]);
  });
  it('แจ้งซ้ำขณะรอตรวจ (จากเครื่องอื่น) → ข้อความไทย', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'report_pending' }), { status: 409 }));
    render(<PaySection inv={inv()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'แจ้งว่าโอนแล้ว' }));
    fireEvent.click(screen.getByRole('button', { name: 'ส่งการแจ้งโอน' }));
    expect(await screen.findByText(/มีการแจ้งโอนที่รอทีมงานตรวจอยู่แล้ว/)).toBeTruthy();
  });
});

const me = (roles: OpsMe['operator']['roles']): OpsMe => ({ stage: 'full', expiresAt: '', operator: { id: 'op', username: 'op', displayName: 'แอน', roles } });
const open = { id: 'inv1', orgId: 'o1', shop: 'ไทรรี', number: 'SV-2569-10-0001', period: '2026-10', total: 85_200, confirmed: 0, remaining: 85_200, dueAt: '2026-11-18T02:00:00Z', reported: true };
const queue = { reported: [{ reportId: 'r1', invoice: open, amount: 85_200, transferredAt: '2026-11-04T03:40:00Z', bankRef: '···2211', hasSlip: true, reportedAt: '' }], notReported: [] };

describe('PLT-09 (ทีมงาน)', () => {
  it('ออกบิลดูคิวได้แต่ไม่มีปุ่มจับคู่/ปฏิเสธ', async () => {
    get.mockResolvedValue({ data: queue });
    render(
      <OpsMeContext.Provider value={me(['billing'])}>
        <PaymentsPage />
      </OpsMeContext.Provider>,
    );
    expect(await screen.findByText('ไทรรี')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'จับคู่เงินเข้า' })).toBeNull();
  });
  it('จับคู่: ยอดน้อยกว่า = บางส่วน · มากกว่าคงเหลือส่งไม่ได้ · รายการธนาคารเดิม → บอกว่าจับคู่กับบิลไหนแล้ว', async () => {
    get.mockResolvedValue({ data: queue });
    post.mockRejectedValueOnce(new ApiError(409, 'bank_entry_matched', { number: 'SV-2569-10-0009', by: 'เบน' }));
    render(
      <OpsMeContext.Provider value={me(['payments'])}>
        <PaymentsPage />
      </OpsMeContext.Provider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'จับคู่เงินเข้า' }));
    fireEvent.change(screen.getByLabelText('จำนวน (บาท)'), { target: { value: '800' } });
    expect(screen.getByText(/ยอดน้อยกว่าบิล 52/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('จำนวน (บาท)'), { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันเงินเข้า' }));
    expect(await screen.findByText(/มากกว่ายอดคงเหลือ/, { selector: '.field-error' })).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('จำนวน (บาท)'), { target: { value: '852' } });
    fireEvent.change(screen.getByLabelText('เลขอ้างอิงธนาคาร'), { target: { value: 'TX2211' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันเงินเข้า' }));
    expect(await screen.findByText(/ถูกจับคู่ไปแล้ว กับ SV-2569-10-0009 โดย เบน/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/v1/ops/invoices/inv1/confirm-payment', expect.objectContaining({ amount: 85_200, reference: 'TX2211', reportId: 'r1' }));
  });
});
