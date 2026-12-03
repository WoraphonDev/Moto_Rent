// B1 · FIX-DAY-13 บันทึกซ่อม: ระหว่างส่ง ปุ่มกดซ้ำไม่ได้ (เดิมกดสองครั้ง = สองรายการ) · ล้มแล้วไม่ล้างช่องที่กรอก
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pick } from './pick';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(''), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff' } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), patch: vi.fn(), post: (...a: unknown[]) => post(...a) } }));
const { default: MaintenancePage } = await import('../src/app/(app)/maintenance/page');
const due = { id: 'a1', code: 'QA-01', model: null, status: 'available', odometer: null, nextServiceOdometer: null, insuranceExpiresOn: null, taxExpiresOn: null, typeName: 'Scooter', serviceIntervalKm: null, items: [], urgency: 'ok' };
afterEach(cleanup);

describe('FIX-DAY-13', () => {
  it('กดบันทึกสองครั้งระหว่างส่ง → ส่งครั้งเดียว · ล้มแล้วช่องยังอยู่', async () => {
    get.mockImplementation(async (url: string) => (url === '/v1/maintenance/due' ? { data: { today: '2026-11-21', assets: [due] } } : { data: [] }));
    let fail!: (e: Error) => void;
    post.mockImplementation(() => new Promise((_, rej) => (fail = rej)));
    render(<MaintenancePage />);
    await screen.findByRole('button', { name: /^ปกติ \d+ คัน/ });
    await pick(document.getElementById('record-asset')!, 'QA-01');
    const desc = screen.getByLabelText('รายละเอียด') as HTMLInputElement;
    fireEvent.change(desc, { target: { value: 'เปลี่ยนยาง' } });
    const form = document.getElementById('record') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect((screen.getByRole('button', { name: 'กำลังบันทึก…' }) as HTMLButtonElement).disabled).toBe(true);
    fail(new Error('boom'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'บันทึก' })).toBeTruthy());
    expect(desc.value).toBe('เปลี่ยนยาง');
  });
});
