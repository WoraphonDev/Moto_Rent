// ปล่อยรถแบบ 1 (หน้าตาใหม่ช่วง 3): ครบ 5 มุมของคันนี้ → สลับไปคันถัดไปที่ยังขาดเอง · ยังขาดบอกเป็นชื่อมุม
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-p1', async (orig) => ({ ...(await orig<object>()), resizeImage: async (f: File) => new Blob([f.name], { type: 'image/jpeg' }), uploadForm: vi.fn(async () => ({})) }));
vi.mock('@/lib/offline', () => ({ enqueueUpload: vi.fn() }));
const { ReleaseCamera } = await import('../src/components/release-camera');

const units = [
  { assetId: 'a1', code: 'C04' },
  { assetId: 'a2', code: 'C06' },
];
const files = (n: number) => Array.from({ length: n }, (_, i) => new File([`x${i}`], `p${i}.jpg`, { type: 'image/jpeg' }));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('ถ่ายรูปปล่อยรถ', () => {
  it('ถ่ายครบ 5 มุมของ C04 → สลับไป C06 เอง · ความคืบหน้าบอกมุมที่ขาด', async () => {
    const onProgress = vi.fn();
    render(<ReleaseCamera rentalId="r1" units={units} existing={[]} onProgress={onProgress} full />);
    expect(screen.getByRole('tab', { name: /C04/ }).getAttribute('aria-selected')).toBe('true');
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: files(5) } });
    await waitFor(() => expect(screen.getByRole('tab', { name: /C06/ }).getAttribute('aria-selected')).toBe('true'));
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ complete: false, missing: [{ code: 'C06', slots: ['front', 'right', 'left', 'back', 'odometer'] }] })));
  });

  it('คันเดียวกันถ่ายไม่ครบ = ยังอยู่คันเดิม', async () => {
    render(<ReleaseCamera rentalId="r1" units={units} existing={[]} onProgress={vi.fn()} />);
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: files(3) } });
    await waitFor(() => expect(screen.getByRole('listitem', { name: 'หลัง ยังไม่มี' })).toBeTruthy());
    expect(screen.getByRole('tab', { name: /C04/ }).getAttribute('aria-selected')).toBe('true');
  });
});
