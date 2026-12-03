import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupSteps } from '../src/lib/shop-setup';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { ShopSetupCard } = await import('../src/components/shop-setup');

type Facts = { released: boolean; typesCount: number; assetsCount: number; stickersPending: number; totpEnabled: boolean; staffCount: number };
const FRESH: Facts = { released: false, typesCount: 0, assetsCount: 0, stickersPending: 0, totpEnabled: false, staffCount: 0 };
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
  it('ร้านใหม่: 7 ขั้น · เพิ่มรถรอตั้งราคา · สติกเกอร์/ปล่อยรถรอเพิ่มรถ · เชิญรอเปิด 2 ชั้น', () => {
    const s = setupSteps({ typesCount: 0, assetsCount: 0, stickersPending: 0, totpEnabled: false, staffCount: 0 });
    expect(s.map((x) => [x.key, x.done, x.ready])).toEqual([
      ['shop', true, true],
      ['types', false, true],
      ['fleet', false, false],
      ['stickers', false, false],
      ['totp', false, true],
      ['staff', false, false],
      ['release', false, false],
    ]);
    // เพิ่มรถไปที่หน้าต่างเพิ่มหลายคัน · ทุกขั้นที่ต้องทำมีเวลาโดยประมาณ
    expect(s.find((x) => x.key === 'fleet')!.href).toBe('/fleet?add=bulk');
    expect(s.filter((x) => x.key !== 'shop' && x.key !== 'release').every((x) => !!x.minutes)).toBe(true);
  });
  it('สติกเกอร์เสร็จเมื่อพิมพ์ครบทุกคัน · ยังค้างบอกจำนวน', () => {
    const pending = setupSteps({ typesCount: 1, assetsCount: 12, stickersPending: 3, totpEnabled: false, staffCount: 0 }).find((x) => x.key === 'stickers')!;
    expect([pending.done, pending.ready]).toEqual([false, true]);
    expect(pending.detail).toContain('ยังไม่ได้พิมพ์ 3 คัน');
    expect(setupSteps({ typesCount: 1, assetsCount: 12, stickersPending: 0, totpEnabled: false, staffCount: 0 }).find((x) => x.key === 'stickers')!.done).toBe(true);
  });
  it('ครบทุกอย่างก่อนปล่อยรถ → เหลือขั้นปล่อยรถคันแรก (เสร็จเมื่อปล่อยจริง การ์ดหายเอง)', () => {
    const s = setupSteps({ typesCount: 1, assetsCount: 3, stickersPending: 0, totpEnabled: true, staffCount: 1 });
    expect(s.filter((x) => !x.done).map((x) => [x.key, x.ready, x.href])).toEqual([['release', true, '/checkout']]);
  });
});

describe('การ์ดเตรียมร้าน', () => {
  it('ร้านใหม่ → เรียก API ครั้งเดียว · 1/7 · ปุ่มถัดไปคือ ตั้งราคา · ขั้นอื่นซ่อนจนกด "ดูทุกขั้น" · เพิ่มรถยังกดไม่ได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText(/ประมาณ 3 นาที/)).toBeTruthy();
    const list = document.getElementById('shop-setup-steps')!;
    expect(list.hidden).toBe(true);
    const toggle = screen.getByRole('button', { name: 'ดูทุกขั้น' });
    expect(toggle.getAttribute('aria-controls')).toBe(list.id);
    fireEvent.click(toggle);
    expect(list.hidden).toBe(false);
    expect(await screen.findByText('1 / 7')).toBeTruthy();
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

  it('ครบ 6 ขั้นแต่ยังไม่ปล่อยรถ → ขั้นต่อไปคือ ปล่อยรถคันแรกจริง (6/7)', async () => {
    serve({ typesCount: 1, assetsCount: 2, totpEnabled: true, staffCount: 1 });
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText('6 / 7')).toBeTruthy();
    expect(screen.getByText('ปล่อยรถคันแรกจริง', { selector: 'b' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ปล่อยเช่า' }).getAttribute('href')).toBe('/checkout');
  });

  it('เพิ่มรถแล้วแต่ยังไม่พิมพ์สติกเกอร์ → ขั้นต่อไปคือ พิมพ์สติกเกอร์ พร้อมจำนวนที่ค้าง', async () => {
    serve({ typesCount: 1, assetsCount: 12, stickersPending: 12 });
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText('3 / 7')).toBeTruthy();
    expect(screen.getByText(/ยังไม่ได้พิมพ์ 12 คัน/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'พิมพ์สติกเกอร์' }).getAttribute('href')).toBe('/fleet/stickers');
  });

  it('กลับมาที่แท็บนี้ → โหลดใหม่ ตัวเลขอัปเดต', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    expect(await screen.findByText('1 / 7')).toBeTruthy();
    serve({ typesCount: 1 });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText('2 / 7')).toBeTruthy();
  });

  it('ซ่อนไว้ก่อน → เหลือแถบเล็ก · จำไว้ต่อร้าน · แสดงอีกครั้งได้', async () => {
    serve();
    render(<ShopSetupCard orgId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'ซ่อนไว้ก่อน' }));
    expect(screen.getByText(/ยังเหลือ 6 ขั้น/)).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'แสดงอีกครั้ง' }));
    expect(screen.getByText('1 / 7')).toBeTruthy();
    expect(window.localStorage.getItem('rental.setupHidden.o1')).toBeNull();
  });

  it('โหลดข้อมูลไม่ได้ → ไม่แสดงอะไร (ไม่บังหน้าหลัก)', async () => {
    get.mockRejectedValue(new Error('network'));
    const { container } = render(<ShopSetupCard orgId="o1" />);
    await flush();
    expect(container.textContent).toBe('');
  });
});
