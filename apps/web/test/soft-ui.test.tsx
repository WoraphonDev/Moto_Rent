// ชั้น "แบบนุ่ม" (เจ้าของเลือก 26 พ.ย. 2569 · mock login-soft / home-soft)
// หน้าเข้าระบบ: เครื่องที่จำชื่อไว้เหลือช่องรหัสผ่าน · "ไม่ใช่ฉัน" กลับไปกรอกชื่อ · รหัส 6 หลักครบแล้วส่งเอง
// กระดานรถ: แถบเวลาเช่าที่ใช้ไป
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rentalProgress } from '../src/lib/rental-progress';

const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: LoginPage } = await import('../src/app/login/page');

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

describe('หน้าเข้าระบบแบบนุ่ม', () => {
  it('เครื่องที่จำชื่อไว้: ไม่มีช่องชื่อ · ส่งชื่อที่จำไว้ · "ไม่ใช่ฉัน" กลับมาเป็นช่องชื่อว่าง', async () => {
    localStorage.setItem('rental.username', 'nok.front');
    post.mockResolvedValueOnce({ data: { status: 'device_pending', approvalCode: 'K7QN', expiresInSeconds: 600 } });
    const { unmount } = render(<LoginPage />);
    await screen.findByText('nok.front');
    expect(screen.queryByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน/), { target: { value: 'pw-1' } });
    fireEvent.submit(screen.getByLabelText(/^รหัสผ่าน/).closest('form')!);
    await screen.findByText('K7QN');
    expect(post).toHaveBeenCalledWith('/v1/auth/login', expect.objectContaining({ identifier: 'nok.front', password: 'pw-1' }));
    unmount();

    render(<LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ไม่ใช่ฉัน' }));
    const id = screen.getByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/) as HTMLInputElement;
    expect(id.value).toBe('');
  });

  it('รหัส 6 หลัก: ใส่ครบแล้วส่งเอง (ตัดตัวที่ไม่ใช่เลข) · ไม่ต้องกดยืนยัน', async () => {
    post.mockResolvedValueOnce({ data: { status: 'totp_required', pendingToken: 't', expiresInSeconds: 300 } });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/), { target: { value: 'boss' } });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน/), { target: { value: 'x' } });
    fireEvent.submit(screen.getByLabelText(/^รหัสผ่าน/).closest('form')!);
    const otp = (await screen.findByLabelText(/รหัส 6 หลักจากแอป/)) as HTMLInputElement;
    // jsdom ไม่มี requestSubmit แบบเบราว์เซอร์ทุกรุ่น → ส่งผ่าน submit ของฟอร์มก็พอ
    post.mockResolvedValueOnce({ data: { status: 'ok' } });
    fireEvent.change(otp, { target: { value: '48 19' } });
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.change(otp, { target: { value: '481902' } });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/v1/auth/login/totp', { code: '481902' }));
  });

  it('รหัส 6 หลักวางแบบมีช่องว่าง "123 456" ได้ (ช่องไม่ตัดความยาวก่อนล้างช่องว่าง)', async () => {
    post.mockResolvedValueOnce({ data: { status: 'totp_required', pendingToken: 't', expiresInSeconds: 300 } });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/), { target: { value: 'boss' } });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน/), { target: { value: 'x' } });
    fireEvent.submit(screen.getByLabelText(/^รหัสผ่าน/).closest('form')!);
    const otp = (await screen.findByLabelText(/รหัส 6 หลักจากแอป/)) as HTMLInputElement;
    expect(otp.maxLength).toBeGreaterThanOrEqual(7);
    post.mockResolvedValueOnce({ data: { status: 'ok' } });
    fireEvent.change(otp, { target: { value: '123 456' } });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/v1/auth/login/totp', { code: '123456' }));
  });
});

describe('rentalProgress', () => {
  const t0 = Date.parse('2026-11-26T00:00:00Z');
  const a = (over: object) => ({ rentalId: 'r1', startAt: '2026-11-26T00:00:00Z', dueAt: '2026-11-27T00:00:00Z', state: 'rented' as const, ...over });
  it('สัดส่วนเวลาที่ใช้ไป · เลยกำหนด = เต็ม · ไม่มีสัญญา/เวลาเริ่ม = ไม่มีแถบ', () => {
    expect(rentalProgress(a({}), t0 + 6 * 3600_000)).toBeCloseTo(0.25);
    expect(rentalProgress(a({}), t0 - 3600_000)).toBe(0);
    expect(rentalProgress(a({ state: 'overdue' }), t0)).toBe(1);
    expect(rentalProgress(a({ rentalId: null }), t0)).toBeNull();
    expect(rentalProgress(a({ startAt: null }), t0)).toBeNull();
    expect(rentalProgress(a({ startAt: '2026-11-28T00:00:00Z' }), t0)).toBeNull();
  });
});
