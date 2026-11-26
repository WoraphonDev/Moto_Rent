// ช่องค้นหาบนแถบบน (เจ้าของสั่ง 26 พ.ย. 2569): รถจากรายการที่โหลดไว้ · ลูกค้าจากเซิร์ฟเวอร์ · ลูกศร + Enter เปิด
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '../src/lib/api';
import { matchVehicles, squash } from '../src/lib/search';

const push = vi.fn();
const get = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { GlobalSearch } = await import('../src/components/global-search');

const asset = (code: string, over: Partial<Asset> = {}): Asset => ({
  id: `id-${code}`,
  code,
  model: 'Click 125',
  plate: null,
  color: 'แดง',
  odometer: null,
  status: 'available',
  pricePerDay: 25000,
  assetTypeId: 't',
  typeName: 'Honda Click 125',
  rentalId: null,
  dueAt: null,
  customerName: null,
  hotelRoom: null,
  state: 'available',
  ...over,
});
const FLEET = [
  asset('C-03', { plate: 'กข 1203', state: 'overdue', rentalId: 'r1', customerName: 'Lukas Becker', hotelRoom: '112' }),
  asset('C-10'),
  asset('C-01'),
  asset('A-02', { model: 'ATV 150', typeName: 'ATV', color: 'เขียว' }),
  asset('X-09', { status: 'retired' }),
];

describe('matchVehicles', () => {
  it('รหัสไม่สนช่องว่าง/ขีด · ตรงรหัสก่อน · ทะเบียน · ห้อง · ชื่อคนเช่า · ไม่เอารถที่เลิกใช้', () => {
    expect(squash('C 03')).toBe('c03');
    expect(matchVehicles(FLEET, 'c03').map((a) => a.code)).toEqual(['C-03']);
    expect(matchVehicles(FLEET, 'c-1').map((a) => a.code)).toEqual(['C-10']);
    expect(matchVehicles(FLEET, 'c').map((a) => a.code)).toEqual(['C-01', 'C-03', 'C-10']);
    expect(matchVehicles(FLEET, '1203').map((a) => a.code)).toEqual(['C-03']);
    expect(matchVehicles(FLEET, '112').map((a) => a.code)).toEqual(['C-03']);
    expect(matchVehicles(FLEET, 'lukas').map((a) => a.code)).toEqual(['C-03']);
    expect(matchVehicles(FLEET, 'atv').map((a) => a.code)).toEqual(['A-02']);
    expect(matchVehicles(FLEET, 'x09')).toEqual([]);
    expect(matchVehicles(FLEET, '  ')).toEqual([]);
  });
});

describe('GlobalSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    push.mockReset();
    get.mockReset();
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') return { data: FLEET };
      if (url.startsWith('/v1/customers?q=')) return { data: [{ id: 'cu1', fullName: 'Lukas Becker', hotelRoom: '112', phone: null, doNotRent: false, overdue: true, activeCount: 1 }] };
      throw new Error(url);
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('พิมพ์ → รถก่อน ลูกค้าตาม · ลูกศรลง + Enter เปิดลูกค้า · Esc ล้าง', async () => {
    render(<GlobalSearch />);
    const box = screen.getByRole('combobox', { name: 'ค้นหารถหรือลูกค้า' });
    fireEvent.focus(box);
    await act(async () => {});
    fireEvent.change(box, { target: { value: 'lukas' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    const opts = await screen.findAllByRole('option');
    expect(opts).toHaveLength(2);
    expect(opts[0]!.textContent).toContain('C-03');
    expect(opts[1]!.textContent).toContain('Lukas Becker');
    expect(opts[1]!.textContent).toContain('เลยกำหนด');
    expect(opts[0]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toBe(opts[1]!.id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/customers/cu1');
    expect((box as HTMLInputElement).value).toBe('');
  });

  it('คลิกรถ → เปิด popup รถในหน้ารถ · ไม่พบ = บอกตรง ๆ · ตัวเดียวยังไม่ค้นลูกค้า', async () => {
    render(<GlobalSearch />);
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    await act(async () => {});
    fireEvent.change(box, { target: { value: 'c' } });
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/v1/customers'));
    expect(screen.getByText('พิมพ์อย่างน้อย 2 ตัวเพื่อค้นลูกค้า')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('option')[1]!);
    expect(push).toHaveBeenCalledWith('/fleet?asset=id-C-03');

    get.mockImplementation(async (url: string) => (url === '/v1/assets' ? { data: FLEET } : { data: [] }));
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'zz' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(await screen.findByText('ไม่พบรถหรือลูกค้าที่ตรงกับ “zz”')).toBeTruthy();
  });

  it('คำตอบลูกค้าที่มาช้าหลังลบเหลือตัวเดียว ไม่โผล่ · ผลเก่าไม่ค้างระหว่างค้นคำใหม่ · Tab ออก = ปิด', async () => {
    let release: (v: unknown) => void = () => {};
    get.mockImplementation((url: string) =>
      url === '/v1/assets'
        ? Promise.resolve({ data: FLEET })
        : new Promise((r) => {
            release = r;
          }),
    );
    render(
      <>
        <GlobalSearch />
        <button>ถัดไป</button>
      </>,
    );
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'so' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.change(box, { target: { value: 's' } });
    await act(async () => {
      release({ data: [{ id: 'old', fullName: 'Sophie Martin', hotelRoom: null, phone: null, doNotRent: false }] });
    });
    expect(screen.queryByText('Sophie Martin')).toBeNull();

    // ซ่อนแป้นพิมพ์บน iPad/มือถือ = เสียโฟกัสโดยไม่มีปลายทาง → รายการยังอยู่
    fireEvent.blur(box, { relatedTarget: null });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.blur(box, { relatedTarget: screen.getByRole('button', { name: 'ถัดไป' }) });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('กล้องเต็มจอ (data-overlay) → กด / ไม่เปิดช่องค้นหาข้างหลัง', () => {
    render(
      <>
        <GlobalSearch />
        <div data-overlay="true">
          <button>ถ่ายรูป</button>
        </div>
      </>,
    );
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
    const shoot = screen.getByRole('button', { name: 'ถ่ายรูป' });
    shoot.focus();
    fireEvent.keyDown(shoot, { key: '/' });
    expect(document.activeElement).toBe(shoot);
  });

  it('ล็อกจอ/มีหน้าต่างซ้อน (aria-modal) → กด / ไม่เปิดช่องค้นหาข้างหลัง', () => {
    render(
      <>
        <GlobalSearch />
        <div role="dialog" aria-modal="true">
          ล็อก
        </div>
      </>,
    );
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).not.toBe(screen.getByRole('combobox'));
  });

  it('กด / ที่ไหนก็ได้ = ไปช่องค้นหา · แต่ไม่ขโมย / ตอนพิมพ์ในช่องอื่น', () => {
    render(
      <>
        <input aria-label="อื่น" />
        <GlobalSearch />
      </>,
    );
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
    const other = screen.getByLabelText('อื่น');
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(document.activeElement).toBe(other);
    other.blur();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });
});
