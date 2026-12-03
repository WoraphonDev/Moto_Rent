// ร้านเปิดใช้เอง ส่วนที่ 2 (mock อนุมัติ 2026-12-03): เพิ่มรถหลายคัน · ตรวจก่อนเพิ่ม · ส่งเฉพาะคันที่ถูกต้อง
// + หน้าสติกเกอร์จดว่าสั่งพิมพ์แล้ว และเลือกคันที่ยังไม่พิมพ์ให้ก่อน
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const push = vi.fn();
const replace = vi.fn();
let params = new URLSearchParams('');
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace }), useSearchParams: () => params, usePathname: () => '/fleet' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', org: { name: 'Sairee Bikes' } }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { BulkAdd } = await import('../src/app/(app)/fleet/bulk-add');
const { default: FleetPage } = await import('../src/app/(app)/fleet/page');
const { default: StickersPage } = await import('../src/app/(app)/fleet/stickers/page');

const type = { id: 't1', name: 'Click', tracking: 'unit', codePrefix: 'C-', pricePerDay: 25_000, variants: [], unitCount: 1 };
const base = { model: 'Click 125', color: null, odometer: null, status: 'available', pricePerDay: 25_000, assetTypeId: 't1', typeName: 'Click', rentalId: null, dueAt: null, customerName: null, hotelRoom: null, state: 'available', notes: null };
const a1 = { ...base, id: 'a1', code: 'C-01', plate: '1กข 1234', qrToken: 'q1', qrPrintedAt: '2026-12-01T10:00:00Z' };
const a2 = { ...base, id: 'a2', code: 'C-02', plate: null, qrToken: 'q2', qrPrintedAt: null };
const catalog = { brands: [], models: [], pendingRequests: [] };

function serve(assets: Array<Record<string, unknown>> = [a1]) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/vehicle-catalog') return { data: catalog };
    if (url === '/v1/assets') return { data: assets };
    if (url === '/v1/asset-types') return { data: [type] };
    // รหัสทั้งร้านรวมรถที่ปลดระวาง (C-09 ปลดระวางแล้ว ไม่อยู่ในรายการรถ)
    if (url === '/v1/asset-types/t1/codes') return { data: { prefix: 'C-', codes: ['C-01', 'C-09'] } };
    throw new Error('unexpected ' + url);
  });
}

beforeEach(() => {
  params = new URLSearchParams('');
  get.mockReset();
  post.mockReset();
  push.mockReset();
  replace.mockReset();
});
afterEach(cleanup);

describe('เพิ่มรถหลายคัน', () => {
  const marks = () =>
    Array.from(document.querySelectorAll('[aria-hidden="true"] > span[data-kind]'))
      .map((el) => el.textContent)
      .filter(Boolean);

  it('วางทะเบียน → ทุกบรรทัดบอกผล (รหัสต่อจากรหัสสูงสุดทั้งร้าน รวมปลดระวาง · ซ้ำบรรทัด · มีในร้านแล้ว) · ส่งเฉพาะคันที่ถูกต้อง', async () => {
    serve();
    post.mockResolvedValue({ data: { created: [{ id: 'n1', code: 'C-10', plate: '1กข 1235' }, { id: 'n2', code: 'C-11', plate: '1กข 1236' }], skipped: [] } });
    const onDone = vi.fn(async () => {});
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={onDone} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1. 1กข 1235\n1กข-1234\n\n1กข 1236\n1กข 1235' } });

    expect(screen.getByText('พร้อมเพิ่ม 2 คัน · มีปัญหา 2 บรรทัด')).toBeTruthy();
    await screen.findByText('C-10');
    // ผลข้างบรรทัด (เลขบรรทัด + ผล): นับตามบรรทัดที่เห็น · บรรทัด 3 ว่างไม่มีผล
    expect(marks()).toEqual(['1✓ C-10', '2⚠ มีในร้านแล้ว', '4✓ C-11', '5⚠ ซ้ำบรรทัด 1']);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1]!.textContent)).toEqual(['C-10', '–', 'C-11', '–']);
    expect(screen.getByText('มีรถทะเบียนนี้ในร้านแล้ว · ข้าม')).toBeTruthy();
    expect(screen.getByText('ซ้ำบรรทัด 1 · ข้าม')).toBeTruthy();
    // โปรแกรมอ่านจอรู้ว่าบรรทัดไหนมีปัญหา (ผลข้างกล่องซ่อนจากโปรแกรมอ่านจอ)
    expect(screen.getByText('บรรทัด 5 1กข 1235: ซ้ำบรรทัด 1 · ข้าม')).toBeTruthy();
    expect(screen.getByText('2 คันพร้อม')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม 2 คัน' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/v1/assets/bulk', { assetTypeId: 't1', plates: ['1กข 1235', '1กข 1236'] });
    // หน้าสำเร็จ
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'เพิ่มแล้ว 2 คัน' }));
    expect(screen.getByText(/Click · C-10 ถึง C-11/)).toBeTruthy();
  });

  it('ลบบรรทัดที่ซ้ำทีเดียว · เกิน 100 บรรทัดแต่คันที่เพิ่มได้ไม่เกิน 100 ยังกดได้ · ยกเลิกปิดหน้าต่าง', async () => {
    serve();
    const onCancel = vi.fn();
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={vi.fn(async () => {})} onCancel={onCancel} />);
    const box = screen.getByLabelText(/ทะเบียน ทีละบรรทัด/) as HTMLTextAreaElement;
    const lines = [...Array.from({ length: 95 }, (_, i) => `1กข ${2000 + i}`), ...Array.from({ length: 10 }, () => '1กข 1234')].join('\n');
    fireEvent.change(box, { target: { value: lines } });
    expect(screen.getByText('พร้อมเพิ่ม 95 คัน · มีปัญหา 10 บรรทัด')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'เพิ่ม 95 คัน' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'ลบบรรทัดที่ซ้ำ' }));
    expect(box.value.split('\n')).toHaveLength(95);
    expect(screen.getByText('พร้อมเพิ่ม 95 คัน')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ลบบรรทัดที่ซ้ำ' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(onCancel).toHaveBeenCalledWith(0);
  });

  it('ยังไม่มีทะเบียน → − / + / ปุ่มลัด · เห็นรหัสที่จะได้ · เกิน 100 คันกดไม่ได้', async () => {
    serve();
    post.mockResolvedValue({ data: { created: [], skipped: [] } });
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={vi.fn(async () => {})} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ยังไม่มีทะเบียน' }));
    const count = screen.getByLabelText('จำนวนคัน') as HTMLInputElement;
    fireEvent.change(count, { target: { value: '101' } });
    expect(screen.getAllByText('เพิ่มได้ครั้งละไม่เกิน 100 คัน').length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: /เพิ่ม 101 คัน/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(count.value).toBe('5');
    fireEvent.click(screen.getByRole('button', { name: 'ลดจำนวนคัน' }));
    fireEvent.click(screen.getByRole('button', { name: 'ลดจำนวนคัน' }));
    expect(count.value).toBe('3');
    expect(await screen.findAllByText('เติมภายหลัง')).toHaveLength(3);
    expect(screen.getAllByText('C-12').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม 3 คัน' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/assets/bulk', { assetTypeId: 't1', count: 3 }));
  });

  it('หน้าสำเร็จ: เพิ่มประเภทที่ยังไม่มีรถต่อ → พิมพ์สติกเกอร์ทีเดียวทุกคันที่เพิ่มรอบนี้', async () => {
    serve();
    const atv = { ...type, id: 't2', name: 'ATV 300', codePrefix: 'A-', unitCount: 0, pricePerDay: 120_000 };
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/vehicle-catalog') return { data: catalog };
      if (url === '/v1/asset-types/t1/codes') return { data: { prefix: 'C-', codes: ['C-01'] } };
      if (url === '/v1/asset-types/t2/codes') return { data: { prefix: 'A-', codes: [] } };
      throw new Error('unexpected ' + url);
    });
    post
      .mockResolvedValueOnce({ data: { created: [{ id: 'n1', code: 'C-02', plate: '1กข 1235' }], skipped: [{ plate: 'x', issue: 'dup_existing' }] } })
      .mockResolvedValueOnce({ data: { created: [{ id: 'n2', code: 'A-01', plate: null }, { id: 'n3', code: 'A-02', plate: null }], skipped: [] } });
    const onStickers = vi.fn();
    render(<BulkAdd types={[type, atv] as never} assets={[a1] as never} onDone={vi.fn(async () => {})} onCancel={vi.fn()} onStickers={onStickers} />);
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1กข 1235' } });
    fireEvent.click(await screen.findByRole('button', { name: 'เพิ่ม 1 คัน' }));
    expect(await screen.findByText('เพิ่มแล้ว 1 คัน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่มรถ ATV 300 ต่อ' }));
    // กลับมาที่ฟอร์ม ประเภท ATV เลือกไว้แล้ว
    expect(screen.getByRole('combobox', { name: /ประเภท/ }).getAttribute('data-value')).toBe('t2');
    fireEvent.click(screen.getByRole('button', { name: 'ยังไม่มีทะเบียน' }));
    fireEvent.change(screen.getByLabelText('จำนวนคัน'), { target: { value: '2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'เพิ่ม 2 คัน' }));
    expect(await screen.findByText('เพิ่มแล้ว 2 คัน')).toBeTruthy();
    expect(screen.getByText('รอบนี้เพิ่มแล้วทั้งหมด 3 คัน')).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith('/v1/assets/bulk', { assetTypeId: 't2', count: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'พิมพ์สติกเกอร์ QR 3 ใบ' }));
    expect(onStickers).toHaveBeenCalledWith(['n1', 'n2', 'n3'], 3, 1);
  });

  it('หน้ารถ ?add=bulk → เปิดหน้าต่างเพิ่มหลายคันเอง · เพิ่มแล้วพิมพ์สติกเกอร์ของคันใหม่', async () => {
    serve();
    params = new URLSearchParams('add=bulk');
    post.mockResolvedValue({ data: { created: [{ id: 'n1', code: 'C-02', plate: '1กข 1235' }], skipped: [{ plate: 'x', issue: 'dup_existing' }] } });
    render(<FleetPage />);
    expect(await screen.findByRole('dialog', { name: 'เพิ่มรถหลายคัน' })).toBeTruthy();
    expect(replace).toHaveBeenCalledWith('/fleet', { scroll: false });
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1กข 1235' } });
    fireEvent.click(await screen.findByRole('button', { name: 'เพิ่ม 1 คัน' }));
    fireEvent.click(await screen.findByRole('button', { name: 'พิมพ์สติกเกอร์ QR 1 ใบ' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/fleet/stickers?ids=n1&added=1&skipped=1'));
  });

  it('เพิ่มแล้วปิดด้วย × = หน้ารถบอกว่าเพิ่มกี่คัน', async () => {
    serve();
    params = new URLSearchParams('add=bulk');
    post.mockResolvedValue({ data: { created: [{ id: 'n1', code: 'C-02', plate: '1กข 1235' }], skipped: [] } });
    render(<FleetPage />);
    const dlg = await screen.findByRole('dialog', { name: 'เพิ่มรถหลายคัน' });
    fireEvent.change(within(dlg).getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1กข 1235' } });
    fireEvent.click(await within(dlg).findByRole('button', { name: 'เพิ่ม 1 คัน' }));
    await within(dlg).findByRole('heading', { name: 'เพิ่มแล้ว 1 คัน' });
    fireEvent.click(within(dlg).getAllByRole('button', { name: 'ปิด' })[0]!);
    expect(await screen.findByText('เพิ่มรถแล้ว 1 คัน')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('หน้าสติกเกอร์', () => {
  it('เลือกคันที่ยังไม่พิมพ์ให้ก่อน · กดพิมพ์ → จดว่าพิมพ์แล้วก่อนเปิดหน้าพิมพ์', async () => {
    serve([a1, a2]);
    post.mockResolvedValue({ data: { marked: 1 } });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<StickersPage />);
    // เปิดมาที่แท็บ "ยังไม่พิมพ์" (1 คัน) และเลือกไว้ให้
    expect((await screen.findByRole('button', { name: /^ยังไม่พิมพ์/ })).getAttribute('aria-pressed')).toBe('true');
    const btn = (await screen.findAllByRole('button', { name: 'พิมพ์ 1 ดวง · 1 แผ่น A4' }))[0]!;
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/v1/assets/qr-printed', { items: [{ id: 'a2', qrToken: 'q2' }] });
    print.mockRestore();
  });

  it('มาจากเพิ่มหลายคัน → บอกจำนวนที่เพิ่ม/ข้าม · จดไม่สำเร็จยังพิมพ์ได้', async () => {
    serve([a1, a2]);
    params = new URLSearchParams('ids=a2&added=1&skipped=2');
    post.mockRejectedValue(new Error('network'));
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<StickersPage />);
    expect(await screen.findByText(/เพิ่มรถแล้ว 1 คัน · ข้าม 2 คัน \(ทะเบียนซ้ำหรือยาวเกิน\)/)).toBeTruthy();
    const btn = (await screen.findAllByRole('button', { name: 'พิมพ์ 1 ดวง · 1 แผ่น A4' }))[0]!;
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(print).toHaveBeenCalled());
    // บอกทั้งในหน้า และในหน้าหลังพิมพ์ (ไม่บอกว่า "จดแล้ว")
    expect(await screen.findAllByText(/ระบบยังไม่ได้จดว่าพิมพ์แล้ว/)).toHaveLength(2);
    expect(screen.queryByText(/ระบบจดแล้วว่าพิมพ์/)).toBeNull();
    print.mockRestore();
  });
  it('ปุ่มรหัสแยกตามประเภท · เลือก/ยกเลิกทั้งประเภท · สลับยังไม่พิมพ์/ทั้งหมด · บอกจำนวนแผ่น', async () => {
    const a3 = { ...a2, id: 'a3', code: 'C-03', qrToken: 'q3', qrPrintedAt: null };
    serve([a1, a2, a3]);
    render(<StickersPage />);
    const g = await screen.findByRole('group', { name: 'Click' });
    // เปิดมา: แสดงเฉพาะที่ยังไม่พิมพ์ และเลือกไว้ให้
    expect(within(g).getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual(['✓ C-02', '✓ C-03']);
    expect(screen.getAllByRole('button', { name: 'พิมพ์ 2 ดวง · 1 แผ่น A4' }).length).toBeGreaterThan(0);
    fireEvent.click(within(g).getByRole('button', { name: 'ยกเลิกทั้งหมด' }));
    expect(screen.getAllByRole('button', { name: 'เลือกคันก่อนพิมพ์' })[0]!.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^ทั้งหมด/ }));
    const all = screen.getByRole('group', { name: 'Click' });
    fireEvent.click(within(all).getByRole('button', { name: 'C-01' }));
    expect(screen.getAllByRole('button', { name: 'พิมพ์ 1 ดวง · 1 แผ่น A4' }).length).toBeGreaterThan(0);
    fireEvent.click(within(all).getByRole('button', { name: 'เลือกทั้งหมด' }));
    expect(screen.getAllByRole('button', { name: 'พิมพ์ 3 ดวง · 1 แผ่น A4' }).length).toBeGreaterThan(0);
  });

  it('พิมพ์แล้ว → จุดติด + สแกนทดสอบ (รหัสตรง / ไม่ใช่รถในร้าน)', async () => {
    serve([a1, a2]);
    post.mockResolvedValue({ data: { marked: 1 } });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<StickersPage />);
    const btn = (await screen.findAllByRole('button', { name: 'พิมพ์ 1 ดวง · 1 แผ่น A4' }))[0]!;
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    const dlg = await screen.findByRole('dialog', { name: 'พิมพ์แล้ว 1 ดวง · ติดรถได้เลย' });
    expect(within(dlg).getByText('ใต้เบาะ')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: /สแกนทดสอบ/ }));
    const scanner = await screen.findByRole('dialog', { name: 'สแกน QR ที่รถ' });
    fireEvent.change(within(scanner).getByLabelText('พิมพ์รหัสรถ'), { target: { value: 'c-02' } });
    fireEvent.submit(within(scanner).getByLabelText('พิมพ์รหัสรถ').closest('form')!);
    expect(await screen.findByText('C-02 ตรงกับรถ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /สแกนอีกดวง/ }));
    const again = await screen.findByRole('dialog', { name: 'สแกน QR ที่รถ' });
    fireEvent.change(within(again).getByLabelText('พิมพ์รหัสรถ'), { target: { value: 'X-99' } });
    fireEvent.submit(within(again).getByLabelText('พิมพ์รหัสรถ').closest('form')!);
    expect(await screen.findByText('สแกนไม่ผ่าน')).toBeTruthy();
    expect(screen.getByText('ไม่พบรหัส X-99')).toBeTruthy();
    print.mockRestore();
  });
  it('พิมพ์แล้ว (จดสำเร็จ) → คันที่พิมพ์ออกจากที่เลือก · พิมพ์ใหม่ใช้ชุดเดิม · ดูแผ่น → พิมพ์ → เสร็จ หน้าเลื่อนได้ตามเดิม', async () => {
    serve([a1, a2]);
    post.mockResolvedValue({ data: { marked: 1 } });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<StickersPage />);
    const btn = (await screen.findAllByRole('button', { name: 'พิมพ์ 1 ดวง · 1 แผ่น A4' }))[0]!;
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /ดูแผ่นก่อนพิมพ์/ }));
    const prev = await screen.findByRole('dialog', { name: /แผ่นก่อนพิมพ์/ });
    fireEvent.click(within(prev).getByRole('button', { name: 'พิมพ์ 1 ดวง' }));
    const after = await screen.findByRole('dialog', { name: 'พิมพ์แล้ว 1 ดวง · ติดรถได้เลย' });
    expect(await within(after).findByText(/ระบบจดแล้วว่าพิมพ์/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/v1/assets/qr-printed', { items: [{ id: 'a2', qrToken: 'q2' }] });
    // เอาออกจากที่เลือกแล้ว
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'เลือกคันก่อนพิมพ์' }).length).toBeGreaterThan(0));
    // พิมพ์ใหม่ = ชุดเดิม
    fireEvent.click(within(after).getByRole('button', { name: /พิมพ์ใหม่/ }));
    expect(print).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/v1/assets/qr-printed', { items: [{ id: 'a2', qrToken: 'q2' }] });
    fireEvent.click(await within(after).findByRole('button', { name: 'เสร็จ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.style.overflow).toBe('');
    print.mockRestore();
  });
});
