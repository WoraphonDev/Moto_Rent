// mock p15 (เจ้าของอนุมัติ 5 ธ.ค. 2569) · ช่องที่ยังผิดตอนกดส่งสั่น 1 ครั้ง · ไม่สั่นตอนพิมพ์ · หน้าตั้งรหัสบอกข้อที่ยังไม่ผ่าน
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useParams: () => ({ token: 't'.repeat(43) }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { shake, shakeInvalid } = await import('../src/components/shake');
const { FormHints } = await import('../src/components/form-hints');
const { default: InvitePage } = await import('../src/app/invite/[token]/page');

const ended = (el: Element, name = 'm-shake') => {
  const e = new Event('animationend') as AnimationEvent;
  Object.defineProperty(e, 'animationName', { value: name });
  el.dispatchEvent(e);
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});
afterEach(cleanup);

describe('shake', () => {
  it('ใส่ .shake แล้วเอาออกเมื่อสั่นจบ · animation อื่นจบไม่นับ · กดซ้ำสั่นใหม่', () => {
    const el = document.createElement('div');
    shake(el);
    expect(el.classList.contains('shake')).toBe(true);
    ended(el, 'm-fade');
    expect(el.classList.contains('shake')).toBe(true);
    ended(el);
    expect(el.classList.contains('shake')).toBe(false);
    shake(el);
    shake(el);
    expect(el.classList.contains('shake')).toBe(true);
    ended(el);
    expect(el.classList.contains('shake')).toBe(false);
  });

  it('shakeInvalid: สั่นกล่อง .field ของทุกช่องที่ aria-invalid="true" เท่านั้น', () => {
    document.body.innerHTML = `<form>
      <label class="field" id="a">A<input aria-invalid="true"></label>
      <label class="field" id="b">B<input></label>
      <input id="c" aria-invalid="true">
    </form>`;
    shakeInvalid(document.querySelector('form'));
    expect(document.getElementById('a')!.classList.contains('shake')).toBe(true);
    expect(document.getElementById('b')!.classList.contains('shake')).toBe(false);
    expect(document.getElementById('c')!.classList.contains('shake')).toBe(true);
    document.body.innerHTML = '';
  });
});

describe('FormHints + สั่น', () => {
  it('กดส่งตอนช่องบังคับกรอกยังว่าง → ช่องนั้นสั่น · พิมพ์แล้วไม่สั่นซ้ำ', async () => {
    render(
      <>
        <FormHints />
        <form onSubmit={(e) => e.preventDefault()}>
          <label className="field">
            ชื่อผู้ใช้
            <input className="input" required />
          </label>
          <label className="field">
            หมายเหตุ
            <input className="input" />
          </label>
          <button>ส่ง</button>
        </form>
      </>,
    );
    const user = screen.getByLabelText('ชื่อผู้ใช้') as HTMLInputElement;
    user.form!.requestSubmit();
    await Promise.resolve();
    const host = user.closest('.field')!;
    expect(host.classList.contains('shake')).toBe(true);
    expect(screen.getByLabelText('หมายเหตุ').closest('.field')!.classList.contains('shake')).toBe(false);
    ended(host);
    fireEvent.input(user, { target: { value: 'n' } });
    expect(host.classList.contains('shake')).toBe(false);
  });
});

describe('หน้าตั้งรหัสผ่าน (ลิงก์เชิญ) · mock p15 จอ C', () => {
  const info = { kind: 'invite', orgName: 'Sairee Bike Rental', displayName: 'น้องนก', username: 'nok.sairee', role: 'staff', expiresAt: '2026-12-07T11:00:00Z' };

  it('แถบนับจาก 3 ข้อเดิม · ปุ่มกดได้ · กดตอนยังไม่ครบ = ไม่ส่ง ข้อที่ไม่ผ่านเป็นสีแดง ช่องที่ผิดสั่น · ครบแล้วส่งได้', async () => {
    const u = userEvent.setup();
    get.mockResolvedValue({ data: info });
    post.mockResolvedValue({ data: {} });
    render(<InvitePage />);
    const pw = (await screen.findByLabelText('รหัสผ่านใหม่')) as HTMLInputElement;
    const cf = screen.getByLabelText('ใส่รหัสผ่านอีกครั้ง') as HTMLInputElement;
    const button = screen.getByRole('button', { name: 'บันทึกรหัสผ่าน' }) as HTMLButtonElement;
    expect(screen.getByText('ยังไม่ได้พิมพ์')).toBeTruthy();

    await u.type(pw, 'nok.sairee99');
    await u.type(cf, 'nok.sairee99');
    expect(screen.getByText('ผ่าน 2/3')).toBeTruthy();
    expect(button.disabled).toBe(false);
    await u.click(button);
    expect(post).not.toHaveBeenCalled();
    expect(pw.getAttribute('aria-invalid')).toBe('true');
    expect(cf.getAttribute('aria-invalid')).toBeNull();
    const miss = screen.getByText(/ไม่มีชื่อผู้ใช้หรือเบอร์โทรอยู่ในรหัส/).closest('li')!;
    expect(miss.getAttribute('data-miss')).toBe('true');
    expect(miss.textContent).toContain('✕');
    await waitFor(() => expect(pw.closest('.field')!.classList.contains('shake')).toBe(true));
    expect(document.activeElement).toBe(pw);

    await u.clear(pw);
    await u.type(pw, 'Koh-tao-2026');
    expect(pw.getAttribute('aria-invalid')).toBeNull();
    // ช่องยืนยันยังไม่ตรง → ตอนนี้ชี้แดงที่ช่องยืนยันแทน
    expect(cf.getAttribute('aria-invalid')).toBe('true');
    await u.clear(cf);
    await u.type(cf, 'Koh-tao-2026');
    expect(screen.getByText('ผ่านครบ')).toBeTruthy();
    expect(document.querySelector('[data-miss="true"]')).toBeNull();
    await u.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/v1/invitations/${'t'.repeat(43)}/accept`, { password: 'Koh-tao-2026' }));
  });

  it('รหัสอ่อน + ช่องยืนยันยังว่าง → กดครั้งเดียวก็บอกทุกข้อที่ยังไม่ผ่าน (ช่องยืนยันไม่ใช่ช่องบังคับของเบราว์เซอร์)', async () => {
    const u = userEvent.setup();
    get.mockResolvedValue({ data: info });
    render(<InvitePage />);
    const pw = (await screen.findByLabelText('รหัสผ่านใหม่')) as HTMLInputElement;
    await u.type(pw, 'nok1');
    await u.click(screen.getByRole('button', { name: 'บันทึกรหัสผ่าน' }));
    expect(post).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-miss="true"]')).toHaveLength(2);
    expect(pw.getAttribute('aria-invalid')).toBe('true');
  });
});
