// B2 · SET-06 พนักงานและเครื่อง: ด่านบทบาท (06a) · แยก error (06b) · ตรวจชื่อผู้ใช้/เบอร์ตรงช่อง (06c)
// การ์ด 2 ชั้นโหลดล้มไม่หายเงียบ (06d) · รหัสอนุมัติผิดบอกจำนวนที่เหลือ/ครบแล้วยกเลิกคำขอ (06e)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const post = vi.fn();
let role = 'owner';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role, deviceId: 'dme', user: { id: 'u1', displayName: 'พี่ต้น' } } }), initials: (n: string) => n.slice(0, 2) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: StaffPage } = await import('../src/app/(app)/settings/staff/page');

const members = { members: [{ userId: 'u1', username: 'ton.sairee', displayName: 'พี่ต้น', role: 'owner', status: 'active', closedAt: null }], pendingInvitations: [] };
const pendingDevice = { id: 'd1', name: 'มือถือบอล', status: 'pending', requestedBy: 'บอล', createdAt: '2026-11-22T02:12:00.000Z', approvedAt: null };

beforeEach(() => {
  role = 'owner';
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/members') return { data: members };
    if (url === '/v1/devices') return { data: [pendingDevice] };
    if (url === '/v1/auth/2fa') return { data: { enabled: true, backupCodesLeft: 8, verifiedAt: new Date().toISOString() } };
    return { data: {} };
  });
});
afterEach(cleanup);

describe('SET-06', () => {
  it('06a พนักงานเปิดหน้า → หน้าสำหรับเจ้าของและผู้จัดการ · ไม่เรียก API รายชื่อ/เครื่อง', async () => {
    role = 'staff';
    render(<StaffPage />);
    expect(screen.getByText('หน้านี้สำหรับเจ้าของและผู้จัดการ')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(get).not.toHaveBeenCalled();
  });

  it('06b โหลดเครื่องล้ม → แจ้งเฉพาะเครื่อง · รายชื่อพนักงานยังแสดง', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/members') return { data: members };
      if (url === '/v1/devices') throw new ApiError(503, 'http_503');
      return { data: { enabled: true, backupCodesLeft: 8 } };
    });
    render(<StaffPage />);
    expect(await screen.findByText(/โหลดรายการเครื่องไม่สำเร็จ/)).toBeTruthy();
    expect(screen.getAllByText('ton.sairee').length).toBeGreaterThan(0);
  });

  it('06c ชื่อผู้ใช้ไม่มีตัวอักษร / เบอร์ผิด → แจ้งตรงช่อง · ไม่ส่ง', async () => {
    render(<StaffPage />);
    await screen.findAllByText('ton.sairee');
    fireEvent.click(screen.getByRole('button', { name: /^\+ เพิ่มพนักงาน/ }));
    fireEvent.change(screen.getByLabelText('ชื่อเล่น'), { target: { value: 'บอล' } });
    const user = screen.getByLabelText('ชื่อผู้ใช้') as HTMLInputElement;
    fireEvent.change(user, { target: { value: '12345' } });
    const phone = screen.getByLabelText(/WhatsApp \/ เบอร์โทร/) as HTMLInputElement;
    fireEvent.change(phone, { target: { value: '12ab' } });
    fireEvent.submit(user.closest('form')!);
    expect(user.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(user.getAttribute('aria-describedby')!)!.textContent).toContain('ต้องมีตัวอักษรอย่างน้อย 1 ตัว');
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    expect(post).not.toHaveBeenCalledWith('/v1/invitations', expect.anything());
  });

  it('06d โหลดสถานะ 2 ชั้นล้ม → การ์ดบอกว่าโหลดไม่ได้ + ลองใหม่', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/members') return { data: members };
      if (url === '/v1/devices') return { data: [] };
      throw new ApiError(503, 'http_503');
    });
    render(<StaffPage />);
    expect(await screen.findByText(/โหลดสถานะ 2 ชั้นไม่ได้/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ลองใหม่' })).toBeTruthy();
  });

  it('06e รหัสผิด → บอกจำนวนที่เหลือที่การ์ดเครื่อง · ครบแล้ว → บอกว่าคำขอถูกยกเลิก', async () => {
    render(<StaffPage />);
    const input = (await screen.findByLabelText(/รหัสเครื่อง 4 ตัว/)) as HTMLInputElement;
    post.mockRejectedValueOnce(new ApiError(400, 'approval_code_mismatch', { remainingAttempts: 2 }));
    fireEvent.change(input, { target: { value: 'K7QN' } });
    fireEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    expect(await screen.findByText(/รหัสไม่ตรงกับเครื่องนี้ เหลือ 2 ครั้ง/)).toBeTruthy();
    post.mockRejectedValueOnce(new ApiError(409, 'approval_attempts_exceeded'));
    // คำขอถูกยกเลิก → API ไม่ส่งเครื่องนี้มาในรายการอีก
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/members') return { data: members };
      if (url === '/v1/devices') return { data: [] };
      return { data: { enabled: true, backupCodesLeft: 8 } };
    });
    fireEvent.change(input, { target: { value: 'K7QM' } });
    fireEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    // ข้อความอยู่เป็นแถบบนหน้า · การ์ดเครื่องหายจากรายการ
    await waitFor(() => expect(screen.getByText(/ใส่ผิดเกินกำหนด · คำขอนี้ถูกยกเลิก/)).toBeTruthy());
    await waitFor(() => expect(screen.queryByLabelText(/รหัสเครื่อง 4 ตัว/)).toBeNull());
  });
});
