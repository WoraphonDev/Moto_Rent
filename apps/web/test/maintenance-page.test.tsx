import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pick, valueOf } from './pick';

let params = new URLSearchParams('');
const replace = vi.fn();
const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();

vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ replace }) }));
let role = 'staff';
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a), post: (...a: unknown[]) => post(...a) } }));

const { default: MaintenancePage } = await import('../src/app/(app)/maintenance/page');

const due = (id: string, code: string) => ({ id, code, model: null, status: 'available', odometer: null, nextServiceOdometer: null, insuranceExpiresOn: null, taxExpiresOn: null, typeName: 'Scooter', serviceIntervalKm: null, items: [], urgency: 'ok' });

function setup(fleet: Array<{ id: string; state: string }> | Error) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets: [due('a1', 'QA-01'), due('a2', 'QA-02')] } };
    // มีประวัติเก่า 1 รายการ (ร้านที่ยังไม่เคยบันทึกงานซ่อมจะไม่เห็นการ์ดประวัติ)
    if (url === '/v1/maintenance') return { data: [{ id: 'm0', assetId: 'a1', code: 'QA-01', kind: 'tire', description: 'ยางหน้า', cost: 0, odometer: null, performedOn: '2025-01-05', by: 'นิด', createdAt: '' }] };
    if (url === '/v1/assets') {
      if (fleet instanceof Error) throw fleet;
      return { data: fleet };
    }
    throw new Error(url);
  });
}

const select = () => document.getElementById('record-asset');
/** หน้าตาใหม่ช่วง 4: รายละเอียดคันขึ้นเมื่อกดงานในคิว (ไม่ใช่การ์ดทุกคันเรียงกัน) */
// รถที่ยังไม่ถึงกำหนดอยู่ในแถว "ปกติ N คัน" → กดแล้วเปิด popup ก่อน (เจ้าของ 27 พ.ย.: ดูรายละเอียด = popup)
const openNormal = async () => fireEvent.click(await screen.findByRole('button', { name: /^ปกติ \d+ คัน/ }));
const open = async (code: string) => {
  await openNormal();
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${code}`) }));
  // ช่องเลือกรถ (ตัวเลือกกลาง) ก็แสดงรหัสเดียวกัน → เอาเฉพาะที่อยู่ในการ์ด
  return screen.getAllByText(code, { selector: 'span' }).map((s) => s.closest('article')).find(Boolean)!;
};

beforeEach(() => {
  params = new URLSearchParams('');
  replace.mockReset();
  get.mockReset();
  patch.mockReset();
  post.mockReset();
  role = 'staff';
});
afterEach(cleanup);

describe('UX-B01 สภาพรถ ≠ ว่างให้เช่า', () => {
  it('รถที่มีสัญญา active ไม่ถูกเขียนว่า “พร้อมให้เช่า” · บอกว่าเช่าอยู่', async () => {
    setup([
      { id: 'a1', state: 'rented' },
      { id: 'a2', state: 'available' },
    ]);
    render(<MaintenancePage />);
    const card = await open('QA-01');
    expect(card.textContent).not.toContain('พร้อมให้เช่า');
    expect(card.textContent).toContain('สภาพพร้อมใช้');
    expect(card.textContent).toContain('เช่าอยู่');
    const free = await open('QA-02');
    expect(free.textContent).toContain('ว่าง');
  });

  it('โหลดสถานะเช่าไม่ได้ → ไม่เดาว่าว่าง', async () => {
    setup(new Error('x'));
    render(<MaintenancePage />);
    const card = await open('QA-01');
    expect(card.textContent).not.toMatch(/พร้อมให้เช่า|· ว่าง/);
  });
});

describe('F06 ?asset=<id> จากหน้ารถ', () => {
  it('ลิงก์ตรง → เลือกรถคันนั้นในฟอร์ม · บอกบริบท · ไม่ส่งซ่อม/ไม่บันทึกเอง · ล้าง query', async () => {
    params = new URLSearchParams('asset=a2');
    setup([]);
    render(<MaintenancePage />);
    await waitFor(() => expect(valueOf(select())).toBe('a2'));
    expect(screen.getByRole('status').textContent).toContain('QA-02');
    expect(replace).toHaveBeenCalledWith('/maintenance', { scroll: false });
    expect(patch).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    // ประวัติยังแสดงทุกคัน (ไม่กรองเงียบ ๆ)
    expect(valueOf(screen.getByLabelText('ประวัติของรถ'))).toBe('');
  });

  it('id ไม่รู้จัก/ไม่มีสิทธิ์ → ไม่เลือกอะไร · บอกให้เลือกเอง', async () => {
    params = new URLSearchParams('asset=zzz');
    setup([]);
    render(<MaintenancePage />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('ไม่พบรถจากลิงก์'));
    expect(valueOf(select())).toBe('');
  });

  it('query เปลี่ยนบนหน้าเดิม (ไม่ mount ใหม่) → เลือกคันใหม่ · ปิดข้อความได้', async () => {
    setup([]);
    const { rerender } = render(<MaintenancePage />);
    await screen.findByRole('button', { name: /^ปกติ \d+ คัน/ });
    expect(valueOf(select())).toBe('');
    params = new URLSearchParams('asset=a1');
    rerender(<MaintenancePage />);
    await waitFor(() => expect(valueOf(select())).toBe('a1'));
    await act(async () => screen.getByRole('button', { name: 'ปิดข้อความ' }).click());
    expect(screen.queryByRole('status')).toBeNull();
    expect(valueOf(select())).toBe('a1');
  });
});

describe('review P2-1: สถานะเช่าต้อง refresh และไม่ค้าง', () => {
  const card = (code: string) => screen.getAllByText(code, { selector: 'span' }).map((s) => s.closest('article')).find(Boolean)!;
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
    return { promise, resolve, reject };
  }

  it('หลัง action (run) โหลดสถานะเช่าใหม่: ว่าง → เช่าอยู่ · ระหว่างรอไม่แสดง “ว่าง” ค้าง', async () => {
    role = 'owner';
    let fleetCall = 0;
    const second = deferred<{ data: unknown }>();
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets: [due('a1', 'QA-01')] } };
      if (url === '/v1/maintenance') return { data: [] };
      fleetCall++;
      return fleetCall === 1 ? { data: [{ id: 'a1', state: 'available' }] } : second.promise;
    });
    patch.mockResolvedValue({ data: {} });
    render(<MaintenancePage />);
    await open('QA-01');
    await waitFor(() => expect(card('QA-01').textContent).toContain('· ว่าง'));
    await act(async () => screen.getByRole('button', { name: 'ส่งซ่อม' }).click());
    await waitFor(() => expect(fleetCall).toBe(2));
    expect(card('QA-01').textContent).not.toContain('ว่าง');
    await act(async () => second.resolve({ data: [{ id: 'a1', state: 'rented' }] }));
    await waitFor(() => expect(card('QA-01').textContent).toContain('เช่าอยู่ ยังไม่คืน'));
  });

  it('refresh สถานะเช่าล้มเหลว → ไม่แสดงสถานะเก่า', async () => {
    role = 'owner';
    let fleetCall = 0;
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets: [due('a1', 'QA-01')] } };
      if (url === '/v1/maintenance') return { data: [] };
      fleetCall++;
      if (fleetCall === 1) return { data: [{ id: 'a1', state: 'available' }] };
      throw new Error('down');
    });
    patch.mockResolvedValue({ data: {} });
    render(<MaintenancePage />);
    await open('QA-01');
    await waitFor(() => expect(card('QA-01').textContent).toContain('· ว่าง'));
    await act(async () => screen.getByRole('button', { name: 'ส่งซ่อม' }).click());
    await waitFor(() => expect(fleetCall).toBe(2));
    await waitFor(() => expect(card('QA-01').textContent).not.toMatch(/ว่าง|เช่าอยู่/));
  });

  it('คำตอบเก่ามาทีหลังคำตอบใหม่ → ไม่ทับ', async () => {
    role = 'owner';
    const calls: Array<ReturnType<typeof deferred<{ data: unknown }>>> = [];
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets: [due('a1', 'QA-01')] } };
      if (url === '/v1/maintenance') return { data: [] };
      const d = deferred<{ data: unknown }>();
      calls.push(d);
      return d.promise;
    });
    patch.mockResolvedValue({ data: {} });
    render(<MaintenancePage />);
    await open('QA-01');
    await act(async () => screen.getByRole('button', { name: 'ส่งซ่อม' }).click());
    await waitFor(() => expect(calls.length).toBe(2));
    await act(async () => calls[1]!.resolve({ data: [{ id: 'a1', state: 'rented' }] }));
    await act(async () => calls[0]!.resolve({ data: [{ id: 'a1', state: 'available' }] }));
    expect(card('QA-01').textContent).toContain('เช่าอยู่ ยังไม่คืน');
    expect(card('QA-01').textContent).not.toContain('· ว่าง');
  });
});

describe('review P2-2: ?asset เปลี่ยนจากคันที่ถูกต้อง → id ไม่รู้จัก', () => {
  it('a1 → zzz ล้างรถที่เลือก + เตือน · ไม่ POST/PATCH · แล้ว a2 กลับมาใช้ได้', async () => {
    params = new URLSearchParams('asset=a1');
    setup([]);
    const { rerender } = render(<MaintenancePage />);
    await waitFor(() => expect(valueOf(select())).toBe('a1'));
    params = new URLSearchParams('asset=zzz');
    rerender(<MaintenancePage />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('ไม่พบรถจากลิงก์'));
    expect(valueOf(select())).toBe('');
    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
    params = new URLSearchParams('asset=a2');
    rerender(<MaintenancePage />);
    await waitFor(() => expect(valueOf(select())).toBe('a2'));
    expect(screen.getByRole('status').textContent).toContain('QA-02');
  });
});
