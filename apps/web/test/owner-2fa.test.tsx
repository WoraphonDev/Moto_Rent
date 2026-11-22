import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
let role: 'owner' | 'manager' = 'owner';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/owner' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role, org: { id: 'o1' }, user: { id: 'u1' } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));

const { default: OwnerPage } = await import('../src/app/(app)/owner/page');
afterEach(() => {
  cleanup();
  get.mockReset();
  role = 'owner';
});

const NOW = {
  date: '2026-11-22',
  out: [],
  overdueCount: 0,
  passports: [],
  cashDepositsHeld: { total: 0, count: 0 },
  openShifts: [],
  expectedCashNow: 0,
  mismatches: [],
  cancellationsToday: [],
  unreleased: [],
  fleet: { morning: null, evening: null, morningOverdue: false },
  releasedToday: 0,
};
function serve(enabled: boolean) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/owner/now') return { data: NOW };
    if (url === '/v1/auth/2fa') return { data: { enabled, backupLeft: 0, required: true } };
    throw new Error('unexpected ' + url);
  });
}
const REMIND = /ยังไม่เปิดยืนยันตัวตน 2 ชั้น/;

describe('ตาเจ้าของร้าน · เตือนยังไม่เปิด 2 ชั้น', () => {
  it('เจ้าของยังไม่เปิด → มีบรรทัดในกล่อง ต้องดู ลิงก์ไปหน้าพนักงานและเครื่อง', async () => {
    serve(false);
    render(<OwnerPage />);
    const link = await screen.findByRole('link', { name: REMIND });
    expect(link.getAttribute('href')).toBe('/settings/staff');
    expect(screen.getByText('1 เรื่อง')).toBeTruthy();
  });

  it('เปิดแล้ว → ไม่มีบรรทัดเตือน', async () => {
    serve(true);
    render(<OwnerPage />);
    expect(await screen.findByText(/ทุกอย่างตรง/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: REMIND })).toBeNull();
  });

  it('ผู้จัดการ → ไม่เห็น และไม่ถามสถานะ 2 ชั้น', async () => {
    role = 'manager';
    serve(false);
    render(<OwnerPage />);
    expect(await screen.findByText(/ทุกอย่างตรง/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: REMIND })).toBeNull();
    expect(get).not.toHaveBeenCalledWith('/v1/auth/2fa');
  });
});
