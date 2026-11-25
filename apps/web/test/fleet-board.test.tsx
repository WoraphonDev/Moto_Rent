// รถและของแบบ 2 (หน้าตาใหม่ช่วง 3): กระดานจัดตามรุ่น · ค้นรหัส/ทะเบียน/สี · อุปกรณ์แถวละ 1 อย่าง · แก้จุดสังเกต · หมายเหตุเดิมไม่หาย
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const patch = vi.fn();
let params = new URLSearchParams('');
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => params, usePathname: () => '/fleet' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: (...a: unknown[]) => patch(...a) } }));
const { default: FleetPage } = await import('../src/app/(app)/fleet/page');

const click = { id: 't1', name: 'Motorbike', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000, variants: [], unitCount: 3 };
const fins = { id: 't2', name: 'ตีนกบ', tracking: 'quantity', codePrefix: null, pricePerDay: 10_000, unitCount: 0, variants: [{ id: 'v1', label: 'M', quantity: 8, available: 4 }, { id: 'v2', label: 'L', quantity: 2, available: 0 }] };
const base = { odometer: 1200, status: 'available', pricePerDay: 25_000, assetTypeId: 't1', typeName: 'Motorbike', rentalId: null, dueAt: null, customerName: null, hotelRoom: null, state: 'available', qrToken: 'q', notes: null, marks: null };
const assets = [
  { ...base, id: 'a1', code: 'C-01', model: 'Click 125', plate: 'กข 1234', color: 'แดง', notes: 'หมวก 2 ใบใต้เบาะ', marks: 'รอยขีดบังโคลน' },
  { ...base, id: 'a2', code: 'C-02', model: 'Click 125', plate: 'กข 5678', color: 'ขาว', state: 'rented', rentalId: 'r1', customerName: 'Anna Berg', dueAt: '2026-11-26T10:00:00.000Z' },
  { ...base, id: 'a3', code: 'P-01', model: 'PCX 160', plate: 'ขค 1', color: 'ดำ' },
];

beforeEach(() => {
  params = new URLSearchParams('');
  get.mockReset();
  patch.mockReset();
  patch.mockResolvedValue({ data: {} });
  get.mockImplementation((u: string) => {
    if (u === '/v1/assets') return Promise.resolve({ data: assets });
    if (u === '/v1/asset-types') return Promise.resolve({ data: [click, fins] });
    return new Promise(() => {});
  });
});
afterEach(cleanup);

describe('รถและของแบบกระดาน', () => {
  it('จัดตามรุ่น · ไทล์บอกชื่อผู้เช่า · ค้นทะเบียนได้ · อุปกรณ์ไซส์หมดเป็นสีแดง', async () => {
    render(<FleetPage />);
    expect(await screen.findByRole('heading', { name: /Click 125/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /PCX 160/ })).toBeTruthy();
    expect(screen.getByText(/Anna · คืน/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('ค้นรหัส ทะเบียน หรือสี'), { target: { value: '5678' } });
    expect(screen.queryByRole('heading', { name: /PCX 160/ })).toBeNull();
    expect(screen.getByRole('button', { name: /C-02/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /C-01/ })).toBeNull();
    const gear = screen.getByRole('button', { name: 'ดูรายละเอียด ตีนกบ' });
    expect(within(gear).getByText('L 0/2').className).toContain('badge-danger');
    expect(within(gear).getByText('M 4/8').className).toContain('badge-neutral');
  });

  it('แก้ไขรถ: มีช่องจุดสังเกต · หมายเหตุเดิมขึ้นในฟอร์ม (บันทึกแล้วไม่หาย)', async () => {
    params = new URLSearchParams('edit=a1');
    render(<FleetPage />);
    const marks = (await screen.findByLabelText(/จุดสังเกต/)) as HTMLInputElement;
    expect(marks.value).toBe('รอยขีดบังโคลน');
    expect((screen.getByLabelText(/หมายเหตุ/) as HTMLTextAreaElement).value).toBe('หมวก 2 ใบใต้เบาะ');
    fireEvent.change(marks, { target: { value: 'สติกเกอร์ฉลาม' } });
    fireEvent.submit(marks.closest('form')!);
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0]![1]).toMatchObject({ marks: 'สติกเกอร์ฉลาม', notes: 'หมวก 2 ใบใต้เบาะ' });
  });
});
