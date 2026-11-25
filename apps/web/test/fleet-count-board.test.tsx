// นับรถแบบกระดานเช็คชื่อ (หน้าตาใหม่ช่วง 3 · mock นับรถ แบบ 2 ทีละขั้น)
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1' } }, reload: vi.fn() }) }));
vi.mock('@/components/qr-scanner', () => ({ QrScanner: () => null, parseScan: () => null }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: FleetCountPage } = await import('../src/app/(app)/fleet-count/page');

const A = (id: string, code: string, result: string, extra: Record<string, unknown> = {}) => ({ id, code, status: 'available', scannedAt: null, rentalId: null, customer: null, result, typeName: 'Motorbike', model: code.startsWith('C') ? 'Click 125' : 'PCX 160', color: null, plate: null, ...extra });
const live = {
  id: 'f1', kind: 'evening', date: '2026-11-25', startedAt: '2026-11-25T11:05:00.000Z', completedAt: null, missingCount: null, by: 'นิด', snapshot: 'live',
  counts: { total: 5, seen: 1, out: 1, maintenance: 0, missing: 2, seen_but_rented: 1 },
  assets: [A('a1', 'C01', 'seen'), A('a2', 'C02', 'missing'), A('a3', 'C03', 'out'), A('a4', 'C11', 'seen_but_rented', { rentalId: 'r9', customer: 'Noah' }), A('a5', 'P06', 'missing')],
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation((path: string) => (path === '/v1/fleet-counts/today' ? Promise.resolve({ data: { date: '2026-11-25', morning: null, evening: null, morningOverdue: false } }) : Promise.reject(new Error(path))));
  post.mockImplementation((path: string) => {
    if (path === '/v1/fleet-counts') return Promise.resolve({ data: live });
    if (path === '/v1/fleet-counts/f1/scan') return Promise.resolve({ data: { ...live, counts: { ...live.counts, seen: 2, missing: 1 }, assets: live.assets.map((a) => (a.id === 'a2' ? { ...a, result: 'seen' } : a)), scanned: { code: 'C02' } } });
    if (path === '/v1/fleet-counts/f1/complete') return Promise.resolve({ data: { ...live, completedAt: '2026-11-25T11:32:00.000Z', missingCount: 1, assets: live.assets.map((a) => (a.id === 'a2' ? { ...a, result: 'seen' } : a)), counts: { ...live.counts, seen: 2, missing: 1 } } });
    return Promise.reject(new Error(path));
  });
});
afterEach(cleanup);

describe('นับรถแบบกระดาน', () => {
  it('จัดตามรุ่น · แตะไทล์ที่ยังไม่เจอ = เจอแล้ว · คันที่ออกแตะไม่ได้ · สัญญาเปิดค้างมีปุ่มไปรับคืน', async () => {
    const u = userEvent.setup();
    render(<FleetCountPage />);
    await u.click(await screen.findByRole('button', { name: /นับเย็น/ }));
    expect(await screen.findByRole('heading', { name: /Click 125/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /PCX 160/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ไปรับคืน' }).getAttribute('href')).toBe('/rentals/r9');
    // คันที่ออกกับลูกค้า: แตะ = ดูรถ ไม่ใช่นับว่าเจอ
    get.mockImplementation(() => new Promise(() => {}));
    await u.click(screen.getByRole('button', { name: 'C03 ออกกับลูกค้า' }));
    expect(post).not.toHaveBeenCalledWith('/v1/fleet-counts/f1/scan', { assetId: 'a3' });
    await u.click(screen.getByRole('button', { name: 'C02 ยังไม่เจอ · แตะ = เจอแล้ว' }));
    expect(post).toHaveBeenCalledWith('/v1/fleet-counts/f1/scan', { assetId: 'a2' });
  });

  it('จบทั้งที่ยังไม่ครบ = ถามก่อน (นับต่อ / จบการนับ) · จบแล้วไทล์ที่ไม่เจอเป็น "ไม่เจอ"', async () => {
    const u = userEvent.setup();
    render(<FleetCountPage />);
    await u.click(await screen.findByRole('button', { name: /นับเย็น/ }));
    await u.click(await screen.findByRole('button', { name: 'จบการนับ' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/C02 · Click 125/)).toBeTruthy();
    await u.click(within(dlg).getByRole('button', { name: 'นับต่อ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post).not.toHaveBeenCalledWith('/v1/fleet-counts/f1/complete');
    await u.click(screen.getByRole('button', { name: 'จบการนับ' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'จบการนับ' }));
    expect(post).toHaveBeenCalledWith('/v1/fleet-counts/f1/complete');
    expect(await screen.findByRole('button', { name: 'P06 ไม่เจอ' })).toBeTruthy();
  });
});
