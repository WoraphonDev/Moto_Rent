// B2 · SET-04/05 รถและของ: ประเภทโหลดล้มไม่ค้าง skeleton (04a) · พนักงานเปิด ?edit= เห็นแค่ไมล์/หมายเหตุ (04b)
// หน้าสติกเกอร์โหลดล้มไม่ค้าง (05)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const patch = vi.fn();
let role = 'staff';
let params = new URLSearchParams('');
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => params, usePathname: () => '/fleet' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: (...a: unknown[]) => patch(...a) } }));
const { default: FleetPage } = await import('../src/app/(app)/fleet/page');
const { default: StickersPage } = await import('../src/app/(app)/fleet/stickers/page');

const type = { id: 't1', name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000, variants: [], unitCount: 1 };
const asset = { id: 'a1', code: 'C-01', model: 'Click 125', plate: 'กข 1234', color: 'แดง', odometer: 1200, status: 'available', pricePerDay: 25_000, assetTypeId: 't1', typeName: 'Click', rentalId: null, dueAt: null, customerName: null, hotelRoom: null, state: 'available', notes: null, qrToken: 'q1' };

beforeEach(() => {
  role = 'staff';
  params = new URLSearchParams('');
  get.mockReset();
  patch.mockReset();
  patch.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('SET-04/05', () => {
  it('04a ประเภทโหลดล้ม → แจ้ง + ลองใหม่ แล้วเข้าได้', async () => {
    let fail = true;
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/asset-types') {
        if (fail) throw new ApiError(503, 'http_503');
        return { data: [type] };
      }
      return { data: [asset] };
    });
    render(<FleetPage />);
    expect(await screen.findByText(/โหลดประเภทของให้เช่าไม่สำเร็จ/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    await waitFor(() => expect(screen.queryByText(/ไม่สำเร็จ/)).toBeNull());
  });

  it('04b พนักงานเปิด ?edit= → มีแค่เลขไมล์/หมายเหตุ · บันทึกไม่ส่งรุ่น/สี/ทะเบียน', async () => {
    params = new URLSearchParams('edit=a1');
    get.mockImplementation(async (url: string) => ({ data: url === '/v1/asset-types' ? [type] : [asset] }));
    render(<FleetPage />);
    const odo = (await screen.findByLabelText('เลขไมล์')) as HTMLInputElement;
    expect(screen.queryByLabelText('รุ่น')).toBeNull();
    expect(screen.queryByLabelText('ทะเบียน')).toBeNull();
    expect(screen.queryByText('ออก QR ใหม่')).toBeNull();
    fireEvent.change(odo, { target: { value: '1300' } });
    fireEvent.submit(odo.closest('form')!);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/assets/a1', { notes: '', odometer: 1300 }));
  });

  it('05 สติกเกอร์: โหลดรถล้ม → แจ้ง + ลองใหม่', async () => {
    role = 'owner';
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') throw new ApiError(503, 'http_503');
      return { data: [type] };
    });
    render(<StickersPage />);
    expect(await screen.findByText(/โหลดรายการรถไม่สำเร็จ/)).toBeTruthy();
  });
});
