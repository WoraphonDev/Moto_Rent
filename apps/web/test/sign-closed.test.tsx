// B1 · FIX-DAY-10 หน้าเซ็นของสัญญาที่จบแล้ว → "This rental is no longer active" + ปุ่มให้พนักงานกลับ (เดิม "Could not load")
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';

const replace = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useParams: () => ({ rentalId: 'r1' }), useRouter: () => ({ replace, push: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<object>()),
  api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() },
}));
const { default: SignPage } = await import('../src/app/sign/[rentalId]/page');
afterEach(cleanup);

describe('FIX-DAY-10', () => {
  it('rental_closed → ข้อความชัด + ปุ่มกลับไปที่สัญญา', async () => {
    post.mockRejectedValue(new ApiError(409, 'rental_closed'));
    render(<SignPage />);
    expect(await screen.findByText('This rental is no longer active. Please hand the device back to our staff.')).toBeTruthy();
    expect(screen.queryByText('Could not load this agreement.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Staff: back to rental/ }));
    expect(replace).toHaveBeenCalledWith('/rentals/r1');
  });
});
