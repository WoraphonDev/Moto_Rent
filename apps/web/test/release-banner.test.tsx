// B1 หลัง Codex review ข้อ 2 · ป้ายปล่อยรถรอส่งบนหน้าบิล (mock V1B1PayFix สถานะ "ปล่อยรถรอส่ง ถูกปฏิเสธ/ยืนยันแล้ว")
// "ส่งแล้ว" ขึ้นเมื่อสัญญาบอกว่าปล่อยแล้วจริงเท่านั้น · ถูกปฏิเสธ = แดง + ลิงก์สัญญา (เดิม: หายจากกล่อง = ส่งแล้ว)
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const get = vi.fn();
const queued = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({ ...(await orig<object>()), listQueued: () => queued() }));

const { ReleaseBanner } = await import('../src/app/(app)/bills/[id]/release-banner');

const rentalId = '55555555-5555-4555-8555-555555555555';
const item = (failed?: { status: number; code: string }) => ({ id: 'q1', path: `/v1/rentals/${rentalId}/release`, body: {}, label: 'ปล่อยรถ', createdAt: 0, attempts: 1, ...(failed ? { failed } : {}) });

beforeEach(() => {
  get.mockReset();
  queued.mockReset();
  queued.mockResolvedValue([]);
});
afterEach(cleanup);

describe('ป้ายปล่อยรถรอส่ง', () => {
  it('ยังรอส่ง → เหลือง "ยังไม่ยืนยันกับระบบ"', async () => {
    queued.mockResolvedValue([item()]);
    render(<ReleaseBanner rentalId={rentalId} />);
    const t = await screen.findByText(/ปล่อยรถรอส่ง · ยังไม่ยืนยันกับระบบ/);
    expect(t.closest('.alert-warn')).toBeTruthy();
  });

  it('ถูกปฏิเสธ → แดง บอกเหตุผล + ลิงก์สัญญา · ไม่ขึ้นว่าส่งแล้ว', async () => {
    queued.mockResolvedValue([item({ status: 409, code: 'asset_unavailable' })]);
    render(<ReleaseBanner rentalId={rentalId} />);
    const t = await screen.findByText('ปล่อยรถไม่สำเร็จ · รถยังไม่ออกในระบบ');
    expect(t.closest('.alert-danger')).toBeTruthy();
    expect(screen.getByText(/ไม่ว่าง/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'เปิดสัญญาเพื่อแก้' }).getAttribute('href')).toBe(`/rentals/${rentalId}`);
    expect(screen.queryByText(/ส่งการปล่อยรถถึงระบบแล้ว|ยืนยันกับระบบ$/)).toBeNull();
  });

  it('หายจากกล่องรอส่ง + สัญญาบอกว่าปล่อยแล้ว → เขียว ยืนยันกับระบบ', async () => {
    get.mockResolvedValueOnce({ data: { id: rentalId, releasedAt: '2026-11-23T07:02:00.000Z' } });
    render(<ReleaseBanner rentalId={rentalId} />);
    const t = await screen.findByText('ปล่อยรถแล้ว · ยืนยันกับระบบ');
    expect(t.closest('.alert-ok')).toBeTruthy();
    expect(get).toHaveBeenCalledWith(`/v1/rentals/${rentalId}`);
  });

  it('หายจากกล่องรอส่ง แต่โหลดสัญญาไม่ได้ → ยังไม่บอกว่าสำเร็จ', async () => {
    get.mockRejectedValueOnce(new ApiError(0, 'network_error'));
    render(<ReleaseBanner rentalId={rentalId} />);
    const t = await screen.findByText(/ยังยืนยันกับสัญญาไม่ได้/);
    expect(t.closest('.alert-warn')).toBeTruthy();
    expect(screen.queryByText('ปล่อยรถแล้ว · ยืนยันกับระบบ')).toBeNull();
  });

  it('หายจากกล่องรอส่ง แต่สัญญายังไม่ปล่อย (เช่น กล่องถูกล้าง) → แดง ยังไม่ได้ปล่อยรถ', async () => {
    get.mockResolvedValueOnce({ data: { id: rentalId, releasedAt: null } });
    render(<ReleaseBanner rentalId={rentalId} />);
    const t = await screen.findByText('ยังไม่ได้ปล่อยรถในระบบ');
    expect(t.closest('.alert-danger')).toBeTruthy();
  });
});
