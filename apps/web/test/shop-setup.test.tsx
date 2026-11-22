import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupSteps } from '../src/lib/shop-setup';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { ShopSetupCard } = await import('../src/components/shop-setup');

type Facts = { released: boolean; typesCount: number; assetsCount: number; totpEnabled: boolean; staffCount: number };
const FRESH: Facts = { released: false, typesCount: 0, assetsCount: 0, totpEnabled: false, staffCount: 0 };
function serve(f: Partial<Facts> = {}) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/setup') return { data: { ...FRESH, ...f } };
    throw new Error('unexpected ' + url);
  });
}
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));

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
  it('ร้านใหม่ → เรียก API ครั้งเดียว · 1/5 · ปุ่มถัดไปคือ ตั้งราคา · เพิ่มรถยังกดไม่ได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText('1 / 5')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
    const price = screen.getByRole('link', { name: 'ตั้งราคา' });
    expect(price.getAttribute('href')).toBe('/settings/assets');
    expect(price.className).toContain('btn-primary');
    expect(screen.queryByRole('link', { name: 'เพิ่มรถ' })).toBeNull();
    expect(screen.getByText('ทำหลังตั้งราคา')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'เชิญพนักงาน' })).toBeNull();
  });

  it('ร้านที่เคยปล่อยรถแล้ว (แม้ยังไม่เปิด 2 ชั้น/ไม่มีพนักงาน) → ไม่แสดง · ครั้งหน้าไม่เรียก API อีก', async () => {
    serve({ released: true, typesCount: 1, assetsCount: 4 });
    const first = render(<ShopSetupCard orgId="o1" />);
    await flush();
    expect(first.container.textContent).toBe('');
    expect(window.localStorage.getItem('rental.setupDone.o1')).toBe('1');
    first.unmount();
    get.mockClear();
    const again = render(<ShopSetupCard orgId="o1" />);
    await flush();
    expect(again.container.textContent).toBe('');
    expect(get).not.toHaveBeenCalled();
  });

  it('ครบ 5 ขั้นแต่ยังไม่ปล่อยรถ → ไม่แสดง', async () => {
    serve({ typesCount: 1, assetsCount: 2, totpEnabled: true, staffCount: 1 });
    const { container } = render(<ShopSetupCard orgId="o1" />);
    await flush();
    expect(container.textContent).toBe('');
  });

  it('กลับมาที่แท็บนี้ → โหลดใหม่ ตัวเลขอัปเดต', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText('1 / 5')).toBeTruthy();
    serve({ typesCount: 1 });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText('2 / 5')).toBeTruthy();
  });

  it('ซ่อนไว้ก่อน → เหลือแถบเล็ก · จำไว้ต่อร้าน · แสดงอีกครั้งได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'ซ่อนไว้ก่อน' }));
    expect(screen.getByText(/ยังเหลือ 4 ขั้น/)).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'แสดงอีกครั้ง' }));
    expect(screen.getByText('1 / 5')).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBeNull();
  });

  it('โหลดข้อมูลไม่ได้ → ไม่แสดงอะไร (ไม่บังหน้าหลัก)', async () => {
    get.mockRejectedValue(new Error('network'));
    const { container } = render(<ShopSetupCard orgId="o1" />);
    await flush();
    expect(container.textContent).toBe('');
  });
});
