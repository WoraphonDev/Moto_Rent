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
  it('วางทะเบียน → ตัวอย่างมีรหัสต่อจากรหัสสูงสุดทั้งร้าน (รวมปลดระวาง) · ซ้ำกันเอง/ซ้ำกับรถในร้านถูกข้าม · ส่งเฉพาะคันที่ถูกต้อง', async () => {
    serve();
    post.mockResolvedValue({ data: { created: [{ id: 'n1', code: 'C-02', plate: '1กข 1235' }, { id: 'n2', code: 'C-03', plate: '1กข 1236' }], skipped: [] } });
    const onDone = vi.fn(async () => {});
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={onDone} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1. 1กข 1235\n1กข-1234\n1กข 1236\n1กข 1235' } });

    expect(screen.getByText('พร้อมเพิ่ม 2 คัน · มีปัญหา 2 บรรทัด')).toBeTruthy();
    await screen.findByText('C-10');
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['C-10', '–', 'C-11', '–']);
    expect(screen.getByText('มีรถทะเบียนนี้ในร้านแล้ว · ข้าม')).toBeTruthy();
    expect(screen.getByText('ซ้ำกับลำดับ 1 · ข้าม')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม 2 คัน แล้วพิมพ์สติกเกอร์' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/v1/assets/bulk', { assetTypeId: 't1', plates: ['1กข 1235', '1กข 1236'] });
  });

  it('ปุ่มยกเลิกปิดหน้าต่าง · เกิน 100 บรรทัดแต่คันที่เพิ่มได้ไม่เกิน 100 ยังกดได้', async () => {
    serve();
    const onCancel = vi.fn();
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={vi.fn(async () => {})} onCancel={onCancel} />);
    const lines = [...Array.from({ length: 95 }, (_, i) => `1กข ${2000 + i}`), ...Array.from({ length: 10 }, () => '1กข 1234')].join('\n');
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: lines } });
    expect(screen.getByText('พร้อมเพิ่ม 95 คัน · มีปัญหา 10 บรรทัด')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'เพิ่ม 95 คัน แล้วพิมพ์สติกเกอร์' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('ยังไม่มีทะเบียน → ใส่จำนวนคัน · เกิน 100 คันกดไม่ได้', async () => {
    serve();
    post.mockResolvedValue({ data: { created: [], skipped: [] } });
    render(<BulkAdd types={[type] as never} assets={[a1] as never} onDone={vi.fn(async () => {})} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ยังไม่มีทะเบียน · ใส่จำนวน' }));
    const count = screen.getByLabelText(/จำนวนคัน/);
    fireEvent.change(count, { target: { value: '101' } });
    expect(screen.getByText('เพิ่มได้ครั้งละไม่เกิน 100 คัน')).toBeTruthy();
    expect((screen.getByRole('button', { name: /เพิ่ม 101 คัน/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(count, { target: { value: '3' } });
    expect(await screen.findAllByText('เติมภายหลัง')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม 3 คัน แล้วพิมพ์สติกเกอร์' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/assets/bulk', { assetTypeId: 't1', count: 3 }));
  });

  it('หน้ารถ ?add=bulk → เปิดหน้าต่างเพิ่มหลายคันเอง · เพิ่มแล้วไปหน้าสติกเกอร์ของคันใหม่', async () => {
    serve();
    params = new URLSearchParams('add=bulk');
    post.mockResolvedValue({ data: { created: [{ id: 'n1', code: 'C-02', plate: '1กข 1235' }], skipped: [{ plate: 'x', issue: 'dup_existing' }] } });
    render(<FleetPage />);
    expect(await screen.findByRole('dialog', { name: 'เพิ่มรถหลายคัน' })).toBeTruthy();
    expect(replace).toHaveBeenCalledWith('/fleet', { scroll: false });
    fireEvent.change(screen.getByLabelText(/ทะเบียน ทีละบรรทัด/), { target: { value: '1กข 1235' } });
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม 1 คัน แล้วพิมพ์สติกเกอร์' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/fleet/stickers?ids=n1&added=1&skipped=1'));
  });
});

describe('หน้าสติกเกอร์', () => {
  it('เลือกคันที่ยังไม่พิมพ์ให้ก่อน · กดพิมพ์ → จดว่าพิมพ์แล้วก่อนเปิดหน้าพิมพ์', async () => {
    serve([a1, a2]);
    post.mockResolvedValue({ data: { marked: 1 } });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<StickersPage />);
    expect(await screen.findByText('ยังไม่เคยพิมพ์ 1 คัน')).toBeTruthy();
    const btn = await screen.findByRole('button', { name: 'พิมพ์ 1 ดวง (A4)' });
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
    const btn = await screen.findByRole('button', { name: 'พิมพ์ 1 ดวง (A4)' });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(screen.getByText(/ระบบยังไม่ได้จดว่าพิมพ์แล้ว/)).toBeTruthy();
    print.mockRestore();
  });
});
