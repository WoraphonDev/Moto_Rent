// B8 · Q1-B อีเมล/กู้บัญชี · SUP-01 ขอความช่วยเหลือ · BIL-04 โต้แย้งยอดบิล · PLT-05 เรื่องช่วยเหลือฝั่งทีมงาน
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { OpsMeContext } from '../src/components/ops-me';
import type { OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/x', useParams: () => ({ id: 'c1', token: 't'.repeat(43) }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
let role = 'owner';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role, user: { id: 'u1', displayName: 'พี่ต้น' } } }) }));

const { default: RecoverPage } = await import('../src/app/recover/page');
const { default: AccountPage } = await import('../src/app/(app)/settings/account/page');
const { AccountBanners } = await import('../src/components/account-banners');
const { default: HelpPage } = await import('../src/app/(app)/help/page');
const { DisputeSection } = await import('../src/app/(app)/settings/billing/invoices/[id]/dispute-section');
const { default: OpsCase } = await import('../src/app/ops/(shell)/support/[id]/page');

const opsMe = (roles: OpsMe['operator']['roles']): OpsMe => ({ stage: 'full', expiresAt: '2026-11-23T10:00:00Z', operator: { id: 'op1', username: 'op', displayName: 'แอน', roles } });
const emailState = (over: object = {}) => ({ data: { email: 'ton@example.com', masked: 't***@example.com', verified: false, changedAt: null, pendingChange: null, mailEnabled: true, ...over } });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  push.mockReset();
  role = 'owner';
});
afterEach(cleanup);

describe('AUTH-06 ขอลิงก์กู้บัญชี', () => {
  it('ตอบเหมือนกันเสมอ (ไม่บอกว่ามีบัญชีหรือไม่) · บอกทาง LINE เมื่อไม่มีอีเมลที่ยืนยัน', async () => {
    get.mockResolvedValue({ data: { line: '@rentalhelp', hours: '08:30–20:00' } });
    post.mockResolvedValue({ data: { status: 'sent' } });
    render(<RecoverPage />);
    await screen.findByText(/@rentalhelp/);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้ หรือ อีเมลเจ้าของ/), { target: { value: 'nobody@example.com' } });
    fireEvent.submit(screen.getByLabelText(/ชื่อผู้ใช้ หรือ อีเมลเจ้าของ/).closest('form')!);
    await screen.findByText(/ถ้ามีบัญชีเจ้าของที่ยืนยันอีเมลไว้ เราส่งลิงก์ไปแล้ว/);
    expect(post).toHaveBeenCalledWith('/v1/auth/recovery', { identifier: 'nobody@example.com' });
  });
});

describe('ตั้งค่า › บัญชีของฉัน (V2SETEmail)', () => {
  it('ยังไม่ยืนยัน → ส่งลิงก์ยืนยันใหม่ได้', async () => {
    get.mockResolvedValue(emailState());
    post.mockResolvedValue({ data: { sent: true } });
    render(<AccountPage />);
    await screen.findByText('ยังไม่ยืนยัน');
    fireEvent.click(screen.getByRole('button', { name: 'ส่งลิงก์ยืนยัน' }));
    await screen.findByText(/ส่งลิงก์ยืนยันไปที่ t\*\*\*@example.com แล้ว/);
    expect(post).toHaveBeenCalledWith('/v1/auth/email/resend');
  });

  it('เปลี่ยนอีเมลต้องใส่รหัสผ่าน + รหัส 6 หลัก · อีเมลซ้ำแสดงที่ช่องอีเมล', async () => {
    get.mockResolvedValue(emailState({ verified: true }));
    post.mockRejectedValueOnce(new ApiError(409, 'email_taken'));
    render(<AccountPage />);
    await screen.findByText('ยืนยันแล้ว');
    fireEvent.click(screen.getByRole('button', { name: 'เปลี่ยนอีเมล' }));
    const submit = screen.getByRole('button', { name: 'ส่งลิงก์ยืนยันไปอีเมลใหม่' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('อีเมลใหม่'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่านปัจจุบัน'), { target: { value: 'pw-secret-1' } });
    fireEvent.change(screen.getByLabelText('รหัส 6 หลักจากแอป'), { target: { value: '12a3456' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await screen.findByText('อีเมลนี้ใช้กับบัญชีอื่นแล้ว');
    expect(post).toHaveBeenCalledWith('/v1/auth/email/change', { email: 'new@example.com', password: 'pw-secret-1', code: '123456' });
    expect(screen.getByLabelText('อีเมลใหม่').getAttribute('aria-invalid')).toBe('true');
  });

  it('พนักงาน/ผู้จัดการเข้าหน้านี้ไม่ได้', () => {
    role = 'manager';
    get.mockResolvedValue(emailState());
    render(<AccountPage />);
    expect(screen.getByText(/หน้านี้สำหรับเจ้าของร้าน/)).toBeTruthy();
  });
});

describe('แถบเตือนเจ้าของ', () => {
  it('มีคำขอกู้บัญชีค้าง → แถบแดง · ยกเลิกได้', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve(url === '/v1/auth/recovery-pending' ? { data: { pending: { requestedAt: '2026-11-23T02:00:00Z', waitUntil: '2026-11-26T02:00:00Z' } } } : emailState({ verified: true })),
    );
    post.mockResolvedValue({ data: { status: 'cancelled' } });
    render(<AccountBanners />);
    await screen.findByText('มีคำขอกู้บัญชีเจ้าของ');
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกคำขอ (ไม่ใช่ฉัน)' }));
    await screen.findByText(/ยกเลิกคำขอกู้บัญชีแล้ว/);
    expect(post).toHaveBeenCalledWith('/v1/auth/recovery-pending/cancel');
    expect(screen.queryByText('มีคำขอกู้บัญชีเจ้าของ')).toBeNull();
  });

  it('ยังไม่ยืนยันอีเมล → แถบเหลือง ลิงก์ไปหน้าบัญชี', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === '/v1/auth/recovery-pending' ? { data: { pending: null } } : emailState()));
    render(<AccountBanners />);
    await screen.findByText('ยังไม่ได้ยืนยันอีเมล');
    expect(screen.getByRole('link', { name: 'ยืนยันอีเมล' }).getAttribute('href')).toBe('/settings/account');
  });
});

describe('SUP-01 ขอความช่วยเหลือ', () => {
  it('เห็นช่องทาง LINE + คำเตือนห้ามส่งรหัสผ่าน/รูปพาสปอร์ต · สั้นกว่า 10 ตัวไม่ส่ง · ส่งแล้วไปหน้าเรื่อง', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === '/v1/support/contact' ? { data: { line: '@rentalhelp', hours: '08:30–20:00' } } : { data: { rows: [] } }));
    post.mockResolvedValue({ data: { id: 'c9', number: 'SUP-0009' } });
    render(<HelpPage />);
    await screen.findByText('@rentalhelp');
    expect(screen.getByText(/อย่าส่งรหัสผ่าน รหัส 6 หลัก หรือรูปพาสปอร์ตลูกค้า/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('เล่าปัญหา'), { target: { value: 'สั้น' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งเรื่อง' }));
    await screen.findByText('เล่าปัญหาอย่างน้อย 10 ตัวอักษร');
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('เรื่อง'), { target: { value: 'account' } });
    fireEvent.change(screen.getByLabelText('เล่าปัญหา'), { target: { value: 'พนักงานเข้าระบบไม่ได้ตั้งแต่เช้า' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งเรื่อง' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/help/c9'));
    expect(post).toHaveBeenCalledWith('/v1/support/cases', { topic: 'account', body: 'พนักงานเข้าระบบไม่ได้ตั้งแต่เช้า' });
  });
});

describe('BIL-04 โต้แย้งยอดบิล', () => {
  it('ยอดเกินยอดสุทธิไม่ส่ง · ส่งเป็นสตางค์', async () => {
    get.mockResolvedValue({ data: { rows: [] } });
    post.mockResolvedValue({ data: { id: 'c2', number: 'SUP-0002' } });
    render(<DisputeSection invoiceId="inv1" total={85_200} />);
    fireEvent.click(await screen.findByRole('button', { name: 'โต้แย้งยอด' }));
    fireEvent.change(screen.getByLabelText('ยอดที่โต้แย้ง (บาท)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('เหตุผล'), { target: { value: 'สัญญา R-0123 ยกเลิกแต่ยังนับ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งเรื่องโต้แย้ง' }));
    await screen.findByText(/ยอดที่โต้แย้งต้องไม่เกิน/);
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('ยอดที่โต้แย้ง (บาท)'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งเรื่องโต้แย้ง' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/support/cases', { topic: 'billing_dispute', invoiceId: 'inv1', amount: 600, body: 'สัญญา R-0123 ยกเลิกแต่ยังนับ' }));
  });

  it('B10 · ผู้จัดการ: ไม่มีปุ่มโต้แย้ง (Codex #8)', async () => {
    get.mockResolvedValue({ data: { rows: [] } });
    render(<DisputeSection invoiceId="inv1" total={85_200} canDispute={false} />);
    await screen.findByText(/ให้เจ้าของร้านเป็นคนโต้แย้ง/);
    expect(screen.queryByRole('button', { name: 'โต้แย้งยอด' })).toBeNull();
  });

  it('มีเรื่องโต้แย้งเปิดอยู่ → ไม่มีปุ่มเปิดซ้ำ บอกว่าไม่นับเลยกำหนด', async () => {
    get.mockResolvedValue({ data: { rows: [{ id: 'c2', number: 'SUP-0002', topic: 'billing_dispute', status: 'new', invoiceId: 'inv1', disputedAmount: 600, resolution: null }] } });
    render(<DisputeSection invoiceId="inv1" total={85_200} />);
    await screen.findByText(/ระหว่างนี้บิลนี้ไม่นับว่าเลยกำหนด/);
    expect(screen.queryByRole('button', { name: 'โต้แย้งยอด' })).toBeNull();
  });
});

describe('PLT-05 เรื่องช่วยเหลือ (ทีมงาน)', () => {
  const dispute = { id: 'c1', number: 'SUP-0002', orgId: 'o1', shop: 'ไทรรี', topic: 'billing_dispute', status: 'new', body: 'ยอดไม่ตรง', openedBy: 'พี่ต้น', openedRole: 'owner', invoiceId: 'inv1', disputedAmount: 600, resolution: null, assignee: null, createdAt: '2026-11-23T02:00:00Z', closedAt: null, messages: [] };

  it('ตัดสินข้อโต้แย้งต้องมีเหตุผล', async () => {
    get.mockResolvedValue({ data: dispute });
    render(
      <OpsMeContext.Provider value={opsMe(['billing'])}>
        <OpsCase />
      </OpsMeContext.Provider>,
    );
    await screen.findByText('SUP-0002');
    fireEvent.change(screen.getByLabelText('ตัดสินข้อโต้แย้ง'), { target: { value: 'accepted' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await screen.findByText('ใส่เหตุผลที่ร้านจะเห็นก่อนตัดสิน');
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValue({ data: { ...dispute, resolution: 'accepted', status: 'answered' } });
    fireEvent.change(screen.getByLabelText(/ตอบร้าน/), { target: { value: 'ตรวจแล้ว ยกเลิกจริง ปรับยอดให้' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/ops/support/c1', { body: 'ตรวจแล้ว ยกเลิกจริง ปรับยอดให้', resolution: 'accepted' }));
  });

  it('ตรวจรับชำระ/ซัพพอร์ตไม่เห็นช่องตัดสิน', async () => {
    get.mockResolvedValue({ data: dispute });
    render(
      <OpsMeContext.Provider value={opsMe(['payments', 'support'])}>
        <OpsCase />
      </OpsMeContext.Provider>,
    );
    await screen.findByText('SUP-0002');
    expect(screen.queryByLabelText('ตัดสินข้อโต้แย้ง')).toBeNull();
    expect(screen.getByLabelText(/ตอบร้าน/)).toBeTruthy();
  });
});
