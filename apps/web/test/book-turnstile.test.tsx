// หน้าจองออนไลน์ + กันบอท (Cloudflare Turnstile) · จำลอง widget ของ Cloudflare
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'qa' }), useRouter: () => ({ push }), usePathname: () => '/book/qa' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const { default: BookPage } = await import('../src/app/book/[slug]/page');
const { ApiError } = await import('../src/lib/api');

const tomorrow = new Date(Date.now() + 86_400_000);
const day = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
let siteKey: string | null = '0x4AAAAAAAtestSiteKey';
let opts: Record<string, unknown> = {};
const reset = vi.fn();

beforeEach(() => {
  get.mockImplementation(async (url: string) => {
    if (url.includes('/calendar')) return { data: { days: [{ date: day, pickupAt: `${day}T03:00:00.000Z`, past: false, types: [{ id: 't1', available: 3 }] }] } };
    return { data: { name: 'QA', slug: 'qa', timezone: 'Asia/Bangkok', currency: 'THB', maxRentalDays: 30, turnstileSiteKey: siteKey, types: [{ id: 't1', name: 'Scooter', tracking: 'unit', pricePerDay: 25000, deposit: null, variants: [] }] } };
  });
  post.mockReset();
  reset.mockReset();
  window.turnstile = {
    render: (_el: HTMLElement, o: Record<string, unknown>) => {
      opts = o;
      return 'w1';
    },
    reset,
    remove: vi.fn(),
  };
});
afterEach(() => {
  cleanup();
  delete window.turnstile;
  siteKey = '0x4AAAAAAAtestSiteKey';
});

async function fillAll(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByRole('button', { name: 'More Scooter' }));
  await u.click(await screen.findByRole('button', { name: tomorrow.toDateString() }, { timeout: 2000 }));
  await u.type(screen.getByLabelText(/Full name/), 'Ana Silva');
  await u.type(screen.getByLabelText(/WhatsApp number/), '+351912000001');
  await u.click(screen.getByLabelText('No'));
  await u.click(screen.getByRole('checkbox'));
}
const send = () => screen.getByRole('button', { name: /Send booking request/ }) as HTMLButtonElement;

describe('หน้าจอง · กันบอท', () => {
  it('ร้านที่ระบบเปิด Turnstile: ปุ่มส่งรอ token · ได้ token แล้วส่งพร้อม token (action booking)', async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ data: { code: 'B-1', manageToken: 't' } });
    render(<BookPage />);
    await fillAll(u);
    expect(send().disabled).toBe(true);
    expect(document.getElementById('send-why')!.textContent).toBe('Checking you are not a robot…');
    await waitFor(() => expect(opts.sitekey).toBe('0x4AAAAAAAtestSiteKey'));
    expect(opts).toMatchObject({ action: 'booking', appearance: 'interaction-only' });
    await waitFor(() => (opts.callback as (t: string) => void)('tok-1'));
    await waitFor(() => expect(send().disabled).toBe(false));
    await u.click(send());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).toMatchObject({ turnstileToken: 'tok-1' });
  });

  it('ส่งไม่ผ่าน = แจ้ง + ขอ token ใหม่ (token ใช้ได้ครั้งเดียว) · ปุ่มรอจนได้ token ใหม่', async () => {
    const u = userEvent.setup();
    post.mockRejectedValueOnce(new ApiError(400, 'captcha_failed'));
    render(<BookPage />);
    await fillAll(u);
    await waitFor(() => (opts.callback as (t: string) => void)('tok-old'));
    await waitFor(() => expect(send().disabled).toBe(false));
    await u.click(send());
    expect(await screen.findByText('The robot check expired or failed. Please try again.')).toBeTruthy();
    expect(reset).toHaveBeenCalledWith('w1');
    expect(send().disabled).toBe(true);
  });

  it('โหลด Turnstile ไม่ได้ = บอกทางเลือก (ทัก WhatsApp)', async () => {
    const u = userEvent.setup();
    render(<BookPage />);
    await fillAll(u);
    await waitFor(() => (opts['error-callback'] as () => void)());
    expect(await screen.findByText(/robot check could not load/)).toBeTruthy();
  });

  it('ระบบยังไม่เปิด Turnstile = หน้าจองเหมือนเดิม ส่งได้เลย ไม่มี token', async () => {
    siteKey = null;
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ data: { code: 'B-2', manageToken: 't' } });
    render(<BookPage />);
    await fillAll(u);
    expect(send().disabled).toBe(false);
    await u.click(send());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).not.toHaveProperty('turnstileToken');
  });
});
