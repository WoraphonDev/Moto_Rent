// popup รถตัวเดียวใช้ทุกหน้า (mock vehicle-chip): ทะเบียน/สี/รุ่นตัวโต · ‹ › บอกตำแหน่ง · ปุ่มเปลี่ยนตามหน้า
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
let role = 'staff';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { AssetPopup } = await import('../src/components/asset-popup');

const detail = (id: string, over: Record<string, unknown> = {}) => ({
  asset: { id, code: id.toUpperCase(), typeId: 't', typeName: 'Honda Click', publicName: null, tracking: 'unit', model: 'Click 125', plate: 'กข 4211', color: 'ขาว', odometer: 10620, status: 'available', pricePerDay: 25_000, notes: null, coverMediaId: null, ownCover: false, qrToken: 'q' },
  state: 'available',
  currentRental: null,
  nextBooking: null,
  service: { intervalKm: null, nextServiceOdometer: null, remainingKm: null },
  lastReturnPhotos: [],
  lastReturnAt: null,
  lastReturnByName: null,
  damage: [],
  history: [],
  ...over,
});

beforeEach(() => {
  role = 'staff';
  get.mockReset();
  get.mockImplementation(async (url: string) => ({ data: detail(url.split('/')[3]!) }));
});
afterEach(cleanup);

describe('popup รถ', () => {
  it('หัว = รหัส รุ่น สี สถานะ · ช่องตัวโต ทะเบียน/สี/รุ่น · ‹ › พร้อมตำแหน่งในรายการ', async () => {
    const u = userEvent.setup();
    const nav = vi.fn();
    render(<AssetPopup assetId="c03" ids={['c01', 'c03', 'c05']} onNavigate={nav} onClose={vi.fn()} />);
    expect(await screen.findByText('2 จาก 3 ในรายการ')).toBeTruthy();
    expect(screen.getByText('ทะเบียน')).toBeTruthy();
    expect(screen.getByText('กข 4211')).toBeTruthy();
    expect(screen.getByText('ว่าง')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'คันถัดไป' }));
    expect(nav).toHaveBeenCalledWith('c05');
    await u.click(screen.getByRole('button', { name: 'คันก่อนหน้า' }));
    expect(nav).toHaveBeenCalledWith('c01');
  });

  it('ไม่ใส่ปุ่มของหน้า: รถว่าง = ปล่อยเช่าคันนี้ · พนักงานไม่เห็นส่งซ่อม/แก้ไข (สิทธิ์เดิม)', async () => {
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'ปล่อยเช่าคันนี้' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'ส่งซ่อม' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'แก้ไข / รูป / QR' })).toBeNull();
  });

  it('เจ้าของ/ผู้จัดการเห็นส่งซ่อมและแก้ไข', async () => {
    role = 'manager';
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'ส่งซ่อม' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'แก้ไข / รูป / QR' })).toBeTruthy();
  });

  it('มีจุดสังเกต = แสดงใต้ช่องตัวโต · ไม่มี = ไม่แสดง (ช่วง 2c)', async () => {
    get.mockImplementation(async () => ({ data: detail('c03', { asset: { ...detail('c03').asset, marks: 'สติกเกอร์ฉลามข้างซ้าย' } }) }));
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    expect(await screen.findByText('สติกเกอร์ฉลามข้างซ้าย')).toBeTruthy();
    cleanup();
    get.mockImplementation(async () => ({ data: detail('c03') }));
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    await screen.findByText('กข 4211');
    expect(screen.queryByText(/จุดสังเกต/)).toBeNull();
  });

  it('หน้าส่งปุ่มของตัวเองมา (เช่น นับรถ "เจอแล้ว") แทนปุ่มตามสถานะ', async () => {
    const u = userEvent.setup();
    const found = vi.fn();
    render(<AssetPopup assetId="c03" onClose={vi.fn()} actions={(d) => <button type="button" className="btn btn-primary" onClick={() => found(d.asset.id)}>เจอแล้ว</button>} />);
    await u.click(await screen.findByRole('button', { name: 'เจอแล้ว' }));
    expect(found).toHaveBeenCalledWith('c03');
    expect(screen.queryByRole('link', { name: 'ปล่อยเช่าคันนี้' })).toBeNull();
  });

  it('หน้าปล่อยเช่า: เลือกคันนี้ · คันไม่ว่างกดไม่ได้', async () => {
    get.mockImplementation(async () => ({ data: detail('c03', { state: 'rented', currentRental: { id: 'r1', customerName: 'Mia', room: '31', dueAt: '2026-11-25T05:30:00Z' } }) }));
    render(<AssetPopup assetId="c03" onClose={vi.fn()} onPick={vi.fn()} />);
    const b = await screen.findByRole('button', { name: 'คันนี้ไม่ว่าง' });
    expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'เปิดสัญญา' }).getAttribute('href')).toBe('/rentals/r1');
  });

  it('สัญญาที่ยังไม่กดปล่อยรถ: ปุ่มหลัก = ไปถ่ายรูป / ปล่อยรถ (ไม่ใช่รับคืน) · ปล่อยแล้ว = รับคืนคันนี้', async () => {
    const cur = { id: 'r1', customerName: 'Mia', room: '31', dueAt: '2026-11-25T05:30:00Z' };
    get.mockImplementation(async () => ({ data: detail('c03', { state: 'rented', currentRental: { ...cur, released: false } }) }));
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    expect((await screen.findByRole('link', { name: 'ไปถ่ายรูป / ปล่อยรถ' })).getAttribute('href')).toBe('/rentals/r1/release');
    expect(screen.queryByRole('link', { name: 'รับคืนคันนี้' })).toBeNull();
    cleanup();
    get.mockImplementation(async () => ({ data: detail('c03', { state: 'rented', currentRental: { ...cur, released: true } }) }));
    render(<AssetPopup assetId="c03" onClose={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'รับคืนคันนี้' })).toBeTruthy();
  });
});
