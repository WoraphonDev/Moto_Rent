// B2 · FIX-AUTH-01 ลิงก์ "เข้าไม่ได้?" อยู่ทุกขั้นของการเข้าระบบ · AUTH-05 /login/help เลือกว่าเป็นใคร
// ทางของเจ้าของที่เสียทั้งรหัสและ 2 ชั้น (AUTH-06) ยังรอ Q1 → บอกตรง ๆ ว่ายังไม่เปิด ไม่มีปุ่มตั้งรหัสใหม่ให้เจ้าของเอง
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: LoginPage } = await import('../src/app/login/page');
const { default: HelpPage } = await import('../src/app/login/help/page');

beforeEach(() => post.mockReset());
afterEach(cleanup);

const helpLink = () => screen.getByRole('link', { name: /เข้าไม่ได้\?/ });

describe('FIX-AUTH-01', () => {
  it('ฟอร์มเข้าระบบมีลิงก์ "เข้าไม่ได้?" ไป /login/help (แทนตัวหนังสือเฉย ๆ)', () => {
    render(<LoginPage />);
    expect(helpLink().getAttribute('href')).toBe('/login/help');
    expect(screen.queryByText('ลืมรหัส? ขอลิงก์ใหม่จากเจ้าของร้าน')).toBeNull();
  });

  it('ขั้นรอเจ้าของอนุมัติ และขั้นใส่รหัส 6 หลัก ก็มีลิงก์', async () => {
    post.mockResolvedValueOnce({ data: { status: 'device_pending', approvalCode: 'K7QN', expiresInSeconds: 600, deviceId: 'd1', pendingToken: 't' } });
    const { unmount } = render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/), { target: { value: 'nid' } });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน/), { target: { value: 'x' } });
    fireEvent.submit(screen.getByLabelText(/^รหัสผ่าน/).closest('form')!);
    await screen.findByText('K7QN');
    expect(helpLink()).toBeTruthy();
    unmount();
    post.mockResolvedValueOnce({ data: { status: 'totp_required', pendingToken: 't', expiresInSeconds: 300 } });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้ หรือ เบอร์โทร/), { target: { value: 'ton' } });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน/), { target: { value: 'x' } });
    fireEvent.submit(screen.getByLabelText(/^รหัสผ่าน/).closest('form')!);
    await screen.findByText(/ใช้รหัสสำรอง/);
    expect(helpLink()).toBeTruthy();
  });
});

describe('AUTH-05 /login/help', () => {
  it('3 ทาง · พนักงาน → ขั้นตอนขอลิงก์จากเจ้าของ', () => {
    render(<HelpPage />);
    expect(screen.getByRole('button', { name: /ฉันเป็นพนักงาน หรือผู้จัดการ/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ฉันเป็นพนักงาน หรือผู้จัดการ/ }));
    expect(screen.getByText('ขอให้เจ้าของร้านส่งลิงก์ตั้งรหัสใหม่')).toBeTruthy();
    expect(screen.getByText(/ทีมผู้ให้บริการตั้งรหัสให้พนักงานไม่ได้/)).toBeTruthy();
  });

  it('เจ้าของมีรหัสสำรอง → ขั้นตอนใช้รหัสสำรอง · "ไม่มีรหัสสำรองแล้ว" ไปทางที่ 3', () => {
    render(<HelpPage />);
    fireEvent.click(screen.getByRole('button', { name: /แต่ยังมีรหัสสำรอง/ }));
    expect(screen.getByText('ใช้รหัสสำรองแทนรหัส 6 หลัก')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ไม่มีรหัสสำรองแล้ว' }));
    expect(screen.getByRole('link', { name: 'ขอลิงก์กู้บัญชีทางอีเมล' }).getAttribute('href')).toBe('/recover');
  });

  it('เจ้าของเสียทั้งหมด → กู้ด้วยอีเมล (Q1-B) · หน้านี้ไม่มีฟอร์ม/ไม่ยิง API', () => {
    render(<HelpPage />);
    fireEvent.click(screen.getByRole('button', { name: /เสียทั้งมือถือและรหัสสำรอง/ }));
    expect(screen.getByRole('link', { name: 'ขอลิงก์กู้บัญชีทางอีเมล' }).getAttribute('href')).toBe('/recover');
    expect(screen.getByText(/มือถือยืนยันตัวตนหายด้วย ต้องรอ 72 ชม./)).toBeTruthy();
    expect(document.querySelector('form')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});
