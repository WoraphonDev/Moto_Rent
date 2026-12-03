// เปิดยืนยันตัวตน 2 ชั้นทีละขั้น (mock ฐ–ฒ อนุมัติ 4 ธ.ค. 2569) · ผ่านการ์ดจริง (การ์ดเก็บรหัสตั้งค่าและรหัสสำรอง)
// มือถือ = ปุ่มเปิดในแอป (otpauth) · คอม = QR · รหัส 6 ช่องครบแล้วตรวจเอง · ปิด popup ก่อนเก็บรหัสสำรอง รหัสยังอยู่ในการ์ด
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', org: { name: 'ร้านทดลอง' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
const { TwoFactorCard } = await import('../src/components/totp');
const { clearPageCache } = await import('../src/components/ui');

const URI = 'otpauth://totp/Rental:owner?secret=JBSWY3DPEHPK3PXP&issuer=Rental';
const CODES = ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF', 'GGGG-HHHH', 'JJJJ-KKKK', 'LLLL-MMMM', 'NNNN-PPPP', 'QQQQ-RRRR'];
let enabled = false;
const setPhone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && (q.includes('max-width') || q.includes('coarse')), media: q, addEventListener() {}, removeEventListener() {} })) as never;
};
const card = () => render(<TwoFactorCard guard={(fn) => fn()} />);
const dialog = () => screen.findByRole('dialog', { name: 'เปิดยืนยันตัวตน 2 ชั้น' });

beforeEach(() => {
  enabled = false;
  clearPageCache();
  window.history.replaceState(null, '', '/settings/staff');
  get.mockReset();
  post.mockReset();
  setPhone(false);
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/setup') return { data: { typesCount: 1, assetsCount: 4, stickersPending: 0, totpEnabled: true, staffCount: 0, released: false } };
    if (url === '/v1/auth/2fa') return { data: { enabled, backupLeft: enabled ? 8 : 0, required: true } };
    throw new Error('unexpected ' + url);
  });
  post.mockImplementation(async (url: string, body?: { code?: string }) => {
    if (url === '/v1/auth/2fa/setup') return { data: { secret: 'JBSWY3DPEHPK3PXP', uri: URI } };
    if (url === '/v1/auth/2fa/enable') {
      if (body?.code !== '123456') throw new ApiError(400, 'totp_invalid');
      enabled = true;
      return { data: { backupCodes: CODES } };
    }
    throw new Error('unexpected ' + url);
  });
});
afterEach(cleanup);

describe('เปิด 2 ชั้นทีละขั้น', () => {
  it('คอม: QR + รหัสตั้งค่า → ผิดแล้วโฟกัสอยู่ที่ช่อง → ถูกครบ 6 ตัวตรวจเอง → รหัสสำรอง 8 ชุด ติ๊กแล้วจึงเสร็จ', async () => {
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    const dlg = await dialog();
    expect(await within(dlg).findByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
    expect(within(dlg).queryByRole('link', { name: /เปิดในแอปยืนยันตัวตน/ })).toBeNull();
    expect(within(dlg).getByLabelText('รหัสตั้งค่า').textContent).toBe('JBSW Y3DP EHPK 3PXP');
    expect(within(dlg).getByRole('img', { name: 'ขั้น 1 จาก 3' })).toBeTruthy();

    fireEvent.click(within(dlg).getByRole('button', { name: /สแกนแล้ว · ต่อไป/ }));
    const otp = (await within(dlg).findByLabelText('รหัส 6 หลักจากแอป')) as HTMLInputElement;
    // ไม่ตั้ง maxLength (วาง "123 456" แล้วเบราว์เซอร์ไม่ตัดเหลือ 5 ตัว)
    expect(otp.maxLength).toBe(-1);
    fireEvent.change(otp, { target: { value: '000000' } });
    expect(await within(dlg).findByRole('alert')).toBeTruthy();
    expect(otp.value).toBe('');
    expect(document.activeElement).toBe(otp);
    fireEvent.change(otp, { target: { value: '123 456' } });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/v1/auth/2fa/enable', { code: '123456' }));

    expect(await within(dlg).findByRole('heading', { name: 'เก็บรหัสสำรองไว้ 8 ชุด' })).toBeTruthy();
    expect(within(dlg).getAllByText(/^[A-Z]{4}-[A-Z]{4}$/)).toHaveLength(8);
    const done = within(dlg).getByRole('button', { name: 'เสร็จ' }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    fireEvent.click(within(dlg).getByLabelText('เก็บไว้ในที่ปลอดภัยแล้ว'));
    expect(await within(dlg).findByText('เปิด 2 ชั้นแล้ว')).toBeTruthy();
    expect(await within(dlg).findByText('ตั้งร้าน 5 จาก 7')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: /^เสร็จ/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // การ์ด: เปิดอยู่ · ไม่มีรหัสค้าง
    expect(await screen.findByText('เปิดอยู่')).toBeTruthy();
    expect(screen.queryByText('AAAA-BBBB')).toBeNull();
    // ขอรหัสตั้งค่าครั้งเดียว
    expect(post.mock.calls.filter((c) => c[0] === '/v1/auth/2fa/setup')).toHaveLength(1);
  });

  it('ปิด popup ที่ขั้นรหัสสำรองก่อนติ๊กเก็บ → รหัสยังแสดงในการ์ดจนกดเสร็จ', async () => {
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    const dlg = await dialog();
    fireEvent.click(await within(dlg).findByRole('button', { name: /ต่อไป/ }));
    fireEvent.change(await within(dlg).findByLabelText('รหัส 6 หลักจากแอป'), { target: { value: '123456' } });
    await within(dlg).findByRole('heading', { name: 'เก็บรหัสสำรองไว้ 8 ชุด' });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/แสดงครั้งเดียว ยังไม่ได้ยืนยันว่าเก็บแล้ว/)).toBeTruthy();
    expect(screen.getAllByText(/^[A-Z]{4}-[A-Z]{4}$/)).toHaveLength(8);
    fireEvent.click(screen.getByLabelText('เก็บไว้ในที่ปลอดภัยแล้ว'));
    fireEvent.click(screen.getByRole('button', { name: 'เสร็จ' }));
    expect(screen.queryByText('AAAA-BBBB')).toBeNull();
  });

  it('ปิด popup ที่ขั้น 1 แล้วเปิดใหม่ = ใช้รหัสตั้งค่าชุดเดิม (ไม่ขอใหม่ทับบัญชีที่เพิ่มในแอปแล้ว)', async () => {
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    await within(await dialog()).findByLabelText('รหัสตั้งค่า');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'เริ่มตั้งค่า' }));
    expect((await within(await dialog()).findByLabelText('รหัสตั้งค่า')).textContent).toBe('JBSW Y3DP EHPK 3PXP');
    expect(post.mock.calls.filter((c) => c[0] === '/v1/auth/2fa/setup')).toHaveLength(1);
  });

  it('มือถือ: ปุ่มเปิดในแอปเป็นลิงก์ otpauth · QR ซ่อนจนกดสแกนจากอีกเครื่อง · คัดลอกไม่ได้ = บอกให้พิมพ์เอง', async () => {
    setPhone(true);
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    const dlg = await dialog();
    const open = await within(dlg).findByRole('link', { name: /เปิดในแอปยืนยันตัวตน/ });
    expect(open.getAttribute('href')).toBe(URI);
    expect(within(dlg).queryByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeNull();
    fireEvent.click(within(dlg).getByRole('button', { name: /สแกน QR จากอีกเครื่อง/ }));
    expect(within(dlg).getByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
    expect(within(within(dlg).getByRole('region', { name: 'ยังไม่มีแอป (ฟรี)' })).getAllByRole('link')).toHaveLength(2);
    fireEvent.click(within(dlg).getByRole('button', { name: 'คัดลอกรหัสตั้งค่า' }));
    expect(await within(dlg).findByText(/คัดลอกไม่ได้ · พิมพ์รหัสด้านบนในแอปเอง/)).toBeTruthy();
  });

  it('เตรียมไม่สำเร็จ → บอก + ลองใหม่ · ยังไปขั้นต่อไปไม่ได้', async () => {
    post.mockRejectedValueOnce(new Error('network'));
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    const dlg = await dialog();
    expect(await within(dlg).findByRole('alert')).toBeTruthy();
    expect((within(dlg).getByRole('button', { name: /ต่อไป/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole('button', { name: 'ลองใหม่' }));
    expect(await within(dlg).findByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
  });
});

describe('ลิงก์จากการ์ดตั้งร้าน (?2fa=1)', () => {
  it('ยังไม่เปิด → เปิดขั้นตั้งค่าให้เลย · ล้าง query แต่คง query อื่น', async () => {
    window.history.replaceState(null, '', '/settings/staff?tab=x&2fa=1');
    card();
    expect(await dialog()).toBeTruthy();
    expect(window.location.search).toBe('?tab=x');
  });
  it('เปิดอยู่แล้ว → ไม่เปิด popup และล้าง query (ปิด 2 ชั้นทีหลังไม่เด้งเปิดเอง)', async () => {
    enabled = true;
    window.history.replaceState(null, '', '/settings/staff?2fa=1');
    card();
    expect(await screen.findByText('เปิดอยู่')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });
});
