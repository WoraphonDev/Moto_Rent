// ซ่อมบำรุง แบบ 1 (หน้าตาใหม่ช่วง 4): คิวงานเรียงความด่วน ปกติพับไว้ · กดงาน = ฟอร์มเลือกรถ+งานให้ · แท็บค่าซ่อมรายเดือน
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(''), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: vi.fn(), post: vi.fn() } }));
const { default: MaintenancePage } = await import('../src/app/(app)/maintenance/page');

const base = { model: null, status: 'available', odometer: 5_120, nextServiceOdometer: 5_000, insuranceExpiresOn: null, taxExpiresOn: null, typeName: 'Click', serviceIntervalKm: 1_000 };
const assets = [
  { ...base, id: 'a1', code: 'C03', urgency: 'overdue', items: [{ kind: 'oil', urgency: 'overdue', remaining: -120, dueAt: 5_000 }] },
  { ...base, id: 'a2', code: 'C04', status: 'maintenance', urgency: 'ok', items: [] },
  { ...base, id: 'a3', code: 'C05', urgency: 'soon', items: [{ kind: 'tax', urgency: 'soon', remaining: 10, dueAt: '2026-12-01' }] },
  { ...base, id: 'a4', code: 'C06', urgency: 'ok', items: [] },
];
const months = [
  { month: '2026-11', total: 495_000, jobs: 4, vehicles: 3, byKind: { oil: 105_000, tire: 390_000 }, damage: 20_000 },
  { month: '2026-10', total: 300_000, jobs: 2, vehicles: 2, byKind: { repair: 300_000 }, damage: 0 },
  ...Array.from({ length: 10 }, (_, i) => ({ month: `2026-0${9 - Math.min(i, 8)}`.slice(0, 7), total: 0, jobs: 0, vehicles: 0, byKind: {}, damage: 0 })),
];

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (u: string) => {
    if (u === '/v1/maintenance/due') return { data: { today: '2026-11-21', assets } };
    if (u === '/v1/maintenance/monthly') return { data: { today: '2026-11-21', fleet: 30, months } };
    if (u.startsWith('/v1/maintenance?from=2026-11')) return { data: [{ id: 'm1', assetId: 'a1', code: 'C03', kind: 'tire', description: 'ยางหลัง', cost: 390_000, odometer: null, performedOn: '2026-11-03', by: 'นิด', createdAt: '' }] };
    // มีประวัติเก่า 1 รายการ (ร้านที่ยังไม่เคยบันทึกงานซ่อมจะไม่เห็นการ์ดประวัติ)
    if (u === '/v1/maintenance') return { data: [{ id: 'm0', assetId: 'a1', code: 'C03', kind: 'tire', description: 'ยางหน้า', cost: 0, odometer: null, performedOn: '2025-01-05', by: 'นิด', createdAt: '' }] };
    if (u.startsWith('/v1/maintenance?')) return { data: [] };
    if (u === '/v1/assets') return { data: [] };
    return new Promise(() => {});
  });
});
afterEach(cleanup);

describe('คิวงาน', () => {
  it('ต้องทำเลย → กำลังซ่อม → ใกล้ถึง · ปกติพับไว้ · กดงาน = ฟอร์มเลือกรถและงานให้', async () => {
    render(<MaintenancePage />);
    const q = await screen.findByRole('region', { name: 'คิวงานซ่อม' });
    const heads = within(q).getAllByRole('heading').map((h) => h.textContent);
    expect(heads.map((h) => h!.replace(/\s.*$/, ''))).toEqual(['ต้องทำเลย', 'กำลังซ่อม', 'ใกล้ถึง']);
    // ปกติ = แถวเดียว กดแล้วเปิด popup (ไม่กางลงในหน้า)
    expect(within(q).getByRole('button', { name: /^ปกติ 1 คัน/ }).getAttribute('aria-haspopup')).toBe('dialog');
    expect(within(q).getByRole('button', { name: /^C03/ }).textContent).toContain('เลยรอบมา 120 กม.');
    fireEvent.click(within(q).getByRole('button', { name: /^C05/ }));
    expect((document.getElementById('record-asset') as HTMLSelectElement).value).toBe('a3');
    expect((screen.getByLabelText('งาน') as HTMLSelectElement).value).toBe('tax');
    expect((screen.getByLabelText('ประวัติของรถ') as HTMLSelectElement).value).toBe('a3');
  });
});

describe('ฟอร์มบันทึกงานซ่อม (ผู้ตรวจช่วง 4 ข้อ 1)', () => {
  it('กรอกก่อนแล้วค่อยเลือกรถ = ช่องที่กรอกไม่หาย', async () => {
    render(<MaintenancePage />);
    await screen.findByRole('region', { name: 'คิวงานซ่อม' });
    fireEvent.change(screen.getByLabelText('งาน'), { target: { value: 'tire' } });
    fireEvent.change(screen.getByLabelText('รายละเอียด'), { target: { value: 'ยางหลัง' } });
    fireEvent.change(document.getElementById('record-asset')!, { target: { value: 'a4' } });
    expect((screen.getByLabelText('งาน') as HTMLSelectElement).value).toBe('tire');
    expect((screen.getByLabelText('รายละเอียด') as HTMLInputElement).value).toBe('ยางหลัง');
  });
});

describe('ค่าซ่อมรายเดือน', () => {
  it('4 ตัวเลข · แยกประเภท (%) · คันสูงสุด · ส่งออก CSV', async () => {
    render(<MaintenancePage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'ค่าซ่อมรายเดือน' }));
    expect(await screen.findByText('+฿1,950 จากเดือนก่อน')).toBeTruthy();
    expect(screen.getByText('4 งาน · 3 คัน')).toBeTruthy();
    expect(screen.getByText('฿165')).toBeTruthy();
    expect(screen.getByText('79%')).toBeTruthy();
    expect(await screen.findByText('รวม 1 รายการ')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ส่งออก CSV' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
