// ops › ตั้งค่า › อีเมลระบบ · บันทึกได้เมื่อทดสอบผ่านกับค่าปัจจุบัน · รหัสผ่านเดิมไม่แสดง · เปลี่ยนเซิร์ฟเวอร์ต้องพิมพ์รหัสใหม่ · เฉพาะ admin
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { OpsMeContext } from '../src/components/ops-me';
import type { OpsMailSettings, OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
// router ตัวเดิมทุกครั้ง (เหมือนของจริง) · ตัวใหม่ทุก render = โหลดซ้ำทับค่าที่เพิ่งบันทึก
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(''), usePathname: () => '/ops/settings' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) } }));
const { default: Page } = await import('../src/app/ops/(shell)/settings/page');

const me = (roles: OpsMe['operator']['roles']): OpsMe => ({ stage: 'full', expiresAt: '', operator: { id: 'op', username: 'zo', displayName: 'Zo', roles } });
const view = (over: Partial<OpsMailSettings> = {}): OpsMailSettings => ({
  source: 'env',
  enabled: true,
  account: { host: 'smtp.gmail.com', port: 465, security: 'tls', username: 'shop@gmail.com', fromName: 'KeyGecko System', fromEmail: 'shop@gmail.com', hasPassword: true },
  envFallback: true,
  updatedAt: null,
  updatedBy: null,
  lastTest: null,
  stats: { today: { sent: 3, failed: 0 }, week: { sent: 12, failed: 1 }, lastFailure: null },
  history: [],
  ...over,
});
const show = (roles: OpsMe['operator']['roles'] = ['admin']) =>
  render(
    <OpsMeContext.Provider value={me(roles)}>
      <Page />
    </OpsMeContext.Provider>,
  );
const save = () => screen.getByRole('button', { name: 'บันทึก' }) as HTMLButtonElement;
const testBtn = () => screen.getByRole('button', { name: 'ทดสอบเชื่อมต่อ' }) as HTMLButtonElement;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  put.mockReset();
  get.mockResolvedValue({ data: view() });
});
afterEach(cleanup);

describe('ops › ตั้งค่า › อีเมลระบบ', () => {
  it('ไม่ใช่ admin = ไม่เห็นฟอร์ม ไม่โหลดค่า', () => {
    show(['support']);
    expect(screen.getByText(/สำหรับผู้ดูแลแพลตฟอร์ม/)).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it('ค่าจาก .env: เติมฟอร์ม · รหัสผ่านไม่แสดง · บอกแหล่งที่มา · ยังไม่มีอะไรเปลี่ยน = บันทึกไม่ได้', async () => {
    show();
    expect(await screen.findByDisplayValue('KeyGecko System')).toBeTruthy();
    expect(screen.getByText(/ตั้งไว้แล้ว · ระบบไม่แสดงรหัสผ่านอีก/)).toBeTruthy();
    expect(screen.getByText(/ไฟล์บนเซิร์ฟเวอร์ \(\.env\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gmail' }).getAttribute('aria-pressed')).toBe('true');
    expect(save().disabled).toBe(true);
  });

  it('แก้ชื่อผู้ส่ง → บันทึกได้หลังทดสอบผ่านเท่านั้น · แก้อีกครั้ง = ต้องทดสอบใหม่ · ไม่ส่งรหัสผ่าน (ใช้รหัสเดิม)', async () => {
    show();
    fireEvent.change(await screen.findByDisplayValue('KeyGecko System'), { target: { value: 'Moto Rent' } });
    expect(save().disabled).toBe(true);
    post.mockResolvedValueOnce({ data: { ok: true } });
    fireEvent.click(testBtn());
    expect(await screen.findByText(/เชื่อมต่อได้ · เข้าสู่ระบบผ่าน/)).toBeTruthy();
    expect(post.mock.calls[0]![1]).not.toHaveProperty('password');
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.change(screen.getByDisplayValue('Moto Rent'), { target: { value: 'Moto Rent 2' } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByDisplayValue('Moto Rent 2'), { target: { value: 'Moto Rent' } });
    await waitFor(() => expect(save().disabled).toBe(false));
    put.mockResolvedValueOnce({ data: view({ source: 'db', updatedAt: '2026-12-03T03:24:00Z', updatedBy: 'Zo', account: { ...view().account!, fromName: 'Moto Rent' } }) });
    fireEvent.click(save());
    expect(await screen.findByText(/บันทึกแล้ว · ระบบใช้บัญชีนี้ส่งอีเมลทันที/)).toBeTruthy();
    expect(put).toHaveBeenCalledWith('/v1/ops/settings/mail', expect.objectContaining({ fromName: 'Moto Rent', host: 'smtp.gmail.com', port: 465 }));
    expect(screen.getByText(/หน้านี้ \(บันทึก .* โดย Zo\)/)).toBeTruthy();
  });

  it('ทดสอบไม่ผ่าน = บอกสาเหตุเป็นภาษาคน · บันทึกไม่ได้', async () => {
    show();
    fireEvent.change(await screen.findByDisplayValue('KeyGecko System'), { target: { value: 'X' } });
    post.mockRejectedValueOnce(new ApiError(422, 'mail_auth_failed'));
    fireEvent.click(testBtn());
    expect(await screen.findByText(/App password/, { selector: '.alert' })).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it('เปลี่ยนเซิร์ฟเวอร์ = ต้องพิมพ์รหัสผ่านใหม่ก่อนทดสอบ', async () => {
    show();
    await screen.findByDisplayValue('KeyGecko System');
    fireEvent.click(screen.getByRole('button', { name: 'Outlook / Microsoft 365' }));
    expect(screen.getByDisplayValue('smtp.office365.com')).toBeTruthy();
    expect(screen.getByText(/ต้องพิมพ์รหัสผ่านใหม่/)).toBeTruthy();
    expect(testBtn().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('รหัสผ่านของบัญชีอีเมลนี้'), { target: { value: 'secret-1' } });
    expect(testBtn().disabled).toBe(false);
  });

  it('รหัสเดิมใช้ไม่ได้ (hasPassword=false) = ช่องรหัสผ่านเปิดเลย · ทดสอบไม่ได้จนพิมพ์', async () => {
    get.mockResolvedValue({ data: view({ source: 'db', account: { ...view().account!, hasPassword: false } }) });
    show();
    await screen.findByDisplayValue('KeyGecko System');
    expect(screen.queryByText(/ตั้งไว้แล้ว · ระบบไม่แสดงรหัสผ่านอีก/)).toBeNull();
    expect(screen.getByText(/ใช้รหัสผ่านเดิมไม่ได้แล้ว/)).toBeTruthy();
    expect(testBtn().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/รหัส 16 ตัวจาก Google/), { target: { value: 'abcd efgh ijkl mnop' } });
    expect(testBtn().disabled).toBe(false);
  });

  it('ยังไม่มีบัญชีเลย = ต้องพิมพ์รหัสผ่าน · บันทึกไม่ผ่าน = ต้องทดสอบใหม่', async () => {
    get.mockResolvedValue({ data: view({ source: 'none', account: null, envFallback: false }) });
    show();
    await screen.findByText('ยังไม่ได้ตั้งบัญชี');
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้/), { target: { value: 'me@gmail.com' } });
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ส่งที่ลูกค้าเห็น/), { target: { value: 'Moto' } });
    expect(testBtn().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/รหัส 16 ตัวจาก Google/), { target: { value: 'pw' } });
    post.mockResolvedValueOnce({ data: { ok: true } });
    fireEvent.click(testBtn());
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(post.mock.calls[0]![1]).toMatchObject({ username: 'me@gmail.com', fromEmail: 'me@gmail.com', password: 'pw' });
    put.mockRejectedValueOnce(new ApiError(422, 'mail_timeout'));
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it('ส่งทดสอบไปอีเมลผู้ส่ง · ปิดอยู่ = ส่งทดสอบไม่ได้ + ปุ่มเปิดคืน', async () => {
    show();
    await screen.findByDisplayValue('KeyGecko System');
    post.mockResolvedValueOnce({ data: { ok: true, response: '250 2.0.0 OK' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งอีเมลทดสอบ 1 ฉบับ' }));
    expect(await screen.findByText(/ส่งแล้ว · เซิร์ฟเวอร์ตอบ 250 2.0.0 OK · ถึง shop@gmail.com/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/v1/ops/settings/mail/send-test', { to: 'shop@gmail.com' });
    cleanup();
    get.mockResolvedValue({ data: view({ enabled: false }) });
    show();
    expect(await screen.findByText('ปิดอยู่ · ส่งอีเมลไม่ได้')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ส่งอีเมลทดสอบ 1 ฉบับ' }) as HTMLButtonElement).disabled).toBe(true);
    put.mockResolvedValueOnce({ data: view() });
    fireEvent.click(screen.getByRole('button', { name: 'เปิดการส่งอีเมลอีกครั้ง' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/v1/ops/settings/mail/enabled', { enabled: true }));
  });
});
