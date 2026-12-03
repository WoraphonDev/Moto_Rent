// B2 · SET-03 ประเภทของให้เช่า: รหัสนำหน้ากฎเดียวกับ server (03a) · เก็บเข้ากรุ/นำกลับ + แก้ชื่อไซส์ (03b)
// เพิ่มไซส์ผิดแจ้งตรงช่อง (03c) · ไม่มีป้าย "เร็วๆ นี้" และสวิตช์ Marketplace เฉพาะที่เปิดอยู่แล้ว (03d)
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { closed } from './pick';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner' }, reload: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) } }));
const { default: AssetTypesPage } = await import('../src/app/(app)/settings/assets/page');

const atv = { id: 't1', name: 'ATV', publicName: 'ATV', tracking: 'unit', codePrefix: 'A-', pricePerDay: 70_000, deposit: null, listedOnMarketplace: false, serviceIntervalKm: null, unitCount: 4, variants: [], coverMediaId: null };
const fins = { id: 't2', name: 'Fins', publicName: 'Fins', tracking: 'quantity', codePrefix: null, pricePerDay: 5_000, deposit: null, listedOnMarketplace: false, serviceIntervalKm: null, unitCount: 0, variants: [{ id: 'v1', label: 'M', quantity: 3, out: 0, available: 3 }], coverMediaId: null };
const wave = { ...atv, id: 't3', name: 'Honda Wave', codePrefix: 'W-', unitCount: 0, archivedAt: '2026-11-20T00:00:00.000Z' };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/asset-types') return { data: [atv, fins] };
    if (url === '/v1/asset-types?archived=1') return { data: [wave] };
    if (url === '/v1/vehicle-catalog')
      return { data: { brands: [{ id: 'h', name: 'Honda' }], models: [{ id: 'm1', brandId: 'h', name: 'Click 125', category: 'scooter', ccClass: 125, discontinued: false }], pendingRequests: [] } };
    return { data: [] };
  });
  patch.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('เพิ่มประเภทแบบเลือกรุ่นรถ (mock 3 ธ.ค. 2569)', () => {
  it('เลือกแบรนด์ → รุ่น = ระบบเติมชื่อ + รหัสที่ไม่ซ้ำ (A- มีแล้ว ไม่ชน) · ส่ง modelId · บันทึกแล้วมีปุ่มเพิ่มรถรุ่นนี้', async () => {
    post.mockResolvedValue({ data: { ...atv, id: 'n1', name: 'Honda Click 125', codePrefix: 'C-', pricePerDay: 25_000, modelId: 'm1' } });
    render(<AssetTypesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ เพิ่มประเภท' }));
    const form = screen.getByRole('heading', { name: 'เพิ่มประเภทของให้เช่า' }).closest('form')!;
    // ช่องรุ่นรถ → แผ่นแบรนด์ → Honda → Click 125 (mock ก–ง 3 ธ.ค. 2569)
    const field = within(form).getByRole('button', { name: /^รุ่นรถ/ }) as HTMLButtonElement;
    await waitFor(() => expect(field.disabled).toBe(false));
    fireEvent.click(field);
    fireEvent.click(await screen.findByRole('button', { name: /^Honda/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Click 125/ }));
    await closed();
    expect(field.textContent).toContain('Honda · Click 125');
    expect((screen.getByLabelText(/^ชื่อประเภท/) as HTMLInputElement).value).toBe('Honda Click 125');
    expect((form.querySelector('#new-type-prefix') as HTMLInputElement).value).toBe('C-');
    fireEvent.change(screen.getByLabelText('ราคาต่อวัน (บาท)', { selector: 'form input[placeholder="250"]' }), { target: { value: '250' } });
    fireEvent.submit(form);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/asset-types', expect.objectContaining({ name: 'Honda Click 125', codePrefix: 'C-', modelId: 'm1', pricePerDay: 25_000 })));
    expect((await screen.findByRole('link', { name: 'เพิ่มรถรุ่นนี้' })).getAttribute('href')).toBe('/fleet?add=one&type=n1');
  });
});

describe('SET-03', () => {
  it('03a รหัสนำหน้า 5 ตัว → แจ้งตรงช่องตามกฎ server · ไม่ส่ง', async () => {
    render(<AssetTypesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ เพิ่มประเภท' }));
    // ตั้งชื่อเอง (ค่าเริ่มต้นคือเลือกรุ่นรถ · ทดสอบกฎรหัสนำหน้าอย่างเดียว)
    fireEvent.click(screen.getByRole('radio', { name: /ตั้งชื่อเอง/ }));
    fireEvent.change(screen.getByLabelText(/^ชื่อประเภท/), { target: { value: 'Scoopy' } });
    const prefix = screen.getByLabelText(/รหัสนำหน้า/) as HTMLInputElement;
    fireEvent.change(prefix, { target: { value: 'ABCDE' } });
    fireEvent.change(screen.getByLabelText('ราคาต่อวัน (บาท)', { selector: 'form input[placeholder="250"]' }), { target: { value: '250' } });
    fireEvent.submit(prefix.closest('form')!);
    expect(prefix.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(prefix.getAttribute('aria-describedby')!)!.textContent).toContain('1–4 ตัว');
    expect(post).not.toHaveBeenCalled();
  });

  it('03b ประเภทที่เก็บเข้ากรุแสดงแยก · นำกลับมาใช้ส่ง archived:false', async () => {
    render(<AssetTypesPage />);
    expect(await screen.findByText('Honda Wave')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /นำกลับมาใช้/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/asset-types/t3', { archived: false }));
  });

  it('03b เก็บเข้ากรุไม่ได้เพราะยังมีรถ → บอกให้ปลดระวางก่อน', async () => {
    patch.mockRejectedValueOnce(new ApiError(409, 'type_has_units', { units: 4 }));
    render(<AssetTypesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'เก็บเข้ากรุ' }));
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันเก็บเข้ากรุ/ }));
    expect(await screen.findByText(/ยังมีรถที่ใช้งาน 4 คันในประเภทนี้/)).toBeTruthy();
  });

  it('03b แก้ชื่อไซส์ → PATCH asset-variants', async () => {
    render(<AssetTypesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Fins/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'แก้ชื่อไซส์ M' }));
    const input = screen.getByLabelText('ชื่อไซส์ใหม่ของ M') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'M (40–42)' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/asset-variants/v1', { label: 'M (40–42)' }));
  });

  it('03c เพิ่มไซส์ชื่อว่าง → แจ้งตรงช่อง (เดิมเงียบ)', async () => {
    render(<AssetTypesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Fins/ }));
    const label = (await screen.findByLabelText('ไซส์')) as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: '+ เพิ่มไซส์' }));
    expect(label.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(label.getAttribute('aria-describedby')!)!.textContent).toBe('ใส่ชื่อไซส์ (ไม่เกิน 20 ตัว)');
    expect(post).not.toHaveBeenCalled();
  });

  it('03d ไม่มีป้าย "เร็วๆ นี้" · ไม่มีสวิตช์ Marketplace เมื่อยังไม่เคยเปิด', async () => {
    render(<AssetTypesPage />);
    await screen.findAllByText('ATV');
    expect(screen.queryByText('เร็วๆ นี้')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
