// B7 · NTF-01/02 (ร้าน) · PLT-11 (ทีมงาน)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpsMeContext } from '../src/components/ops-me';
import type { OpsMe } from '../src/lib/api-ops';

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
let role = 'owner';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/x' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role, user: { id: 'u1', displayName: 'พี่ต้น' } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a), patch: vi.fn(), delete: vi.fn() } }));
const { NotifyBell } = await import('../src/components/notify-bell');
const { default: SettingsPage } = await import('../src/app/(app)/settings/notifications/page');
const { default: OpsNotifications } = await import('../src/app/ops/(shell)/notifications/page');

beforeEach(() => {
  role = 'owner';
  get.mockReset();
  post.mockReset();
  put.mockReset();
});
afterEach(cleanup);

describe('NTF-02 กระดิ่ง', () => {
  it('จำนวนยังไม่อ่าน · เปิดดูรายการ · อ่านทั้งหมด', async () => {
    get.mockResolvedValueOnce({ data: { unread: 2, rows: [{ id: 'n1', kind: 'fleet_missing', title: 'นับรถแล้วไม่เจอ', body: '1 คัน: C-07', href: '/fleet-count', createdAt: '2026-11-22T10:21:00Z', readAt: null }] } }).mockResolvedValue({ data: { unread: 0, rows: [] } });
    post.mockResolvedValue({ data: {} });
    render(<NotifyBell />);
    const btn = await screen.findByRole('button', { name: 'การแจ้งเตือน ยังไม่อ่าน 2' });
    fireEvent.click(btn);
    expect(screen.getByText('นับรถแล้วไม่เจอ')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดูรายละเอียด' }).getAttribute('href')).toBe('/fleet-count');
    fireEvent.click(screen.getByRole('button', { name: 'อ่านทั้งหมดแล้ว' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/notifications/read', { all: true }));
  });
});

const settings = {
  disabledKinds: ['morning_count_overdue'],
  kinds: ['cancel_after_release', 'cash_mismatch', 'fleet_missing', 'morning_count_overdue', 'platform_invoice'],
  recipients: [
    { userId: 'u1', displayName: 'พี่ต้น', role: 'owner', receives: true, devices: 2 },
    { userId: 'm1', displayName: 'มิ้นท์', role: 'manager', receives: false, devices: 1 },
  ],
  push: { enabled: false, publicKey: null },
  myDevices: [],
};

describe('NTF-01 ตั้งค่า', () => {
  it('เจ้าของเลือกผู้จัดการ + เปิดเรื่อง แล้วบันทึก · push ยังไม่เปิดใช้ = บอกตรง ๆ', async () => {
    get.mockImplementation(async (url: string) => (url === '/v1/notifications/settings' ? { data: settings } : { data: { rows: [] } }));
    put.mockResolvedValue({ data: settings });
    render(<SettingsPage />);
    expect(await screen.findByText(/แจ้งเตือนบนเครื่อง \(มือถือ\/คอม\): ยังไม่เปิดใช้ในระบบ/)).toBeTruthy();
    // ยังไม่เปิดใช้ = ไม่มีปุ่มส่งทดสอบที่กดไม่ได้ผล
    expect(screen.queryByRole('button', { name: 'ส่งทดสอบ' })).toBeNull();
    expect(screen.getByText(/เจ้าของ \(รับเสมอ\) · 2 เครื่อง/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /มิ้นท์/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'เลย 9:00 ยังไม่นับรถเช้า' }));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/v1/notifications/settings', { disabledKinds: [], managerIds: ['m1'] }));
  });
  it('ผู้จัดการดูได้แต่แก้ไม่ได้ · ไม่มีปุ่มบันทึก', async () => {
    role = 'manager';
    get.mockImplementation(async (url: string) => (url === '/v1/notifications/settings' ? { data: settings } : { data: { rows: [] } }));
    render(<SettingsPage />);
    const cb = (await screen.findByRole('checkbox', { name: /มิ้นท์/ })) as HTMLInputElement;
    expect(cb.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'บันทึก' })).toBeNull();
  });
  it('พนักงานเปิดหน้านี้ไม่ได้', () => {
    role = 'staff';
    render(<SettingsPage />);
    expect(screen.getByText('หน้านี้สำหรับเจ้าของร้านและผู้จัดการ')).toBeTruthy();
  });
});

const me = (roles: OpsMe['operator']['roles']): OpsMe => ({ stage: 'full', expiresAt: '', operator: { id: 'op', username: 'op', displayName: 'เบน', roles } });
const ops = {
  health: { pending: 37, oldestPendingAt: null, sent24h: 41, retrying: 1, failed: 1, lastTickAt: new Date(Date.now() - 12 * 60_000).toISOString() },
  rows: [{ id: 'd1', at: '2026-11-22T10:21:00Z', orgId: 'o', shop: 'ไทรรี', kind: 'fleet_missing', recipient: 'มิ้นท์', recipientRole: 'manager', channel: 'push', attempts: 3, status: 'failed', lastError: 'push 410 (ผู้รับปิดการแจ้งเตือน)', sentAt: null }],
};

describe('PLT-11', () => {
  it('ตัวส่งไม่ทำงาน → เตือน · ซัพพอร์ตลองส่งใหม่ได้ · ไม่มีเนื้อความ', async () => {
    get.mockResolvedValue({ data: ops });
    post.mockResolvedValue({ data: { status: 'retrying' } });
    render(
      <OpsMeContext.Provider value={me(['support'])}>
        <OpsNotifications />
      </OpsMeContext.Provider>,
    );
    expect(await screen.findByText(/ตัวส่งไม่ทำงาน/)).toBeTruthy();
    // รายละเอียด + ปุ่มลองส่งใหม่อยู่ใน popup ของแถวที่ล้มเหลว (เจ้าของ 27 พ.ย.: ดูรายละเอียด = popup)
    fireEvent.click(screen.getByText('ล้มเหลวถาวร', { selector: '.badge' }).closest('tr')!);
    expect(screen.getByText('push 410 (ผู้รับปิดการแจ้งเตือน)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ลองส่งใหม่' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/ops/notifications/d1/retry'));
  });
  it('ออกบิลไม่มีปุ่มลองส่งใหม่', async () => {
    get.mockResolvedValue({ data: ops });
    render(
      <OpsMeContext.Provider value={me(['billing'])}>
        <OpsNotifications />
      </OpsMeContext.Provider>,
    );
    await screen.findByText('ไทรรี');
    fireEvent.click(screen.getByText('ล้มเหลวถาวร', { selector: '.badge' }).closest('tr')!);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ลองส่งใหม่' })).toBeNull();
  });
});
