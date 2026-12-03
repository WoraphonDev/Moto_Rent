// เปิดยืนยันตัวตน 2 ชั้นทีละขั้น (mock ฐ–ฒ อนุมัติ 4 ธ.ค. 2569)
// มือถือ = ปุ่มเปิดในแอป (otpauth) · คอม = QR · รหัส 6 ช่องครบแล้วตรวจเอง · รหัสสำรองต้องติ๊กเก็บแล้วก่อนเสร็จ · ?2fa=1 เปิดให้เลย
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', org: { name: 'ร้านทดลอง' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
const { TotpSetup } = await import('../src/components/totp-setup');
const { TwoFactorCard } = await import('../src/components/totp');

const URI = 'otpauth://totp/Rental:owner?secret=JBSWY3DPEHPK3PXP&issuer=Rental';
const CODES = ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF', 'GGGG-HHHH', 'JJJJ-KKKK', 'LLLL-MMMM', 'NNNN-PPPP', 'QQQQ-RRRR'];
const setPhone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  setPhone(false);
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/setup') return { data: { typesCount: 1, assetsCount: 4, stickersPending: 0, totpEnabled: true, staffCount: 0, released: false } };
    if (url === '/v1/auth/2fa') return { data: { enabled: false, backupLeft: 0, required: true } };
    throw new Error('unexpected ' + url);
  });
  post.mockImplementation(async (url: string) => {
    if (url === '/v1/auth/2fa/setup') return { data: { secret: 'JBSWY3DPEHPK3PXP', uri: URI } };
    throw new Error('unexpected ' + url);
  });
});
afterEach(cleanup);

describe('TotpSetup', () => {
  it('คอม: QR + คัดลอกรหัสตั้งค่า (ไม่มีปุ่มเปิดในแอป) → ใส่รหัสครบ 6 ตัวตรวจเอง → รหัสสำรอง ติ๊กแล้วจึงเสร็จ', async () => {
    const onEnabled = vi.fn();
    const onClose = vi.fn();
    render(<TotpSetup onEnabled={onEnabled} onClose={onClose} />);
    expect(await screen.findByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /เปิดในแอปยืนยันตัวตน/ })).toBeNull();
    expect(screen.getByLabelText('รหัสตั้งค่า').textContent).toBe('JBSW Y3DP EHPK 3PXP');
    expect(screen.getByRole('img', { name: 'ขั้น 1 จาก 3' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /สแกนแล้ว · ต่อไป/ }));
    post.mockImplementation(async (url: string, body: { code: string }) => {
      if (url === '/v1/auth/2fa/enable' && body.code === '123456') return { data: { backupCodes: CODES } };
      throw new ApiError(400, 'totp_invalid');
    });
    const otp = await screen.findByLabelText('รหัส 6 หลักจากแอป');
    // ใส่ผิด → บอก + ล้างช่อง
    fireEvent.change(otp, { target: { value: '000000' } });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((otp as HTMLInputElement).value).toBe('');
    expect(onEnabled).not.toHaveBeenCalled();
    // วางรหัสที่มีช่องว่างมาก็ได้ · ครบ 6 ตัวส่งเอง
    fireEvent.change(otp, { target: { value: '123 456' } });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/v1/auth/2fa/enable', { code: '123456' }));
    expect(onEnabled).toHaveBeenCalled();

    expect(await screen.findByText('เก็บรหัสสำรองไว้ 8 ชุด')).toBeTruthy();
    expect(screen.getAllByText(/^[A-Z]{4}-[A-Z]{4}$/)).toHaveLength(8);
    const done = screen.getByRole('button', { name: 'เสร็จ' }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('เก็บไว้ในที่ปลอดภัยแล้ว'));
    expect(await screen.findByText('เปิด 2 ชั้นแล้ว')).toBeTruthy();
    // ขั้นต่อไปคือเชิญพนักงาน (หน้าเดียวกัน) → ปุ่มเสร็จบอกให้ไปเชิญด้านล่าง
    expect(await screen.findByText('ตั้งร้าน 5 จาก 7')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^เสร็จ/ }));
    expect(onClose).toHaveBeenCalled();
  });

  it('มือถือ: ปุ่มเปิดในแอปเป็นลิงก์ otpauth · QR ซ่อนจนกดสแกนจากอีกเครื่อง · มีลิงก์โหลดแอป', async () => {
    setPhone(true);
    render(<TotpSetup onEnabled={vi.fn()} onClose={vi.fn()} />);
    const open = await screen.findByRole('link', { name: /เปิดในแอปยืนยันตัวตน/ });
    expect(open.getAttribute('href')).toBe(URI);
    expect(screen.queryByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /สแกน QR จากอีกเครื่อง/ }));
    expect(screen.getByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
    const apps = screen.getByRole('region', { name: 'ยังไม่มีแอป (ฟรี)' });
    expect(within(apps).getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /เพิ่มในแอปแล้ว · ต่อไป/ })).toBeTruthy();
  });

  it('เตรียมไม่สำเร็จ → บอก + ลองใหม่ · ยังไปขั้นต่อไปไม่ได้', async () => {
    post.mockRejectedValueOnce(new Error('network'));
    render(<TotpSetup onEnabled={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((screen.getByRole('button', { name: /ต่อไป/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByRole('img', { name: 'QR สำหรับสแกนด้วยแอปยืนยันตัวตน' })).toBeTruthy();
  });
});

describe('TwoFactorCard', () => {
  it('ยังไม่เปิด: ปุ่มเริ่มตั้งค่าเปิดขั้นตั้งค่าใน popup · มาจากการ์ดตั้งร้าน (?2fa=1) เปิดให้เลยแล้วล้าง query', async () => {
    window.history.replaceState(null, '', '/settings/staff?2fa=1');
    render(<TwoFactorCard guard={(fn) => fn()} />);
    expect(await screen.findByRole('dialog', { name: 'เปิดยืนยันตัวตน 2 ชั้น' })).toBeTruthy();
    expect(window.location.search).toBe('');
    cleanup();
    render(<TwoFactorCard guard={(fn) => fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'เริ่มตั้งค่า' }));
    expect(await screen.findByRole('dialog', { name: 'เปิดยืนยันตัวตน 2 ชั้น' })).toBeTruthy();
  });
});
