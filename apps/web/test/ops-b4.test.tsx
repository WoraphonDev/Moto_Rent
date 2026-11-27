// B4 · หน้าทีมแพลตฟอร์ม (PLT-01/02/03/04/12)
import { cleanup, within, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { OpsMeContext } from '../src/components/ops-me';
import type { OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const replace = vi.fn();
let pathname = '/ops';
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => pathname,
  useParams: () => ({ id: '0190aaaa-0000-7000-8000-000000000001', token: 'tok_'.padEnd(40, 'x') }),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<object>()),
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) },
}));
vi.mock('qrcode', () => ({ default: { toString: async () => '<svg></svg>' } }));

const { default: LoginPage } = await import('../src/app/ops/login/page');
const { default: Shell } = await import('../src/app/ops/(shell)/layout');
const { default: ShopsPage } = await import('../src/app/ops/(shell)/shops/page');
const { default: ShopPage } = await import('../src/app/ops/(shell)/shops/[id]/page');
const { default: TeamPage } = await import('../src/app/ops/(shell)/team/page');

const meOf = (roles: OpsMe['operator']['roles'], id = 'op1'): OpsMe => ({
  stage: 'full',
  expiresAt: '2026-11-23T10:00:00.000Z',
  operator: { id, username: 'op.x', displayName: 'เบน', roles },
});
const withMe = (me: OpsMe, node: React.ReactNode) => <OpsMeContext.Provider value={me}>{node}</OpsMeContext.Provider>;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  replace.mockReset();
  pathname = '/ops';
  search = '';
});
afterEach(cleanup);

describe('PLT-01 เข้าระบบ', () => {
  beforeEach(() => {
    get.mockRejectedValue(new ApiError(401, 'unauthenticated'));
  });

  it('รหัสผ่านถูก → ขอรหัส 6 หลัก → เข้าแล้วไปภาพรวม', async () => {
    post.mockImplementation(async (url: string) => (url === '/v1/ops/auth/login' ? { data: { status: 'totp_required' } } : { data: { status: 'ok' } }));
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'op.admin' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: 'Ops-harbour-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'ต่อไป' }));
    const code = await screen.findByLabelText('รหัส 6 หลัก');
    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'เข้าระบบ' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/ops'));
    expect(post).toHaveBeenCalledWith('/v1/ops/auth/totp', { code: '123456' });
  });

  it('บัญชีใหม่ → ต้องตั้ง 2 ชั้นก่อน (แสดง QR + รหัส)', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/v1/ops/auth/login') return { data: { status: 'enroll_required' } };
      if (url === '/v1/ops/auth/enroll/start') return { data: { secret: 'ABCDEF', uri: 'otpauth://totp/x' } };
      return { data: { status: 'ok' } };
    });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'op.new' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: 'Ops-harbour-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'ต่อไป' }));
    expect(await screen.findByText('ต้องตั้งยืนยันตัวตน 2 ชั้นก่อนใช้งาน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'เริ่มตั้ง 2 ชั้น' }));
    expect(await screen.findByRole('img', { name: /QR/ })).toBeTruthy();
    // รหัสสำหรับพิมพ์เองอยู่ใน popup (เจ้าของ 27 พ.ย.: ดูรายละเอียด = popup)
    expect(screen.queryByText('ABCDEF')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'สแกนไม่ได้? พิมพ์รหัสนี้ในแอป' }));
    expect(within(screen.getByRole('dialog')).getByText('ABCDEF')).toBeTruthy();
  });

  it('รหัสผิด = ข้อความรวม + บอกการล็อก · ล้างช่องรหัสผ่าน · บัญชีถูกปิดบอกชัด', async () => {
    post.mockRejectedValueOnce(new ApiError(401, 'invalid_credentials'));
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'op.admin' } });
    const pw = screen.getByLabelText('รหัสผ่าน') as HTMLInputElement;
    fireEvent.change(pw, { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'ต่อไป' }));
    expect(await screen.findByText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง · ผิด 5 ครั้งล็อก 15 นาที')).toBeTruthy();
    expect(pw.value).toBe('');
    post.mockRejectedValueOnce(new ApiError(403, 'account_disabled'));
    fireEvent.change(pw, { target: { value: 'right-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'ต่อไป' }));
    expect(await screen.findByText('บัญชีนี้ถูกปิดแล้ว · ติดต่อผู้ดูแลแพลตฟอร์ม')).toBeTruthy();
  });

  it('ลิงก์ next ไปนอก /ops ไม่ได้', async () => {
    get.mockResolvedValue({ data: meOf(['admin']) });
    const loc = window.location;
    Object.defineProperty(window, 'location', { value: { ...loc, search: '?next=https://evil.example/x' }, configurable: true });
    render(<LoginPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/ops'));
    Object.defineProperty(window, 'location', { value: loc, configurable: true });
  });
});

describe('shell', () => {
  it('ยังไม่เข้าระบบ → ไปหน้าเข้าระบบทีมงาน (ไม่ใช่หน้าเข้าระบบร้าน)', async () => {
    pathname = '/ops/shops';
    get.mockRejectedValue(new ApiError(401, 'unauthenticated'));
    render(<Shell>หน้า</Shell>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/ops/login?next=%2Fops%2Fshops'));
  });
  it('ยังไม่ผ่าน 2 ชั้น → กลับหน้าเข้าระบบ', async () => {
    get.mockResolvedValue({ data: { ...meOf(['admin']), stage: 'totp' } });
    render(<Shell>หน้า</Shell>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/ops/login'));
  });
  it('ไม่ใช่ผู้ดูแล: ไม่มีเมนูทีมงาน · มีป้ายทีมแพลตฟอร์ม', async () => {
    get.mockResolvedValue({ data: meOf(['support']) });
    render(<Shell>หน้า</Shell>);
    expect(await screen.findByText('ทีมแพลตฟอร์ม')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ร้าน' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'ทีมงาน' })).toBeNull();
  });
});

const row = {
  orgId: '0190aaaa-0000-7000-8000-000000000001',
  name: 'ร้านตัวอย่าง ไทรรี',
  slug: 'sairee-bike',
  status: 'active',
  createdAt: '2026-10-01T00:00:00.000Z',
  readiness: { done: 2, total: 5, missing: ['types', 'fleet', 'staff'] },
  owner: { username: 'ton.sairee', displayName: 'พี่ต้น', totp: true },
  releasesMonth: 18,
  lastActiveAt: null,
};

describe('PLT-03 รายชื่อร้าน', () => {
  it('ผู้ดูแลเห็นคอลัมน์เจ้าของ · ออกบิลไม่เห็น', async () => {
    get.mockResolvedValue({ data: { rows: [row] } });
    render(withMe(meOf(['admin']), <ShopsPage />));
    expect(await screen.findByText('ร้านตัวอย่าง ไทรรี')).toBeTruthy();
    expect(screen.getByText('ton.sairee')).toBeTruthy();
    expect(screen.getByText('2/5')).toBeTruthy();
    cleanup();
    get.mockResolvedValue({ data: { rows: [{ ...row, owner: null }] } });
    render(withMe(meOf(['billing']), <ShopsPage />));
    expect(await screen.findByText('ร้านตัวอย่าง ไทรรี')).toBeTruthy();
    expect(screen.queryByText('ton.sairee')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'เจ้าของ' })).toBeNull();
  });
  it('ค้นไม่เจอ → บอกคำที่ค้น + วิธีค้น', async () => {
    search = 'q=zzz';
    get.mockResolvedValue({ data: { rows: [] } });
    render(withMe(meOf(['admin']), <ShopsPage />));
    expect(await screen.findByText('ไม่พบร้านที่ตรงกับ "zzz"')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/v1/ops/shops?q=zzz');
  });
  it('โหลดไม่สำเร็จ → บอกตรง ๆ + ลองใหม่', async () => {
    get.mockRejectedValueOnce(new ApiError(500, 'http_500')).mockResolvedValue({ data: { rows: [row] } });
    render(withMe(meOf(['admin']), <ShopsPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByText('ร้านตัวอย่าง ไทรรี')).toBeTruthy();
  });
});

const detail = {
  ...row,
  timezone: 'Asia/Bangkok',
  counts: { types: 0, assets: 0, members: 1, staff: 0, devicesApproved: 0 },
  firstReleaseAt: null,
  owner: { username: 'ton.sairee', displayName: 'พี่ต้น', phone: '•••• 5678', email: null, totp: true, backupCodesLeft: 8 },
};

describe('PLT-04 รายละเอียดร้าน', () => {
  it('ไม่มีปุ่มเปลี่ยนสถานะ/ระงับร้าน/เข้าระบบแทน · ผู้ดูแลเห็นแท็บเจ้าของ', async () => {
    get.mockResolvedValue({ data: detail });
    render(withMe(meOf(['admin']), <ShopPage />));
    expect(await screen.findByRole('heading', { name: /ร้านตัวอย่าง ไทรรี/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /สถานะ|ระงับ|เข้าระบบแทน/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'เจ้าของและการติดต่อ' }));
    expect(screen.getByText(/•••• 5678/)).toBeTruthy();
    expect(screen.getByText('เปิดแล้ว · รหัสสำรองเหลือ 8')).toBeTruthy();
  });
  it('ออกบิล: ไม่มีแท็บเจ้าของ/โน้ต/ประวัติ · มีแท็บการใช้งาน', async () => {
    get.mockResolvedValue({ data: { ...detail, owner: null } });
    render(withMe(meOf(['billing']), <ShopPage />));
    await screen.findByRole('heading', { name: /ร้านตัวอย่าง ไทรรี/ });
    expect(screen.queryByRole('tab', { name: 'เจ้าของและการติดต่อ' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'โน้ตภายใน' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'การใช้งาน' })).toBeTruthy();
  });
  it('โน้ตว่าง → แจ้งตรงช่อง ไม่ส่ง', async () => {
    get.mockImplementation(async (url: string) => (url.endsWith('/notes') ? { data: { rows: [] } } : { data: detail }));
    render(withMe(meOf(['support']), <ShopPage />));
    fireEvent.click(await screen.findByRole('tab', { name: 'โน้ตภายใน' }));
    fireEvent.click(await screen.findByRole('button', { name: 'บันทึกโน้ต' }));
    expect(await screen.findByText('พิมพ์โน้ตก่อนบันทึก')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

const team = {
  rows: [
    { id: 'op1', username: 'op.admin', displayName: 'ผู้ดูแล', roles: ['admin'], totp: true, lastLoginAt: null, disabled: false, createdAt: '' },
    { id: 'op2', username: 'op.ben', displayName: 'เบน', roles: ['support'], totp: true, lastLoginAt: null, disabled: false, createdAt: '' },
  ],
  invitations: [],
};

describe('PLT-12 ทีมงาน', () => {
  it('ไม่ใช่ผู้ดูแล → บอกว่าหน้านี้สำหรับผู้ดูแล + ลิงก์ประวัติของฉัน', () => {
    render(withMe(meOf(['payments']), <TeamPage />));
    expect(screen.getByText('หน้านี้สำหรับผู้ดูแลแพลตฟอร์ม')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดูประวัติของฉัน' })).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });
  it('ผู้ดูแลคนเดียว: ไม่มีปุ่มปิดบัญชีตัวเอง · ถอดบทบาทผู้ดูแลถูกห้ามในฟอร์ม', async () => {
    get.mockResolvedValue({ data: team });
    render(withMe(meOf(['admin'], 'op1'), <TeamPage />));
    expect(await screen.findByText('บัญชีของคุณ')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'ปิดบัญชี' })).toHaveLength(1);
    fireEvent.click(screen.getAllByRole('button', { name: 'แก้บทบาท' })[0]!);
    fireEvent.click(screen.getByRole('checkbox', { name: 'ผู้ดูแลแพลตฟอร์ม' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'ซัพพอร์ต' }));
    expect(screen.getByText('ต้องมีผู้ดูแลแพลตฟอร์มที่ใช้งานอยู่อย่างน้อย 1 คน')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'บันทึกบทบาท' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('เชิญ: ชื่อผู้ใช้ผิดรูปแบบแจ้งตรงช่อง · ชื่อซ้ำจาก server แจ้งตรงช่อง · สำเร็จแสดงลิงก์ครั้งเดียว', async () => {
    get.mockResolvedValue({ data: team });
    render(withMe(meOf(['admin'], 'op1'), <TeamPage />));
    fireEvent.click(await screen.findByRole('button', { name: '+ เชิญทีมงาน' }));
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('ชื่อที่แสดง'), { target: { value: 'แอน' } });
    fireEvent.click(screen.getByRole('button', { name: 'สร้างลิงก์เชิญ' }));
    expect(await screen.findByText(/ชื่อผู้ใช้ 3–32 ตัว/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(new ApiError(409, 'username_taken'));
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'op.ben' } });
    fireEvent.click(screen.getByRole('button', { name: 'สร้างลิงก์เชิญ' }));
    expect(await screen.findByText(/ชื่อผู้ใช้นี้มีทีมงานใช้แล้ว/)).toBeTruthy();
    post.mockResolvedValueOnce({ data: { url: 'http://x/ops/invite/abc' } });
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ทีมงาน'), { target: { value: 'op.ann' } });
    fireEvent.click(screen.getByRole('button', { name: 'สร้างลิงก์เชิญ' }));
    expect(await screen.findByText('http://x/ops/invite/abc')).toBeTruthy();
    expect(screen.getByText(/แสดงครั้งเดียว/)).toBeTruthy();
  });
  it('ปิดบัญชีต้องมีเหตุผล', async () => {
    get.mockResolvedValue({ data: team });
    render(withMe(meOf(['admin'], 'op1'), <TeamPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'ปิดบัญชี' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(dialog.querySelector('button.btn-danger')!);
    expect(await screen.findByText('ใส่เหตุผล')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});
