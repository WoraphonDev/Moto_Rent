import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let params = new URLSearchParams('');
const replace = vi.fn();
const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();

vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ replace }) }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a), post: (...a: unknown[]) => post(...a) } }));

const { default: MaintenancePage } = await import('../src/app/(app)/maintenance/page');

const due = (id: string, code: string) => ({ id, code, model: null, status: 'available', odometer: null, nextServiceOdometer: null, insuranceExpiresOn: null, taxExpiresOn: null, typeName: 'Scooter', serviceIntervalKm: null, items: [], urgency: 'ok' });

function setup(fleet: Array<{ id: string; state: string }> | Error) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets: [due('a1', 'QA-01'), due('a2', 'QA-02')] } };
    if (url === '/v1/maintenance') return { data: [] };
    if (url === '/v1/assets') {
      if (fleet instanceof Error) throw fleet;
      return { data: fleet };
    }
    throw new Error(url);
  });
}

const select = () => document.getElementById('record-asset') as HTMLSelectElement;

beforeEach(() => {
  params = new URLSearchParams('');
  replace.mockReset();
  get.mockReset();
});
afterEach(cleanup);

describe('UX-B01 สภาพรถ ≠ ว่างให้เช่า', () => {
  it('รถที่มีสัญญา active ไม่ถูกเขียนว่า “พร้อมให้เช่า” · บอกว่าเช่าอยู่', async () => {
    setup([
      { id: 'a1', state: 'rented' },
      { id: 'a2', state: 'available' },
    ]);
    render(<MaintenancePage />);
    const card = (await screen.findByText('QA-01', { selector: 'span' })).closest('article')!;
    expect(card.textContent).not.toContain('พร้อมให้เช่า');
    expect(card.textContent).toContain('สภาพพร้อมใช้');
    expect(card.textContent).toContain('เช่าอยู่');
    const free = screen.getByText('QA-02', { selector: 'span' }).closest('article')!;
    expect(free.textContent).toContain('ว่าง');
  });

  it('โหลดสถานะเช่าไม่ได้ → ไม่เดาว่าว่าง', async () => {
    setup(new Error('x'));
    render(<MaintenancePage />);
    const card = (await screen.findByText('QA-01', { selector: 'span' })).closest('article')!;
    expect(card.textContent).not.toMatch(/พร้อมให้เช่า|· ว่าง/);
  });
});

describe('F06 ?asset=<id> จากหน้ารถ', () => {
  it('ลิงก์ตรง → เลือกรถคันนั้นในฟอร์ม · บอกบริบท · ไม่ส่งซ่อม/ไม่บันทึกเอง · ล้าง query', async () => {
    params = new URLSearchParams('asset=a2');
    setup([]);
    render(<MaintenancePage />);
    await waitFor(() => expect(select().value).toBe('a2'));
    expect(screen.getByRole('status').textContent).toContain('QA-02');
    expect(replace).toHaveBeenCalledWith('/maintenance', { scroll: false });
    expect(patch).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    // ประวัติยังแสดงทุกคัน (ไม่กรองเงียบ ๆ)
    expect((screen.getByLabelText('ประวัติของรถ') as HTMLSelectElement).value).toBe('');
  });

  it('id ไม่รู้จัก/ไม่มีสิทธิ์ → ไม่เลือกอะไร · บอกให้เลือกเอง', async () => {
    params = new URLSearchParams('asset=zzz');
    setup([]);
    render(<MaintenancePage />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('ไม่พบรถจากลิงก์'));
    expect(select().value).toBe('');
  });

  it('query เปลี่ยนบนหน้าเดิม (ไม่ mount ใหม่) → เลือกคันใหม่ · ปิดข้อความได้', async () => {
    setup([]);
    const { rerender } = render(<MaintenancePage />);
    await screen.findByText('QA-01', { selector: 'span' });
    expect(select().value).toBe('');
    params = new URLSearchParams('asset=a1');
    rerender(<MaintenancePage />);
    await waitFor(() => expect(select().value).toBe('a1'));
    await act(async () => screen.getByRole('button', { name: 'ปิดข้อความ' }).click());
    expect(screen.queryByRole('status')).toBeNull();
    expect(select().value).toBe('a1');
  });
});
