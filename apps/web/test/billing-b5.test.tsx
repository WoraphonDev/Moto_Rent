// B5 · PLT-07 ออกบิล · PLT-08 ปรับยอด · BIL-01 บิลที่ออกแล้ว
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { OpsMeContext } from '../src/components/ops-me';
import type { OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
const replace = vi.fn();
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/ops/billing',
  useParams: () => ({ id: 'inv1' }),
}));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', user: { id: 'u1', displayName: 'พี่ต้น' } } }) }));

const { default: BillingPage } = await import('../src/app/ops/(shell)/billing/page');
const { default: InvoicePage } = await import('../src/app/ops/(shell)/billing/invoices/[id]/page');
const { default: ShopBilling } = await import('../src/app/(app)/settings/billing/page');

const me = (roles: OpsMe['operator']['roles']): OpsMe => ({ stage: 'full', expiresAt: '2026-11-23T10:00:00Z', operator: { id: 'op1', username: 'op', displayName: 'แอน', roles } });
const wrap = (roles: OpsMe['operator']['roles'], node: React.ReactNode) => <OpsMeContext.Provider value={me(roles)}>{node}</OpsMeContext.Provider>;

const periods = { current: { period: '2026-11', label: 'พ.ย. 2569' }, previous: { period: '2026-10', label: 'ต.ค. 2569', issued: false }, rows: [] };
const pv = {
  period: '2026-10',
  label: 'ต.ค. 2569',
  fingerprint: 'f'.repeat(64),
  shops: [
    { orgId: 'o1', name: 'ไทรรี', timezone: 'Asia/Bangkok', eligible: true, eligibleAt: '', invoice: null, releases: 144, reversals: 2, late: 0, pendingAdjustments: 0, total: 85_200, carryForward: 0, events: 146 },
    { orgId: 'o2', name: 'ทดลองใหม่', timezone: 'Asia/Bangkok', eligible: true, eligibleAt: '', invoice: null, releases: 0, reversals: 0, late: 0, pendingAdjustments: 0, total: 0, carryForward: 0, events: 0 },
  ],
  totals: { toIssue: 1, zero: 0, noUsage: 1, notEligible: 0, issued: 0, amount: 85_200, releases: 142 },
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  replace.mockReset();
  search = '';
  get.mockImplementation(async (url: string) => (url === '/v1/ops/billing/periods' ? { data: periods } : { data: pv }));
});
afterEach(cleanup);

describe('PLT-07', () => {
  it('ตรวจก่อนออก: ร้านไม่มีการเช่า = ไม่ออกบิล · ซัพพอร์ตไม่มีสิทธิ์', async () => {
    render(wrap(['billing'], <BillingPage />));
    expect(await screen.findByText('ไทรรี')).toBeTruthy();
    expect(screen.getByText('ไม่มีการเช่า · ไม่ออกบิล')).toBeTruthy();
    cleanup();
    render(wrap(['support'], <BillingPage />));
    expect(screen.getByText(/หน้านี้สำหรับผู้ดูแล/)).toBeTruthy();
  });

  it('ตรวจรับชำระดูได้แต่ไม่มีปุ่มออกบิล', async () => {
    render(wrap(['payments'], <BillingPage />));
    await screen.findByText('ไทรรี');
    expect(screen.queryByRole('button', { name: /ออกบิล ต.ค. 2569/ })).toBeNull();
  });

  it('ต้องพิมพ์ชื่อเดือนตรง · ยอดเปลี่ยนหลังตรวจ → ตรวจใหม่ให้', async () => {
    render(wrap(['billing'], <BillingPage />));
    fireEvent.click(await screen.findByRole('button', { name: /ออกบิล ต.ค. 2569/ }));
    fireEvent.change(screen.getByLabelText(/พิมพ์ "ต.ค. 2569"/), { target: { value: 'ต.ค.' } });
    fireEvent.click(screen.getByRole('button', { name: 'ออกบิล' }));
    expect(await screen.findByText('พิมพ์ "ต.ค. 2569" ให้ตรง')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(new ApiError(409, 'preview_stale'));
    fireEvent.change(screen.getByLabelText(/พิมพ์ "ต.ค. 2569"/), { target: { value: 'ต.ค. 2569' } });
    fireEvent.click(screen.getByRole('button', { name: 'ออกบิล' }));
    expect(await screen.findByText(/ตรวจใหม่ให้แล้ว/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/v1/ops/billing/periods/2026-10/issue', { confirm: 'ต.ค. 2569', fingerprint: pv.fingerprint });
  });

  it('ออกบิลสำเร็จ / กดซ้ำได้ชุดเดิม', async () => {
    post.mockResolvedValueOnce({ data: { ...pv, created: 1 } });
    render(wrap(['admin'], <BillingPage />));
    fireEvent.click(await screen.findByRole('button', { name: /ออกบิล ต.ค. 2569/ }));
    fireEvent.change(screen.getByLabelText(/พิมพ์ "ต.ค. 2569"/), { target: { value: 'ต.ค. 2569' } });
    fireEvent.click(screen.getByRole('button', { name: 'ออกบิล' }));
    expect(await screen.findByText(/ออกบิล ต.ค. 2569 แล้ว 1 ใบ/)).toBeTruthy();
  });
});

const invoice = {
  id: 'inv1',
  orgId: 'o1',
  shop: 'ไทรรี',
  period: '2026-10',
  label: 'ต.ค. 2569',
  number: 'SV-2569-10-0001',
  timezone: 'Asia/Bangkok',
  status: 'paid',
  total: 85_200,
  issuedAt: '2026-11-03T02:00:00Z',
  dueAt: '2026-11-18T02:00:00Z',
  paidAt: null,
  lines: [{ id: 'l1', kind: 'release', description: 'ปล่อยรถ 144 คัน × 6', quantity: 144, amount: 86_400, reason: null, reference: null, createdAt: '' }],
  usage: [],
  pendingAdjustments: [],
  history: [{ at: '2026-11-03T02:00:00Z', action: 'invoice.issued', by: 'ผู้ดูแล', detail: null }],
  payments: [],
};

describe('PLT-08', () => {
  it('บิลชำระแล้ว: ปรับยอดลงบิลถัดไป · ต้องมีเหตุผล', async () => {
    get.mockResolvedValue({ data: invoice });
    post.mockResolvedValue({ data: { applied: 'next', invoice: { ...invoice, pendingAdjustments: [{ id: 'p', amount: -600, reason: 'ปล่อยซ้ำ', reference: null, appliedInvoiceId: null, createdAt: '' }] } } });
    render(wrap(['billing'], <InvoicePage />));
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับยอด' }));
    expect(screen.getByText(/ลงในบิลถัดไปของร้าน/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('จำนวน (บาท)'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการปรับยอด' }));
    expect(await screen.findByText('ใส่เหตุผลอย่างน้อย 3 ตัวอักษร')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('เหตุผล (บังคับ)'), { target: { value: 'ปล่อยซ้ำ' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการปรับยอด' }));
    expect(await screen.findByText(/ลงในบิลถัดไป เพราะบิลนี้ชำระแล้ว/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/v1/ops/invoices/inv1/adjustments', { direction: 'credit', amount: 600, reason: 'ปล่อยซ้ำ' });
  });

  it('ตรวจรับชำระไม่มีปุ่มปรับยอด', async () => {
    get.mockResolvedValue({ data: invoice });
    render(wrap(['payments'], <InvoicePage />));
    await screen.findByText(/SV-2569-10-0001/);
    expect(screen.queryByRole('button', { name: 'ปรับยอด' })).toBeNull();
  });
});

describe('BIL-01 ร้าน', () => {
  const usage = { month: '2026-11', feePerRelease: 600, amount: 10_800, billableReleases: 18, extensions: 3, freeCancellations: 0, perDay: [], events: [], history: [] };
  it('บิลรอชำระขึ้นด้านบน + รายการบิลที่ออกแล้ว · ไม่มีข้อความ "แจ้งเจ้าของแล้วทุกครั้ง"', async () => {
    get.mockImplementation(async (url: string) =>
      url.startsWith('/v1/billing/invoices')
        ? { data: { rows: [{ id: 'inv1', period: '2026-10', number: 'SV-2569-10-0001', status: 'issued', total: 85_200, issuedAt: '2026-11-03T02:00:00Z', dueAt: '2026-11-18T02:00:00Z', paidAt: null, releases: 142 }] } }
        : { data: usage },
    );
    render(<ShopBilling />);
    expect(await screen.findByText(/รอชำระ$/, { selector: 'b' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดูบิล' }).getAttribute('href')).toBe('/settings/billing/invoices/inv1');
    expect(screen.getByText('SV-2569-10-0001 · 142 คัน')).toBeTruthy();
    expect(screen.queryByText('แจ้งเจ้าของแล้วทุกครั้ง')).toBeNull();
    expect(get).toHaveBeenCalledWith('/v1/owner/usage');
  });
  it('ยังไม่มีบิล → บอกว่าบิลแรกออกเมื่อไร', async () => {
    get.mockImplementation(async (url: string) => (url.startsWith('/v1/billing/invoices') ? { data: { rows: [] } } : { data: usage }));
    render(<ShopBilling />);
    expect(await screen.findByText(/บิลแรกออกหลังสิ้นเดือนที่มีการปล่อยรถ/)).toBeTruthy();
  });
});
