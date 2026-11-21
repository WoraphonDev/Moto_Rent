import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'qa' }), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/book/qa' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const { default: BookPage } = await import('../src/app/book/[slug]/page');

const tomorrow = new Date(Date.now() + 86_400_000);
const day = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
get.mockImplementation(async (url: string) => {
  if (url.includes('/calendar')) return { data: { days: [{ date: day, pickupAt: `${day}T03:00:00.000Z`, past: false, types: [{ id: 't1', available: 3 }] }] } };
  return { data: { name: 'QA', slug: 'qa', timezone: 'Asia/Bangkok', currency: 'THB', maxRentalDays: 30, types: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, deposit: null, variants: [] }] } };
});
afterEach(cleanup);

async function pickItemAndDay(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByRole('button', { name: 'More Scooter' }));
  await u.click(await screen.findByRole('button', { name: tomorrow.toDateString() }, { timeout: 2000 }));
}
const send = () => screen.getByRole('button', { name: /Send booking request/ });
const why = () => document.getElementById('send-why')!;

describe('F05 public booking validation', () => {
  it('ช่องที่ยังไม่แตะ ไม่ฟ้อง error · ปุ่มบอกว่าขาดอะไรครบ รวมห้องโรงแรม (default พักโรงแรม)', async () => {
    const u = userEvent.setup();
    render(<BookPage />);
    await pickItemAndDay(u);
    expect((send() as HTMLButtonElement).disabled).toBe(true);
    expect(send().getAttribute('aria-describedby')).toBe('send-why');
    expect(why().textContent).toBe('Still needed: full name, WhatsApp number, room number (or choose “No” for the hotel), licence confirmation.');
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(screen.getByText('required for hotel guests')).toBeTruthy();
  });

  it('เบอร์ abc + ไม่พักโรงแรม → error ใต้ช่องเบอร์ (aria-describedby) · แก้แล้ว CTA ใช้ได้ · ไม่ส่งจริง', async () => {
    const u = userEvent.setup();
    render(<BookPage />);
    await pickItemAndDay(u);
    await u.type(screen.getByLabelText(/Full name/), 'Fictional QA');
    await u.click(screen.getByLabelText('No'));
    await u.click(screen.getByRole('checkbox'));
    const phone = screen.getByLabelText(/WhatsApp number/);
    await u.type(phone, 'abc');
    await u.tab();
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(phone.getAttribute('aria-describedby')!)!.textContent).toContain('country code');
    expect(why().textContent).toBe('Still needed: a valid WhatsApp number.');
    expect(screen.queryByLabelText(/Room number/)).toBeNull();
    await u.clear(phone);
    await u.type(phone, '+66812340001');
    expect(phone.getAttribute('aria-invalid')).toBeNull();
    expect((send() as HTMLButtonElement).disabled).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('พักโรงแรม + แตะช่องห้องแล้วเว้นว่าง → บอกเหตุผลใต้ช่องห้อง', async () => {
    const u = userEvent.setup();
    render(<BookPage />);
    await pickItemAndDay(u);
    const room = screen.getByLabelText(/Room number/);
    expect(room.getAttribute('aria-required')).toBe('true');
    await u.click(room);
    await u.tab();
    expect(room.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById('err-hotelRoom')!.textContent).toContain('Hotel guests need a room number');
  });
});
