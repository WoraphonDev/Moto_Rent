// ร้านเปิดใช้เอง ส่วนที่ 3 (mock อนุมัติ 2026-12-03): โหมดฝึกปล่อยรถ
// ทุกขั้นอยู่ในเครื่อง · คำขอเดียวที่ส่งคือ "ฝึกขั้นนี้เสร็จ" · กล้องโหมดฝึกไม่อัปโหลดรูป
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pick } from './pick';

const get = vi.fn();
const post = vi.fn();
const uploadForm = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/practice' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock('@/lib/api-p1', async (orig) => ({
  ...(await orig<object>()),
  uploadForm: (...a: unknown[]) => uploadForm(...a),
  resizeImage: async () => new Blob(['x'], { type: 'image/jpeg' }),
}));
const { default: PracticePage } = await import('../src/app/(app)/practice/page');
const { ReleaseCamera } = await import('../src/components/release-camera');
const { PracticeCard } = await import('../src/components/practice-card');

function serve(done: string[]) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/practice') return { data: { done, complete: done.length === 5, completedAt: null, lastAt: null } };
    if (url === '/v1/assets') return { data: [{ id: 'a1', code: 'C-01', qrToken: 'tok1234567890', plate: null }] };
    throw new Error('unexpected ' + url);
  });
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  uploadForm.mockReset();
  post.mockResolvedValue({ data: {} });
  window.localStorage.clear();
  window.scrollTo = vi.fn() as never;
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('โหมดฝึก', () => {
  it('ยังไม่เคยฝึก → เริ่มขั้นสแกน · แถบโหมดฝึก · ใช้รถฝึก F01 → จดขั้นสแกนแล้วไปขั้นถ่ายรูป', async () => {
    serve([]);
    render(<PracticePage />);
    expect(await screen.findByText(/ขั้น 1 จาก 5/)).toBeTruthy();
    expect(screen.getByText(/ไม่คิดเงิน ไม่เข้าบัญชีร้าน/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ใช้รถฝึก F01/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/practice/steps', { step: 'scan' }));
    expect(await screen.findByText(/ขั้น 2 จาก 5/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /ปล่อยรถ \(ถ่ายอีก 5 มุม\)/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('ฝึกต่อจากขั้นที่ยังไม่ทำ: มัดจำ (พาสปอร์ต + ช่องว่าง) → รับคืน → ปิดกะ → ครบ · ส่งแค่ "ฝึกขั้นนี้เสร็จ"', async () => {
    serve(['scan', 'photos']);
    render(<PracticePage />);
    expect(await screen.findByText(/ขั้น 3 จาก 5/)).toBeTruthy();
    const save = screen.getByRole('button', { name: 'บันทึกมัดจำ (ฝึก)' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('เลขพาสปอร์ต'), { target: { value: 'p1234567' } });
    fireEvent.change(screen.getByLabelText('ชื่อในพาสปอร์ต'), { target: { value: 'Emma Larsen' } });
    // ช่องที่มีพาสปอร์ตเล่มอื่นเลือกไม่ได้ · เลือกช่องว่าง
    fireEvent.click(screen.getByRole('radio', { name: /A-03/ }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/practice/steps', { step: 'deposit' }));

    expect(await screen.findByText(/ขั้น 4 จาก 5/)).toBeTruthy();
    // เหมือนฟอร์มรับคืนจริง: ไมล์ไม่บังคับ · ค่าเสียหาย > 0 ต้องเขียนรายละเอียด · ต้องยืนยันคืนพาสปอร์ต
    fireEvent.change(screen.getByLabelText(/ค่าเสียหาย \(บาท\)/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /รับเงินสด ฿350 · ออกบิล/ }));
    expect(screen.getByRole('alert').textContent).toMatch(/รายละเอียดความเสียหายอย่างน้อย/);
    fireEvent.change(screen.getByLabelText(/รายละเอียดความเสียหาย/), { target: { value: 'รอยขีดข่วนบังโคลนหน้าซ้าย' } });
    fireEvent.click(screen.getByRole('button', { name: /รับเงินสด ฿350 · ออกบิล/ }));
    expect(screen.getByRole('alert').textContent).toBe('ยืนยันว่าคืนพาสปอร์ตให้ถูกคนแล้ว');
    fireEvent.click(screen.getByRole('checkbox', { name: /คืนพาสปอร์ต P1234567 จากช่อง A-03/ }));
    fireEvent.click(screen.getByRole('button', { name: /รับเงินสด ฿350 · ออกบิล/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'ไปขั้นปิดกะ' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/practice/steps', { step: 'return' }));

    expect(await screen.findByText(/ขั้น 5 จาก 5/)).toBeTruthy();
    // ควรมี = เงินทอน 1,000 + รับเงินสด 350
    expect(screen.getByText('฿1,350')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('แบงก์ 1000 จำนวนใบ'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('แบงก์ 100 จำนวนใบ'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('เหรียญรวม บาท'), { target: { value: '40' } });
    expect(screen.getByText('ขาด ฿10')).toBeTruthy();
    const close = screen.getByRole('button', { name: 'ส่งปิดยอด (ฝึก)' });
    fireEvent.click(close);
    expect(screen.getByRole('alert').textContent).toBe('ยอดไม่ตรง ต้องเลือกหรือเขียนเหตุผล');
    await pick(screen.getByLabelText(/เหตุผล \(ต้องเลือก/), 'ทอนเงินผิด');
    expect((screen.getByLabelText(/เงินทอนที่เหลือ/) as HTMLInputElement).value).toBe('1000');
    fireEvent.click(close);
    fireEvent.click(await screen.findByRole('button', { name: 'จบการฝึก' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/practice/steps', { step: 'shift' }));
    expect(await screen.findByText('ฝึกครบ 5 ขั้น')).toBeTruthy();

    // ไม่มีคำขออื่นนอกจากจดขั้นฝึก (ไม่สร้างสัญญา บิล กะ รูป)
    expect(post.mock.calls.every(([url]) => url === '/v1/practice/steps')).toBe(true);
    expect(uploadForm).not.toHaveBeenCalled();
  });

  it('โหลดความคืบหน้าไม่ได้ → ไม่ค้าง เริ่มขั้นแรกพร้อมบอก', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/v1/assets') return { data: [] };
      throw new Error('network');
    });
    render(<PracticePage />);
    expect(await screen.findByText(/ขั้น 1 จาก 5/)).toBeTruthy();
    expect(screen.getByText(/โหลดว่าฝึกถึงไหนแล้วไม่ได้/)).toBeTruthy();
  });

  it('จดขั้นไม่สำเร็จ → ฝึกต่อได้ พร้อมบอกว่ายังไม่ได้จด', async () => {
    serve([]);
    post.mockRejectedValue(new Error('network'));
    render(<PracticePage />);
    fireEvent.click(await screen.findByRole('button', { name: /ใช้รถฝึก F01/ }));
    expect(await screen.findByText(/ระบบยังไม่ได้จดว่าฝึกขั้นนี้แล้ว/)).toBeTruthy();
    expect(screen.getByText(/ขั้น 2 จาก 5/)).toBeTruthy();
  });
});

describe('กล้องโหมดฝึก (localOnly)', () => {
  it('ถ่ายครบ 5 มุมจากแอปกล้อง → ครบ · ไม่ส่งรูปขึ้นระบบ', async () => {
    const onProgress = vi.fn();
    const { container } = render(<ReleaseCamera rentalId="practice" units={[{ assetId: 'p', code: 'F01' }]} existing={[]} onProgress={onProgress} localOnly />);
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    const files = Array.from({ length: 5 }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' }));
    await act(async () => {
      fireEvent.change(input, { target: { files } });
    });
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ complete: true, uploading: false, queued: false })));
    expect(uploadForm).not.toHaveBeenCalled();
  });
});

describe('การ์ดชวนฝึกบนหน้าหลัก', () => {
  it('ยังไม่ครบ → ชวนฝึก · ไม่ใช่ตอนนี้ = ซ่อนในเครื่องนี้ · ฝึกครบแล้วไม่แสดง', async () => {
    serve(['scan']);
    const first = render(<PracticeCard userId="u1" />);
    expect(await screen.findByText(/ฝึกปล่อยรถต่อ · ทำแล้ว 1\/5 ขั้น/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ฝึกต่อ' }).getAttribute('href')).toBe('/practice');
    fireEvent.click(screen.getByRole('button', { name: 'ไม่ใช่ตอนนี้' }));
    expect(first.container.textContent).toBe('');
    expect(window.localStorage.getItem('rental.practiceHidden.u1')).toBe('1');
    first.unmount();

    serve(['scan', 'photos', 'deposit', 'return', 'shift']);
    const done = render(<PracticeCard userId="u2" />);
    await act(async () => {});
    expect(done.container.textContent).toBe('');
  });
});
