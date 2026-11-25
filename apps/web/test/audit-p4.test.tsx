// ประวัติการใช้งาน แบบ 2 (หน้าตาใหม่ช่วง 4): แบ่งตามวัน · ป้ายเสี่ยงพร้อมเหตุผล · ค่าเดิม→ใหม่ภาษาคน · เรื่องเดียวกันก่อน–หลัง
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { default: AuditPage } = await import('../src/app/(app)/audit/page');
afterEach(cleanup);

const it0 = (id: number, at: string, action: string, extra: Record<string, unknown> = {}) => ({ id, createdAt: at, action, entityType: 'rental', entityId: 'r1', risk: 'normal', before: null, after: null, reason: null, ip: null, actorId: 'u1', actorName: 'ต้น', deviceName: 'iPad หน้าร้าน', ...extra });
const late = it0(3, '2026-11-22T08:00:00.000Z', 'rental.returned', { risk: 'risky', before: { lateFee: 40_000 }, after: { lateFee: 0, method: 'cash' }, reason: 'ลูกค้าประจำ' });
const items = [late, it0(2, '2026-11-21T03:00:00.000Z', 'rental.released'), it0(1, '2026-11-21T02:00:00.000Z', 'rental.created')];

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (u: string) => {
    if (u.includes('entityType=rental')) return { data: { items, nextCursor: null, actors: [] } };
    return { data: { items, nextCursor: null, actors: [{ id: 'u1', displayName: 'ต้น' }], riskyCount: 1 } };
  });
});

describe('ประวัติแบบรายการ + รายละเอียด', () => {
  it('แบ่งตามวัน · ปุ่มเสี่ยงบอกจำนวน · กดรายการเสี่ยง = เหตุผล + ค่าเดิม→ใหม่ภาษาคน + เส้นเวลา', async () => {
    render(<AuditPage />);
    const list = await screen.findByRole('region', { name: 'รายการ' });
    await within(list).findByText('รับคืน');
    expect(within(list).getAllByRole('heading')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'เฉพาะรายการเสี่ยง 1' })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: /รับคืน/ }));
    const d = screen.getByRole('region', { name: /ต้น · รับคืน/ });
    expect(within(d).getByRole('note').textContent).toContain('ลดค่าคืนช้าจาก ฿400 เหลือ ฿0');
    expect(d.textContent).toContain('ค่าคืนช้า:');
    expect(d.textContent).toContain('ช่องทาง:');
    expect(d.textContent).toContain('เงินสด');
    expect(await within(d).findByText('ปล่อยรถออก')).toBeTruthy();
    expect(within(d).getByText('ปล่อยเช่า')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/v1/audit?entityType=rental&entityId=r1');
  });

  it('กดเฉพาะรายการเสี่ยง → ขอ risk=risky', async () => {
    render(<AuditPage />);
    fireEvent.click(await screen.findByRole('button', { name: /เฉพาะรายการเสี่ยง/ }));
    expect(get).toHaveBeenCalledWith('/v1/audit?risk=risky');
  });
});
