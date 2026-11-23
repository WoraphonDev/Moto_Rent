// B1 หลัง Codex review ข้อ 1+2 · รับเงินที่ไม่รู้ผล (mock V1B1PayFix ที่ Zo อนุมัติ 2026-11-23)
// - เครื่องจำรายการไว้แม้ออกจากหน้า/รีเฟรช · ฟอร์มปิดจนกว่าระบบยืนยันรหัส หรือปิดรหัส
// - รอส่งถูกปฏิเสธ = แดง ไม่ใช่ "รับเงินแล้ว" · ส่งแล้วแต่โหลดบิลไม่ได้ = รอยืนยัน ฟอร์มยังปิด
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Bill } from '../src/lib/api';
import { OUTBOX_EVENT, UnresolvedStorageError, type Unresolved } from '../src/lib/offline';

const post = vi.fn();
const get = vi.fn();
const queued = vi.fn();
const stored = vi.fn();
const save = vi.fn();
const clear = vi.fn();
const remove = vi.fn();
let ownerNow: { userId: string; orgId: string } | null = { userId: 'A', orgId: 'o1' };
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/offline', async (orig) => ({
  ...(await orig<object>()),
  listQueued: () => queued(),
  listQueuedStrict: () => queued(),
  getUnresolved: (...a: unknown[]) => stored(...a),
  saveUnresolved: (...a: unknown[]) => save(...a),
  clearUnresolved: (...a: unknown[]) => clear(...a),
  removeQueued: (...a: unknown[]) => remove(...a),
  outboxOwner: () => ownerNow,
}));

const { PayCard } = await import('../src/app/(app)/bills/[id]/pay-card');

const bill = { id: '11111111-1111-4111-8111-111111111111', status: 'open', balance: 70_000, payments: [] } as unknown as Bill;
const cid = '33333333-3333-4333-8333-333333333333';
const rec: Unresolved = { kind: 'payment', targetId: bill.id, ids: [cid], payments: [{ method: 'cash', amount: 30_000, clientId: cid }], createdAt: Date.parse('2026-11-23T07:02:00Z'), byName: 'นิด' };
const payPath = `/v1/bills/${bill.id}/payments`;
const payBtn = () => screen.queryByRole('button', { name: /^รับ ฿/ });

// ที่เก็บ "ยังไม่รู้ผล" จำลอง (แบบทันที เหมือนของจริง)
let mem: Unresolved | null = null;
const setStored = (r: Unresolved | null) => {
  mem = r;
};
beforeEach(() => {
  for (const f of [post, get, queued, stored, save, clear, remove]) f.mockReset();
  mem = null;
  ownerNow = { userId: 'A', orgId: 'o1' };
  // ค่าเริ่มต้นเหมือนของจริง: api.get คืน promise เสมอ (บิลเดิม)
  get.mockResolvedValue({ data: bill });
  queued.mockResolvedValue([]);
  stored.mockImplementation(() => mem);
  save.mockImplementation((r: Unresolved) => {
    mem = r;
  });
  // เหมือนของจริง: ระบุรหัสมา = ล้างเฉพาะเมื่อรายการในเครื่องเป็นรายการเดียวกัน
  clear.mockImplementation((_k: string, _t: string, _o: unknown, onlyIds?: string[]) => {
    if (!onlyIds || !mem || (mem.ids.length === onlyIds.length && mem.ids.every((x) => onlyIds.includes(x)))) mem = null;
  });
  remove.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('Codex ข้อ 1 · จำรายการที่ไม่รู้ผลข้ามการออกจากหน้า/รีเฟรช', () => {
  it('เก็บรายการไว้ในเครื่องก่อนส่ง (รหัสเดียวกับที่ส่ง)', async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ data: { ...bill, balance: 0, status: 'paid' } });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(post).toHaveBeenCalled());
    const sent = (post.mock.calls[0]![1] as { payments: Array<{ clientId: string }> }).payments.map((p) => p.clientId);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'payment', targetId: bill.id, ids: sent }), { userId: 'A', orgId: 'o1' });
    expect(save.mock.invocationCallOrder[0]!).toBeLessThan(post.mock.invocationCallOrder[0]!);
    // สำเร็จแน่นอน → ลืมรายการ
    await waitFor(() => expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything()));
  });

  it('เปิดบิลใหม่ที่มีรายการไม่รู้ผล → ซ่อนฟอร์ม · บอกรายการ + ตรวจยอดล่าสุด → ยังไม่มี → ส่งอีกครั้ง/ไม่รับรายการนี้แล้ว', async () => {
    const u = userEvent.setup();
    setStored(rec);
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    expect(await screen.findByText('ยังไม่รู้ผลการรับเงินรายการหนึ่ง')).toBeTruthy();
    expect(screen.getByText(/เงินสด ฿300/)).toBeTruthy();
    expect(screen.getByText(/โดยนิด/)).toBeTruthy();
    expect(payBtn()).toBeNull();
    get.mockResolvedValueOnce({ data: bill });
    await u.click(screen.getByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    expect(await screen.findByText('ระบบยังไม่มีรายการนี้')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ส่งอีกครั้ง (รายการเดิม)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ไม่รับรายการนี้แล้ว' })).toBeTruthy();
    expect(payBtn()).toBeNull();
  });

  it('ไม่รับรายการนี้แล้ว → ยืนยัน → ระบบปิดรหัส → ลืมรายการ · ฟอร์มกลับมา + บอกว่ายอดค้างเท่าเดิม', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    setStored(rec);
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: bill });
    await u.click(await screen.findByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    await u.click(await screen.findByRole('button', { name: 'ไม่รับรายการนี้แล้ว' }));
    expect(screen.getByText(/ยืนยันไม่รับรายการ/)).toBeTruthy();
    post.mockResolvedValueOnce({ data: { status: 'voided', bill } });
    await u.click(screen.getByRole('button', { name: 'ยืนยัน ไม่รับรายการนี้' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/v1/bills/${bill.id}/payments/void`, { clientIds: [cid] }));
    expect(await screen.findByText(/ไม่รับรายการ เงินสด ฿300 แล้ว/)).toBeTruthy();
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
    // Codex รอบ 2 ข้อ 8: หน้าบิลรับยอดล่าสุดจากระบบ
    expect(onDone).toHaveBeenCalledWith(bill, 'refresh');
    expect(payBtn()).toBeTruthy();
    // รับเงินใหม่ได้จริง (รหัสใหม่) หลังปิดรายการเดิม
    post.mockResolvedValueOnce({ data: { ...bill, balance: 0, status: 'paid' } });
    await u.click(payBtn()!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const fresh = (post.mock.calls[1]![1] as { payments: Array<{ clientId: string }> }).payments[0]!.clientId;
    expect(post.mock.calls[1]![0]).toBe(payPath);
    expect(fresh).not.toBe(cid);
  });

  it('ปิดรหัสไม่ทัน (รายการถึงระบบแล้ว) → applied = รับเงินแล้วตั้งแต่ครั้งแรก', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    setStored(rec);
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    get.mockResolvedValueOnce({ data: bill });
    await u.click(await screen.findByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    await u.click(await screen.findByRole('button', { name: 'ไม่รับรายการนี้แล้ว' }));
    const paid = { ...bill, balance: 40_000, payments: [{ id: 'p1', method: 'cash', amount: 30_000, clientId: cid }] };
    post.mockResolvedValueOnce({ data: { status: 'applied', bill: paid } });
    await u.click(screen.getByRole('button', { name: 'ยืนยัน ไม่รับรายการนี้' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(paid, 'already'));
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
  });
});

describe('Codex ข้อ 2 · รอส่งที่ถูกปฏิเสธ / ส่งแล้วแต่ยืนยันไม่ได้', () => {
  it('รอส่งถูกปฏิเสธ → แดง บอกเหตุผล ไม่มีเงินเข้า · ไม่เรียก onDone · แสดงแม้บิลจ่ายครบแล้ว · รับทราบ = เอาออกจากกล่องรอส่ง', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    const failed = { id: 'q1', path: payPath, body: { payments: [{ method: 'cash', amount: 70_000, clientId: cid }] }, label: 'รับเงิน', createdAt: 0, attempts: 1, failed: { status: 400, code: 'overpayment' } };
    queued.mockResolvedValue([failed]);
    setStored({ ...rec, queued: true });
    const paidElsewhere = { ...bill, status: 'paid', balance: 0 } as Bill;
    get.mockResolvedValueOnce({ data: paidElsewhere });
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    const title = await screen.findByText('ระบบไม่รับเงินรายการที่รอส่ง');
    expect(title.closest('.alert-danger')).toBeTruthy();
    expect(screen.getByText(/รับเงินเกินยอดค้าง/)).toBeTruthy();
    expect(screen.getByText(/ไม่มีเงินเข้าบิลจากรายการนี้/)).toBeTruthy();
    // หน้าบิลโหลดยอดจริงใหม่ (อีกเครื่องรับไปแล้ว) โดยไม่บอกว่ารับเงินสำเร็จ
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(paidElsewhere, 'refresh'));
    expect(onDone.mock.calls.some((c) => c[1] === 'synced' || c[1] === 'already' || c[1] === 'paid')).toBe(false);
    get.mockResolvedValueOnce({ data: { ...bill, status: 'paid', balance: 0 } });
    await u.click(screen.getByRole('button', { name: 'รับทราบ · เอารายการนี้ออก' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('q1'));
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
  });

  it('ส่งถึงแล้ว (หายจากกล่องรอส่ง) แต่โหลดบิลไม่ได้ → รอยืนยัน ฟอร์มยังปิด · ตรวจยอดล่าสุดพบรหัส = synced', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    setStored({ ...rec, queued: true });
    get.mockRejectedValueOnce(new ApiError(0, 'network_error'));
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(await screen.findByText('ส่งรายการรอส่งแล้ว · ยังยืนยันกับบิลไม่ได้')).toBeTruthy();
    expect(payBtn()).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    const fresh = { ...bill, balance: 40_000, payments: [{ id: 'p1', method: 'cash', amount: 30_000, clientId: cid }] };
    get.mockResolvedValueOnce({ data: fresh });
    await u.click(screen.getByRole('button', { name: 'ตรวจยอดล่าสุด' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(fresh, 'synced'));
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
  });

  it('หายจากกล่องรอส่งแต่บิลไม่มีรหัสนี้ (เช่น กล่องถูกล้าง) → ไม่บอกว่าสำเร็จ · ให้ส่งอีกครั้ง/ไม่รับ', async () => {
    const onDone = vi.fn();
    setStored({ ...rec, queued: true });
    get.mockResolvedValueOnce({ data: bill });
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(await screen.findByText('ระบบยังไม่มีรายการนี้')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('รอส่งอยู่ → บันทึกว่ารายการนี้อยู่ในกล่องรอส่ง (ส่งถึงแล้วยังต้องให้บิลยืนยัน)', async () => {
    const u = userEvent.setup();
    // เหมือนของจริง: api.post เก็บคำขอเข้ากล่องรอส่งก่อนโยน queued_offline
    post.mockImplementationOnce(async (path: string, body: unknown) => {
      queued.mockResolvedValue([{ id: 'q1', path, body, label: 'รับเงิน', createdAt: 0, attempts: 0 }]);
      throw new ApiError(0, 'queued_offline');
    });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ');
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'payment', targetId: bill.id, queued: true }), { userId: 'A', orgId: 'o1' }, { onlyIfIds: expect.any(Array) });
  });
});

describe('Codex รอบ 2', () => {
  it('ข้อ 1: กดรับเงินสองครั้งเร็ว ๆ → ส่งครั้งเดียว (รหัสเดียว)', async () => {
    const u = userEvent.setup();
    post.mockImplementation(() => new Promise(() => undefined));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    const btn = (await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLButtonElement;
    await u.dblClick(btn);
    await u.click(btn);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('ข้อ 2: เก็บรายการในเครื่องไม่ได้ → ไม่ส่งรับเงิน · บอกเหตุผล', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    save.mockImplementation(() => {
      throw new UnresolvedStorageError('storage');
    });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toMatch(/บันทึกรายการค้างในเครื่องนี้ไม่ได้/);
    expect(post).not.toHaveBeenCalled();
  });

  it('เปิดบิลที่มีรายการค้าง → ไม่เห็นฟอร์มเลยแม้ชั่วขณะ (อ่านจากเครื่องทันที)', () => {
    setStored(rec);
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    expect(screen.getByText('ยังไม่รู้ผลการรับเงินรายการหนึ่ง')).toBeTruthy();
    expect(payBtn()).toBeNull();
  });

  it('ข้อ 6: กล่องรอส่งส่งเสร็จก่อนหน้านี้เข้าสถานะรอส่ง (event หลุด) → ยังตรวจกับบิลเองได้ ไม่ค้าง "รอส่ง"', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    post.mockRejectedValueOnce(new ApiError(0, 'queued_offline'));
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    get.mockImplementation(async () => {
      const ids = mem?.ids ?? [];
      return { data: { ...bill, balance: 40_000, payments: ids.map((clientId, i) => ({ id: `p${i}`, method: 'cash', amount: 70_000, clientId })) } };
    });
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ balance: 40_000 }), 'synced'));
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
  });
});

describe('Codex รอบ 3', () => {
  it('ข้อ 1: รายการรอส่งเก่าที่ไม่มีบันทึกในเครื่อง · กดรับเงินก่อนตรวจกล่องเสร็จ → ไม่ส่ง · แสดงรอส่ง', async () => {
    const u = userEvent.setup();
    let release: (v: unknown) => void = () => undefined;
    queued.mockReturnValue(new Promise((r) => (release = r)));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    release([{ id: 'q0', path: payPath, body: { payments: [{ method: 'cash', amount: 70_000, clientId: cid }] }, label: 'รับเงิน', createdAt: 0, attempts: 0 }]);
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it('ข้อ 2: คำตอบมาช้าหลังเปลี่ยนคนเข้าระบบ → ล้างบันทึกของคนที่กด ไม่ใช่ของคนปัจจุบัน', async () => {
    const u = userEvent.setup();
    let resolve: (v: unknown) => void = () => undefined;
    post.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(post).toHaveBeenCalled());
    ownerNow = { userId: 'B', orgId: 'o1' };
    resolve({ data: { ...bill, balance: 0, status: 'paid' } });
    await waitFor(() => expect(clear).toHaveBeenCalledWith('payment', bill.id, { userId: 'A', orgId: 'o1' }, expect.anything()));
  });

  it('ข้อ 3: อ่านที่เก็บในเครื่องไม่ได้ → ไม่ส่งรับเงิน · บอกเหตุผล', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    stored.mockImplementation(() => {
      throw new UnresolvedStorageError('storage');
    });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toMatch(/บันทึกรายการค้างในเครื่องนี้ไม่ได้/);
    expect(post).not.toHaveBeenCalled();
  });

  it('ข้อ 4: รอส่งถูกปฏิเสธเพราะชุดปน → ไม่บอกว่าไม่มีเงินเข้า · เอาออกจากกล่อง · ให้ปิดรหัส → partial = จบ', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    setStored({ ...rec, queued: true });
    queued.mockResolvedValue([{ id: 'q1', path: payPath, body: { payments: rec.payments }, label: 'รับเงิน', createdAt: 0, attempts: 1, failed: { status: 409, code: 'request_ids_mixed' } }]);
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(await screen.findByText('ระบบยังไม่มีรายการนี้')).toBeTruthy();
    expect(screen.getByText(/บางรายการถึงระบบแล้ว/)).toBeTruthy();
    expect(screen.queryByText(/ไม่มีเงินเข้าบิลจากรายการนี้/)).toBeNull();
    await waitFor(() => expect(remove).toHaveBeenCalledWith('q1'));
    await u.click(screen.getByRole('button', { name: 'ไม่รับรายการนี้แล้ว' }));
    post.mockResolvedValueOnce({ data: { status: 'partial', bill } });
    await u.click(screen.getByRole('button', { name: 'ยืนยัน ไม่รับรายการนี้' }));
    expect(await screen.findByText(/บางรายการถึงระบบแล้ว · ที่เหลือปิดรหัสแล้ว/)).toBeTruthy();
    expect(onDone).toHaveBeenCalledWith(bill, 'refresh');
    expect(clear).toHaveBeenCalledWith('payment', bill.id, expect.anything(), expect.anything());
  });

  it('ข้อ 6: บันทึกว่าอยู่ในกล่องรอส่งไม่สำเร็จ + กล่องส่งเสร็จแล้ว → ยังตรวจกับบิลเอง ไม่ค้าง "รอส่ง"', async () => {
    const u = userEvent.setup();
    const onDone = vi.fn();
    let n = 0;
    save.mockImplementation((r: Unresolved) => {
      n++;
      if (n > 1) throw new UnresolvedStorageError('storage');
      mem = r;
    });
    post.mockRejectedValueOnce(new ApiError(0, 'queued_offline'));
    get.mockImplementation(async () => ({ data: { ...bill, balance: 0, payments: (mem?.ids ?? []).map((clientId) => ({ id: 'p', method: 'cash', amount: 70_000, clientId })) } }));
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ balance: 0 }), 'synced'));
  });
});

describe('Codex รอบ 4', () => {
  it('ข้อ 2: อ่านกล่องรอส่งไม่ได้ → ไม่สร้างรายการใหม่ · บอกเหตุผล', async () => {
    const u = userEvent.setup();
    const onError = vi.fn();
    queued.mockRejectedValue(new Error('idb'));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={onError} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toMatch(/บันทึกรายการค้างในเครื่องนี้ไม่ได้|อ่านกล่องรอส่ง/);
    expect(post).not.toHaveBeenCalled();
  });

  it('ข้อ 3: รอส่งรุ่นเก่า (ไม่มีบันทึก) + บันทึกไม่ได้ + กล่องส่งเสร็จ → ตรวจกับบิลด้วยรายการในหน้า ไม่ค้าง', async () => {
    const onDone = vi.fn();
    save.mockImplementation(() => {
      throw new UnresolvedStorageError('storage');
    });
    const item = { id: 'q0', path: payPath, body: { payments: [{ method: 'cash', amount: 70_000, clientId: cid }] }, label: 'รับเงิน', createdAt: 0, attempts: 0 };
    queued.mockResolvedValue([item]);
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    queued.mockResolvedValue([]);
    const fresh = { ...bill, balance: 0, payments: [{ id: 'p', method: 'cash', amount: 70_000, clientId: cid }] };
    get.mockResolvedValue({ data: fresh });
    await act(async () => {
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(fresh, 'synced'));
  });

  it('ข้อ 1: ล้างบันทึกพร้อมรหัสของรายการที่จบ (ล้างแบบเทียบรหัส)', async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ data: { ...bill, balance: 0, status: 'paid' } });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click((await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement);
    await waitFor(() => expect(clear).toHaveBeenCalled());
    const sent = (post.mock.calls[0]![1] as { payments: Array<{ clientId: string }> }).payments.map((p) => p.clientId);
    expect(clear.mock.calls.at(-1)![3]).toEqual(sent);
  });
});

describe('Codex รอบ 5 (P1)', () => {
  it('รอส่ง X ถูกปฏิเสธ แต่ในเครื่องมีรายการ Y (รหัสต่างกัน) → แสดง X · รับทราบแล้วไม่ลบ Y · กลับไปแสดง Y ที่ยังไม่รู้ผล', async () => {
    const u = userEvent.setup();
    const xid = '55555555-5555-4555-8555-555555555555';
    setStored(rec); // Y = cid (เงินสด ฿300)
    const failedX = { id: 'qx', path: payPath, body: { payments: [{ method: 'cash', amount: 50_000, clientId: xid }] }, label: 'รับเงิน', createdAt: 0, attempts: 1, failed: { status: 409, code: 'request_voided' } };
    queued.mockResolvedValue([failedX]);
    get.mockResolvedValue({ data: bill });
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    expect(await screen.findByText('ระบบไม่รับเงินรายการที่รอส่ง')).toBeTruthy();
    expect(screen.getByText(/เงินสด ฿500/)).toBeTruthy();
    queued.mockResolvedValue([]);
    await u.click(screen.getByRole('button', { name: 'รับทราบ · เอารายการนี้ออก' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('qx'));
    expect(mem?.ids).toEqual([cid]);
    expect(await screen.findByText('ยังไม่รู้ผลการรับเงินรายการหนึ่ง')).toBeTruthy();
    expect(screen.getByText(/เงินสด ฿300/)).toBeTruthy();
    expect(payBtn()).toBeNull();
  });
});

describe('Codex รอบ 5 (P1) · รอส่ง', () => {
  it('รอส่ง X (รหัสไม่ตรงกับ Y ในเครื่อง) ส่งถึงแล้ว → ยืนยัน X แล้วกลับไปแสดง Y ที่ยังไม่รู้ผล · Y ยังอยู่', async () => {
    const xid = '66666666-6666-4666-8666-666666666666';
    setStored(rec); // Y
    queued.mockResolvedValue([{ id: 'qx', path: payPath, body: { payments: [{ method: 'cash', amount: 50_000, clientId: xid }] }, label: 'รับเงิน', createdAt: 0, attempts: 0 }]);
    const onDone = vi.fn();
    render(<PayCard bill={bill} onDone={onDone} onError={vi.fn()} />);
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    expect(mem?.ids).toEqual([cid]);
    queued.mockResolvedValue([]);
    const fresh = { ...bill, balance: 20_000, payments: [{ id: 'p', method: 'cash', amount: 50_000, clientId: xid }] };
    get.mockResolvedValue({ data: fresh });
    await act(async () => {
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(fresh, 'synced'));
    expect(await screen.findByText('ยังไม่รู้ผลการรับเงินรายการหนึ่ง')).toBeTruthy();
    expect(mem?.ids).toEqual([cid]);
    expect(payBtn()).toBeNull();
  });
});

describe('Codex รอบ 6 (P1)', () => {
  it('ผลตรวจเบื้องหลังของ Y ที่มาช้า (หลังผู้ใช้ตรวจ Y เองแล้วรับเงิน Z) → ไม่ลบบันทึกของ Z · ไม่ดึงหน้ากลับ', async () => {
    const u = userEvent.setup();
    setStored({ ...rec, queued: true }); // Y อยู่ในกล่องแล้วส่งถึง (กล่องว่าง)
    const paidY = { ...bill, balance: 40_000, payments: [{ id: 'py', method: 'cash', amount: 30_000, clientId: cid }] };
    let late: (v: unknown) => void = () => undefined;
    get.mockReturnValueOnce(new Promise((r) => (late = r))); // ตรวจเบื้องหลังตอนเปิดหน้า · ค้าง
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    // ระหว่างนั้นผู้ใช้ตรวจเอง (ปุ่มเดียวกับ "ส่งแล้ว/รอยืนยัน" หรือ "ยังไม่รู้ผล")
    get.mockResolvedValueOnce({ data: paidY });
    const check = await screen.findByRole('button', { name: 'ตรวจยอดล่าสุด' });
    await u.click(check);
    const pay = (await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLButtonElement;
    post.mockReturnValueOnce(new Promise(() => undefined)); // Z ค้างกลางทาง
    await u.click(pay);
    await waitFor(() => expect(post).toHaveBeenCalled());
    const z = (post.mock.calls[0]![1] as { payments: Array<{ clientId: string }> }).payments.map((p) => p.clientId);
    expect(mem?.ids).toEqual(z);
    await act(async () => {
      late({ data: paidY });
    });
    expect(mem?.ids).toEqual(z);
  });
});

describe('Codex รอบ 7 (P1)', () => {
  it('กดรับทราบ X ขณะกล่องรอส่งเปลี่ยนเป็นรายการ Y → ล้างด้วยรหัสของ X เท่านั้น · บันทึก Y อยู่ครบ', async () => {
    const u = userEvent.setup();
    const xid = '77777777-7777-4777-8777-777777777777';
    setStored(rec); // Y = cid
    const failedX = { id: 'qx', path: payPath, body: { payments: [{ method: 'cash', amount: 50_000, clientId: xid }] }, label: 'รับเงิน', createdAt: 0, attempts: 1, failed: { status: 409, code: 'request_voided' } };
    queued.mockResolvedValue([failedX]);
    get.mockResolvedValue({ data: bill });
    let removed: (v: unknown) => void = () => undefined;
    remove.mockReturnValueOnce(new Promise((r) => (removed = r)));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: 'รับทราบ · เอารายการนี้ออก' }));
    // ระหว่างลบ X: Y เน็ตหลุดเข้ากล่อง · event ทำให้หน้าเปลี่ยนไปถือ Y
    queued.mockResolvedValue([failedX, { id: 'qy', path: payPath, body: { payments: rec.payments }, label: 'รับเงิน', createdAt: 1, attempts: 0 }]);
    await act(async () => {
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    });
    await act(async () => {
      removed(undefined);
    });
    await waitFor(() => expect(remove).toHaveBeenCalledWith('qx'));
    expect(mem?.ids).toEqual([cid]);
    // หน้ายังแสดง Y ที่รอส่ง ไม่เปิดฟอร์ม
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    expect(payBtn()).toBeNull();
  });

  it('ก่อนส่งรับเงินใหม่ อ่านกล่องรอส่งอีกครั้ง · มีรายการของบิลนี้ (ไม่มี event) → ไม่ส่ง แสดงรอส่ง', async () => {
    const u = userEvent.setup();
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    const btn = (await screen.findByRole('button', { name: /^รับ ฿/ })) as HTMLElement;
    await new Promise((r) => setTimeout(r, 20)); // ตรวจกล่องครั้งแรกจบแล้ว (ว่าง)
    queued.mockResolvedValue([{ id: 'qy', path: payPath, body: { payments: rec.payments }, label: 'รับเงิน', createdAt: 1, attempts: 0 }]);
    await u.click(btn);
    expect(await screen.findByText('รอส่ง · ยังไม่ยืนยันกับระบบ')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Codex รอบ 8 (P2)', () => {
  it('กดรับทราบ X ขณะอ่านกล่องได้ X ตัวเดิมกลับมา (คนละ object รหัสเดียวกัน) → ไม่ค้างการ์ดแดง', async () => {
    const u = userEvent.setup();
    const failedX = { id: 'qx', path: payPath, body: { payments: rec.payments }, label: 'รับเงิน', createdAt: 0, attempts: 1, failed: { status: 409, code: 'request_voided' } };
    queued.mockResolvedValue([failedX]);
    let removed: (v: unknown) => void = () => undefined;
    remove.mockReturnValueOnce(new Promise((r) => (removed = r)));
    render(<PayCard bill={bill} onDone={vi.fn()} onError={vi.fn()} />);
    await u.click(await screen.findByRole('button', { name: 'รับทราบ · เอารายการนี้ออก' }));
    // อ่านกล่องซ้ำระหว่างลบ → ได้ X ตัวเดิม (สร้าง object ใหม่)
    await act(async () => {
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    });
    queued.mockResolvedValue([]);
    await act(async () => {
      removed(undefined);
    });
    await waitFor(() => expect(screen.queryByText('ระบบไม่รับเงินรายการที่รอส่ง')).toBeNull());
    expect(await screen.findByRole('button', { name: /^รับ ฿/ })).toBeTruthy();
  });
});
