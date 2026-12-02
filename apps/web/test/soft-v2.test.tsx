// นุ่ม v2 (เจ้าของเลือก 2 ธ.ค. 2569 · mocks/soft-v2-mock.html)
// เปิดรายการแรกให้เองบนคอม · แถบยืนยันอีเมลปิดได้ (จำต่อผู้ใช้) · ช่องวันที่แบบไทย · ไทล์รถบอกสถานะด้วยจุด + คำอ่าน
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let pathname = '/rentals';
const replace = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn(), replace }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: () => new Promise(() => {}), post: vi.fn(), patch: vi.fn() } }));
const { useAutoSelectFirst, useWideMd } = await import('../src/components/auto-select');
const { AccountBanners } = await import('../src/components/account-banners');
const { DateInput, thaiDateLabel } = await import('../src/components/date-input');
const { VehicleTile } = await import('../src/components/vehicle-chip');

function setWide(wide: boolean) {
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width') ? wide : false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  replace.mockReset();
  pathname = '/rentals';
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  // @ts-expect-error คืนค่าเดิมของ jsdom (ไม่มี matchMedia)
  delete window.matchMedia;
});

describe('เปิดรายการแรกให้เอง (คอม)', () => {
  it('จอกว้าง + อยู่หน้ารายการ = replace ไปรายการแรก', () => {
    setWide(true);
    renderHook(() => useAutoSelectFirst('/rentals', '/rentals/r1'));
    expect(replace).toHaveBeenCalledWith('/rentals/r1', { scroll: false });
  });
  it('มือถือ/จอแคบ ไม่เปลี่ยน URL', () => {
    setWide(false);
    renderHook(() => useAutoSelectFirst('/rentals', '/rentals/r1'));
    expect(replace).not.toHaveBeenCalled();
  });
  it('เปิดรายละเอียดอยู่แล้ว · หรือไม่มีรายการ (เช่น กำลังค้นหา) = ไม่เปลี่ยน', () => {
    setWide(true);
    pathname = '/rentals/r9';
    renderHook(() => useAutoSelectFirst('/rentals', '/rentals/r1'));
    pathname = '/rentals';
    renderHook(() => useAutoSelectFirst('/rentals', null));
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('จอกว้าง (หน้าประวัติแสดงรายการแรกเฉพาะคอม)', () => {
  it('ไม่มี matchMedia / จอแคบ = ไม่กว้าง · จอกว้าง = กว้าง', () => {
    expect(renderHook(() => useWideMd()).result.current).toBe(false);
    setWide(false);
    expect(renderHook(() => useWideMd()).result.current).toBe(false);
    setWide(true);
    expect(renderHook(() => useWideMd()).result.current).toBe(true);
  });
});

describe('แถบยืนยันอีเมล', () => {
  const account = { emailVerified: false, recoveryPending: null };
  it('กดปิดแล้วหาย · เปิดใหม่ยังปิดอยู่สำหรับคนเดิม · อีกคนยังเห็น', () => {
    const { unmount } = render(<AccountBanners initial={account} userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'ปิดแถบยืนยันอีเมล' }));
    expect(screen.queryByText('ยังไม่ได้ยืนยันอีเมล')).toBeNull();
    unmount();
    render(<AccountBanners initial={account} userId="u1" />);
    expect(screen.queryByText('ยังไม่ได้ยืนยันอีเมล')).toBeNull();
    cleanup();
    render(<AccountBanners initial={account} userId="u2" />);
    expect(screen.getByText('ยังไม่ได้ยืนยันอีเมล')).toBeTruthy();
  });
});

describe('ช่องวันที่แบบไทย', () => {
  it('แปลง yyyy-mm-dd เป็นวันที่ไทย (พ.ศ.) · ค่าผิด/ว่าง = ไม่มีข้อความ', () => {
    const t = thaiDateLabel('2026-11-26');
    expect(t).toContain('26');
    expect(t).toContain('พ.ย.');
    expect(t).toContain('2569');
    expect(thaiDateLabel('')).toBe('');
    expect(thaiDateLabel('26/11/2026')).toBe('');
  });
  it('ช่องจริงยังเป็น date · ค่าที่ได้ยังเป็น yyyy-mm-dd · ชื่อช่องจาก label ไม่ปนข้อความไทย', () => {
    const onChange = vi.fn();
    render(
      <label>
        วันที่
        <DateInput value="2026-11-26" onChange={(e) => onChange(e.target.value)} />
      </label>,
    );
    const input = screen.getByLabelText('วันที่') as HTMLInputElement;
    expect(input.type).toBe('date');
    expect(input.parentElement?.getAttribute('data-label')).toContain('2569');
    fireEvent.change(input, { target: { value: '2026-12-02' } });
    expect(onChange).toHaveBeenCalledWith('2026-12-02');
  });
  it('พิมพ์ด้วยแป้นพิมพ์ = ซ่อนข้อความไทยให้เห็นช่องจริง · ออกจากช่อง = กลับเป็นวันที่ไทย · เลือกจากปฏิทินไม่ซ่อน', () => {
    render(<DateInput aria-label="วันเช็คเอาท์" value="2026-11-26" onChange={() => {}} />);
    const input = screen.getByLabelText('วันเช็คเอาท์');
    const box = input.parentElement!;
    fireEvent.change(input, { target: { value: '2026-11-27' } });
    expect(box.hasAttribute('data-typing')).toBe(false);
    fireEvent.keyDown(input, { key: '2' });
    expect(box.hasAttribute('data-typing')).toBe(true);
    fireEvent.blur(input);
    expect(box.hasAttribute('data-typing')).toBe(false);
  });
});

describe('ไทล์รถ', () => {
  const v = { id: 'a1', code: 'C-03', typeName: 'Click 125', model: null, color: 'แดง', plate: 'กข 1203', coverMediaId: null };
  it('ไม่มีบรรทัดสถานะ (กระดานภาพรวมร้าน) ก็ยังมีจุดสถานะ · คำอ่านบอกสถานะ', () => {
    render(<VehicleTile v={v} state="overdue" onOpen={vi.fn()} />);
    const btn = screen.getByRole('button');
    expect(btn.getAttribute('aria-label')).toContain('เลยกำหนด');
    expect(btn.querySelector('i[aria-hidden="true"]')).not.toBeNull();
  });
});
