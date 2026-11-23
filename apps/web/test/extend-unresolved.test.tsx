// B1 หลัง Codex review ข้อ 1+3 · ต่อเวลาที่ไม่รู้ผล (mock V1B1ExtendFix ที่ Zo อนุมัติ 2026-11-23)
// - จำคำขอไว้แม้ออกจากหน้า/รีเฟรช · ตรวจผลด้วยรหัสคำขอ ไม่ใช่ดูว่าวันคืนเปลี่ยน
// - อีกเครื่องต่อไปแล้ว → บอกตรง ๆ ให้เลือก "ไม่ต่อเพิ่ม" (ปิดรหัส) หรือส่งคำขอนี้
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rental } from '../src/lib/api';
import { UnresolvedStorageError, type Unresolved } from '../src/lib/offline';

const post = vi.fn();
const get = vi.fn();
const stored = vi.fn();
const save = vi.fn();
const clear = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({
  ...(await orig<object>()),
  getUnresolved: (...a: unknown[]) => stored(...a),
  saveUnresolved: (...a: unknown[]) => save(...a),
  clearUnresolved: (...a: unknown[]) => clear(...a),
}));

const { ExtendCard } = await import('../src/app/(app)/rentals/[id]/extend-card');

const rental = {
  id: '22222222-2222-4222-8222-222222222222',
  startAt: '2026-11-22T02:15:00.000Z',
  dueAt: '2026-11-25T02:15:00.000Z',
  items: [{ pricePerDay: 25_000, quantity: 1 }],
} as unknown as Rental;
const rid = '44444444-4444-4444-8444-444444444444';
const rec: Unresolved = { kind: 'extension', targetId: rental.id, ids: [rid], days: 1, dueBefore: rental.dueAt, createdAt: Date.parse('2026-11-23T07:05:00Z'), byName: 'นิด' };
const statusPath = `/v1/rentals/${rental.id}/extensions/${rid}`;
const extended = { ...rental, dueAt: '2026-11-26T02:15:00.000Z' } as Rental;
const byOther = { days: 1, dueBefore: rental.dueAt, dueAfter: extended.dueAt, by: 'แอม', createdAt: '2026-11-23T07:06:00.000Z' };

let mem: Unresolved | null = null;
beforeEach(() => {
  for (const f of [post, get, stored, save, clear]) f.mockReset();
  mem = null;
  stored.mockImplementation(() => mem);
  save.mockImplementation((r: Unresolved) => {
    mem = r;
  });
  clear.mockImplementation(() => {
    mem = null;
  });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Codex ข้อ 1 · จำคำขอข้ามการออกจากหน้า', () => {
  it('เก็บคำขอไว้ในเครื่องก่อนส่ง (รหัสเดียวกับที่ส่ง) · สำเร็จแล้วลืม', async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ data: extended });
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const sent = (post.mock.calls[0]![1] as { requestId: string }).requestId;
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'extension', targetId: rental.id, ids: [sent], days: 1, dueBefore: rental.dueAt }));
    expect(save.mock.invocationCallOrder[0]!).toBeLessThan(post.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(clear).toHaveBeenCalledWith('extension', rental.id, undefined, expect.anything()));
  });

  it('เปิดสัญญาใหม่ที่มีคำขอไม่รู้ผล → ซ่อนปุ่มต่อเวลา · บอกคำขอ + ตรวจผล', async () => {
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={vi.fn()} />);
    expect(await screen.findByText('ยังไม่รู้ผลการต่อเวลา')).toBeTruthy();
    expect(screen.getByText(/\+1 วัน/)).toBeTruthy();
    expect(screen.getByText(/โดยนิด/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /ยืนยันต่อ/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'ตรวจผล' })).toBeTruthy();
  });
});

describe('Codex ข้อ 3 · ตรวจผลด้วยรหัสคำขอ', () => {
  it('ระบบยืนยันรหัสนี้ (applied) → ต่อแล้ว · ลืมคำขอ · ไม่ส่งซ้ำ', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: { status: 'applied', extension: { ...byOther, by: 'นิด' }, recent: [], rental: extended } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(extended, 1));
    expect(get).toHaveBeenCalledWith(statusPath);
    expect(post).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledWith('extension', rental.id, undefined, expect.anything());
  });

  it('อีกเครื่องต่อไปแล้ว (วันคืนเปลี่ยน แต่ไม่ใช่รหัสนี้) → ไม่นับว่าสำเร็จ · บอกใคร/กี่วัน · ไม่ต่อเพิ่ม = ปิดรหัส', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    const onRental = vi.fn();
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onRental={onRental} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [byOther], rental: extended } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText('มีการต่อเวลาจากเครื่องอื่นแล้ว')).toBeTruthy();
    expect(screen.getByText(/โดยแอม/)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(onRental).toHaveBeenCalledWith(extended);
    expect(clear).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /ส่งคำขอนี้ · ต่ออีก 1 วัน/ })).toBeTruthy();
    post.mockResolvedValueOnce({ data: { status: 'voided', rental: extended } });
    await u.click(screen.getByRole('button', { name: 'ไม่ต่อเพิ่ม (ยกเลิกคำขอนี้)' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/v1/rentals/${rental.id}/extend/void`, { requestId: rid }));
    expect(await screen.findByText('ยกเลิกคำขอต่อเวลาแล้ว')).toBeTruthy();
    expect(clear).toHaveBeenCalledWith('extension', rental.id, undefined, expect.anything());
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /ยืนยันต่อ/ })).toBeTruthy();
  });

  it('อีกเครื่องต่อแล้ว → ส่งคำขอนี้ = ส่งรหัสเดิม', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onRental={vi.fn()} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [byOther], rental: extended } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    const twice = { ...rental, dueAt: '2026-11-27T02:15:00.000Z' } as Rental;
    post.mockResolvedValueOnce({ data: twice });
    await u.click(await screen.findByRole('button', { name: /ส่งคำขอนี้ · ต่ออีก 1 วัน/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(twice, 1));
    expect(post).toHaveBeenCalledWith(`/v1/rentals/${rental.id}/extend`, { days: 1, requestId: rid });
  });

  it('ยังไม่มีรหัสนี้ วันคืนไม่เปลี่ยน → ส่งอีกครั้ง (รหัสเดิม) / ไม่ต่อแล้ว · ปิดรหัสไม่ทัน (applied) = ต่อแล้ว', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={onDone} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [], rental } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText(/ระบบยังไม่มีคำขอนี้/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /ส่งอีกครั้ง \(คำขอเดิม/ })).toBeTruthy();
    post.mockResolvedValueOnce({ data: { status: 'applied', rental: extended } });
    await u.click(screen.getByRole('button', { name: 'ไม่ต่อแล้ว (ยกเลิกคำขอนี้)' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(extended, 1));
    expect(clear).toHaveBeenCalledWith('extension', rental.id, undefined, expect.anything());
  });

  it('ระบบบอกว่ารหัสนี้ถูกปิดแล้ว (voided) → ลืมคำขอ · ปุ่มต่อเวลากลับมา', async () => {
    const u = userEvent.setup();
    mem = rec;
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: { status: 'voided', extension: null, recent: [], rental } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText('ยกเลิกคำขอต่อเวลาแล้ว')).toBeTruthy();
    expect(clear).toHaveBeenCalledWith('extension', rental.id, undefined, expect.anything());
    // ต่อเวลาใหม่ได้จริง (รหัสใหม่) หลังปิดคำขอเดิม
    post.mockResolvedValueOnce({ data: extended });
    await u.click(screen.getByRole('button', { name: /ยืนยันต่อ/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect((post.mock.calls[0]![1] as { requestId: string }).requestId).not.toBe(rid);
  });
});

describe('Codex รอบ 2', () => {
  it('ข้อ 5: หน้าสัญญาอัปเดตวันคืนจากผลตรวจ (เครื่องอื่นต่อแล้ว) → ยังอยู่ที่ "อีกเครื่องต่อแล้ว" + ปุ่มไม่ต่อเพิ่ม', async () => {
    const u = userEvent.setup();
    mem = rec;
    function Page() {
      const [r, setR] = useState<Rental>(rental);
      return <ExtendCard rental={r} maxDays={null} onDone={vi.fn()} onRental={setR} onError={vi.fn()} />;
    }
    render(<Page />);
    get.mockResolvedValueOnce({ data: { status: 'unknown', extension: null, recent: [byOther], rental: extended } });
    await u.click(await screen.findByRole('button', { name: 'ตรวจผล' }));
    expect(await screen.findByText('มีการต่อเวลาจากเครื่องอื่นแล้ว')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('มีการต่อเวลาจากเครื่องอื่นแล้ว')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ไม่ต่อเพิ่ม (ยกเลิกคำขอนี้)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /ส่งคำขอนี้ · ต่ออีก 1 วัน → คืน .*27 พ\.ย\./ })).toBeTruthy();
  });

  it('ข้อ 1: กดต่อเวลาสองครั้งเร็ว ๆ → ส่งครั้งเดียว', async () => {
    const u = userEvent.setup();
    post.mockImplementation(() => new Promise(() => undefined));
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={vi.fn()} />);
    const btn = await screen.findByRole('button', { name: /ยืนยันต่อ/ });
    await u.dblClick(btn);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('ข้อ 2: เก็บคำขอในเครื่องไม่ได้ → ไม่ส่งต่อเวลา · บอกเหตุผล', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    save.mockImplementation(() => {
      throw new UnresolvedStorageError('storage');
    });
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toMatch(/บันทึกรายการค้างในเครื่องนี้ไม่ได้/);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Codex รอบ 3', () => {
  it('ข้อ 3: อ่านที่เก็บในเครื่องไม่ได้ → ไม่ส่งต่อเวลา · บอกเหตุผล', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    stored.mockImplementation(() => {
      throw new UnresolvedStorageError('storage');
    });
    render(<ExtendCard rental={rental} maxDays={null} onDone={vi.fn()} onError={onError} />);
    await u.click(await screen.findByRole('button', { name: /ยืนยันต่อ/ }));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toMatch(/บันทึกรายการค้างในเครื่องนี้ไม่ได้/);
    expect(post).not.toHaveBeenCalled();
  });
});
