import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupSteps } from '../src/lib/shop-setup';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { ShopSetupCard } = await import('../src/components/shop-setup');

const OWNER = 'u-owner';
function serve({ types = 0, totp = false, members = [] as Array<{ userId: string; status: string }>, invites = 0 } = {}) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/asset-types') return { data: Array.from({ length: types }, (_, i) => ({ id: `t${i}` })) };
    if (url === '/v1/auth/2fa') return { data: { enabled: totp, backupLeft: 0, required: false } };
    if (url === '/v1/members')
      return { data: { members: [{ userId: OWNER, status: 'active' }, ...members], pendingInvitations: Array.from({ length: invites }, (_, i) => ({ id: `i${i}`, kind: 'invite' })) } };
    return { data: [] };
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  get.mockReset();
});

describe('setupSteps', () => {
  it('ร้านใหม่: สร้างร้านเสร็จ · เพิ่มรถรอตั้งราคา · เชิญรอเปิด 2 ชั้น', () => {
    const s = setupSteps({ typesCount: 0, assetsCount: 0, totpEnabled: false, staffCount: 0 });
    expect(s.map((x) => [x.key, x.done, x.ready])).toEqual([
      ['shop', true, true],
      ['types', false, true],
      ['fleet', false, false],
      ['totp', false, true],
      ['staff', false, false],
    ]);
  });
  it('ครบทุกอย่าง → ทุกขั้นเสร็จ', () => {
    expect(setupSteps({ typesCount: 1, assetsCount: 3, totpEnabled: true, staffCount: 1 }).every((x) => x.done)).toBe(true);
  });
});

describe('การ์ดเตรียมร้าน', () => {
  it('ร้านใหม่ → 1/5 · ปุ่มถัดไปคือ ตั้งราคา · เพิ่มรถยังกดไม่ได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" userId={OWNER} assetsCount={0} />);
    expect(await screen.findByText('1 / 5')).toBeTruthy();
    const price = screen.getByRole('link', { name: 'ตั้งราคา' });
    expect(price.getAttribute('href')).toBe('/settings/assets');
    expect(price.className).toContain('btn-primary');
    expect(screen.queryByRole('link', { name: 'เพิ่มรถ' })).toBeNull();
    expect(screen.getByText('ทำหลังตั้งราคา')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'เชิญพนักงาน' })).toBeNull();
  });

  it('มีราคาและรถ เปิด 2 ชั้นแล้ว มีลิงก์เชิญค้าง → การ์ดไม่แสดง', async () => {
    serve({ types: 1, totp: true, invites: 1 });
    const { container } = render(<ShopSetupCard orgId="o1" userId={OWNER} assetsCount={2} />);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });

  it('พนักงานที่ปิดบัญชีแล้วไม่นับว่าเชิญแล้ว', async () => {
    serve({ types: 1, totp: true, members: [{ userId: 'u2', status: 'closed' }] });
    render(<ShopSetupCard orgId="o1" userId={OWNER} assetsCount={2} />);
    expect(await screen.findByText('4 / 5')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'เชิญพนักงาน' }).getAttribute('href')).toBe('/settings/staff');
  });

  it('ซ่อนไว้ก่อน → เหลือแถบเล็ก · จำไว้ต่อร้าน · แสดงอีกครั้งได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" userId={OWNER} assetsCount={0} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ซ่อนไว้ก่อน' }));
    expect(screen.getByText(/ยังเหลือ 4 ขั้น/)).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'แสดงอีกครั้ง' }));
    expect(screen.getByText('1 / 5')).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBeNull();
  });

  it('โหลดข้อมูลไม่ได้ → ไม่แสดงอะไร (ไม่บังหน้าหลัก)', async () => {
    get.mockRejectedValue(new Error('network'));
    const { container } = render(<ShopSetupCard orgId="o1" userId={OWNER} assetsCount={0} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });
});
