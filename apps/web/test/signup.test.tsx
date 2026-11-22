import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { signupErrorFrom, slugFromName, validateSignup } from '../src/lib/signup';

const post = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/signup' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: SignupPage } = await import('../src/app/signup/page');
afterEach(() => {
  cleanup();
  post.mockReset();
  replace.mockReset();
});

const good = { shopName: 'Sairee Bike Rental', slug: 'sairee-bike', displayName: 'พี่ต้น', username: 'ton.sairee', phone: '', password: 'Coconut-Beach-77' };

describe('slugFromName', () => {
  it('ชื่ออังกฤษ → ตัวเล็ก ขีดคั่น', () => expect(slugFromName('Sairee Bike Rental!')).toBe('sairee-bike-rental'));
  it('ชื่อไทยล้วน → ว่าง ให้พิมพ์เอง', () => expect(slugFromName('ร้านเช่ารถพี่ต้น')).toBe(''));
  it('ตัดยาวเกิน 41 ตัวและไม่จบด้วยขีด', () => {
    const s = slugFromName('a'.repeat(40) + ' bike');
    expect(s.length).toBeLessThanOrEqual(41);
    expect(s.endsWith('-')).toBe(false);
  });
});

describe('validateSignup', () => {
  it('ข้อมูลถูก → ไม่มี error', () => expect(validateSignup(good)).toEqual({}));
  it('ชื่อย่อมีตัวพิมพ์ไทย / ชื่อผู้ใช้เป็นตัวเลขล้วน / เบอร์สั้น → ชี้ทีละช่อง', () => {
    const e = validateSignup({ ...good, slug: 'ร้าน', username: '12345', phone: '0812' });
    expect(Object.keys(e).sort()).toEqual(['phone', 'slug', 'username']);
  });
  it('เบอร์มีช่องว่าง/ขีด ถือว่าถูก', () => expect(validateSignup({ ...good, phone: '+66 81-234-5678' })).toEqual({}));
});

describe('signupErrorFrom', () => {
  it('slug_taken → ช่องชื่อย่อร้าน', () => expect(signupErrorFrom(new ApiError(409, 'slug_taken')).fields.slug).toMatch(/มีร้านอื่นใช้แล้ว/));
  it('weak_password มีชื่อในรหัส → ช่องรหัสผ่าน', () =>
    expect(signupErrorFrom(new ApiError(400, 'weak_password', { problems: ['password_contains_identity'] })).fields.password).toMatch(/ชื่อผู้ใช้ เบอร์โทร หรือชื่อย่อร้าน/));
  it('rate_limited → แถบบนสุดพร้อมนาทีที่ต้องรอ', () => {
    const r = signupErrorFrom(new ApiError(429, 'rate_limited', { retryAfterSeconds: 2400 }));
    expect(r.fields).toEqual({});
    expect(r.banner).toMatch(/40 นาที/);
  });
  it('invalid_input ชี้ช่องตาม path', () => expect(signupErrorFrom(new ApiError(400, 'invalid_input', { fields: [{ path: 'username', message: 'username_format' }] })).fields.username).toBeTruthy());
});

function fill(over: Partial<typeof good> = {}) {
  const v = { ...good, ...over };
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: v.shopName } });
  fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: v.slug } });
  fireEvent.change(screen.getByLabelText('ชื่อที่แสดง'), { target: { value: v.displayName } });
  fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ (ใช้เข้าระบบ)'), { target: { value: v.username } });
  if (v.phone) fireEvent.change(screen.getByLabelText(/เบอร์โทร/), { target: { value: v.phone } });
  fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: v.password } });
  fireEvent.change(screen.getByLabelText('ใส่รหัสผ่านอีกครั้ง'), { target: { value: v.password } });
}
const createBtn = () => screen.getByRole('button', { name: 'สร้างร้าน' }) as HTMLButtonElement;

describe('หน้าสมัครร้าน', () => {
  it('ไม่แสดงค่าบริการในหน้าสมัคร', () => {
    render(<SignupPage />);
    expect(document.body.textContent).not.toMatch(/6 บาท|ค่ารายเดือน|PromptPay/);
  });

  it('พิมพ์ชื่อร้านภาษาอังกฤษ → เติมชื่อย่อร้านให้ · แก้ชื่อย่อเองแล้วไม่ทับอีก', () => {
    render(<SignupPage />);
    const slug = screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)') as HTMLInputElement;
    fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: 'Mae Haad Moto' } });
    expect(slug.value).toBe('mae-haad-moto');
    fireEvent.change(slug, { target: { value: 'mhm' } });
    fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: 'Mae Haad Moto 2' } });
    expect(slug.value).toBe('mhm');
  });

  it('รหัสมีชื่อผู้ใช้อยู่ → ปุ่มกดไม่ได้ และบอกว่าข้อไหนไม่ผ่าน', () => {
    render(<SignupPage />);
    fill({ password: 'ton.sairee99' });
    expect(createBtn().disabled).toBe(true);
    const item = screen.getByText(/ไม่มีชื่อผู้ใช้ เบอร์โทร หรือชื่อย่อร้านอยู่ในรหัส/).closest('li')!;
    expect(item.getAttribute('data-ok')).toBe('false');
  });

  it('สมัครสำเร็จ → ส่งข้อมูลตรง API (ตัดช่องว่างเบอร์) แล้วไปหน้าหลัก', async () => {
    post.mockResolvedValue({ status: 201, data: { status: 'ok' } });
    render(<SignupPage />);
    fill({ phone: '+66 81 234 5678' });
    fireEvent.click(createBtn());
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(post).toHaveBeenCalledWith('/v1/auth/signup', { ...good, phone: '+66812345678' });
  });

  it('ไม่ใส่เบอร์ → ไม่ส่ง phone', async () => {
    post.mockResolvedValue({ status: 201, data: { status: 'ok' } });
    render(<SignupPage />);
    fill();
    fireEvent.click(createBtn());
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).not.toHaveProperty('phone');
  });

  it('ชื่อย่อร้านซ้ำ → แดงที่ช่องนั้น ข้อมูลอื่นยังอยู่ กดใหม่ได้', async () => {
    post.mockRejectedValue(new ApiError(409, 'slug_taken'));
    render(<SignupPage />);
    fill();
    fireEvent.click(createBtn());
    expect(await screen.findByText(/ชื่อย่อนี้มีร้านอื่นใช้แล้ว/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/แก้ช่องที่เป็นสีแดง/);
    expect(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)').getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText('ชื่อผู้ใช้ (ใช้เข้าระบบ)') as HTMLInputElement).value).toBe('ton.sairee');
    expect(createBtn().disabled).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it('แก้ช่องแล้ว แถบแดงด้านบนหายไป', async () => {
    post.mockRejectedValue(new ApiError(409, 'slug_taken'));
    render(<SignupPage />);
    fill();
    fireEvent.click(createBtn());
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'sairee-bike-north' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)').getAttribute('aria-invalid')).toBeNull();
  });

  it('เน็ตหลุดตอนกด แล้วกดซ้ำเจอชื่อย่อซ้ำ → บอกว่าร้านน่าจะสร้างแล้ว ให้เข้าระบบ ไม่ใช่ให้เปลี่ยนชื่อ', async () => {
    post.mockRejectedValueOnce(new ApiError(0, 'network_error')).mockRejectedValueOnce(new ApiError(409, 'slug_taken'));
    render(<SignupPage />);
    fill();
    fireEvent.click(createBtn());
    expect((await screen.findByRole('alert')).textContent).toMatch(/เชื่อมต่อไม่ได้/);
    fireEvent.click(createBtn());
    const alert = await screen.findByText(/น่าจะสร้างสำเร็จแล้วตอนเน็ตหลุด/);
    expect(alert.textContent).toContain('ton.sairee');
    expect(screen.getByRole('link', { name: 'ไปหน้าเข้าระบบ' }).getAttribute('href')).toBe('/login');
    expect(screen.queryByText(/ชื่อย่อนี้มีร้านอื่นใช้แล้ว/)).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('รูปแบบผิดก่อนส่ง → ไม่เรียก API และชี้ช่อง', () => {
    render(<SignupPage />);
    fill({ slug: 'ร้านเรา' });
    fireEvent.click(createBtn());
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)').getAttribute('aria-invalid')).toBe('true');
  });

  it('มีลิงก์กลับไปหน้าเข้าระบบ', () => {
    render(<SignupPage />);
    expect(screen.getByRole('link', { name: 'เข้าสู่ระบบ' }).getAttribute('href')).toBe('/login');
  });
});
