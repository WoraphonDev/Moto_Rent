// สมัครร้านเมื่อไม่รู้ผล (Friday review findings 1–3 และ re-review P1/P2) · ผ่าน API wrapper จริง (lib/api) โดยจำลองแค่ fetch
// protocol: มีคำขอที่ไม่รู้ผล → ถามผล (/signup/resolve) ก่อนเสมอ · ลืมได้เมื่อ server ตัดสินแล้วเท่านั้น
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/signup' }));
const { default: SignupPage } = await import('../src/app/signup/page');

type Call = { path: string; body: Record<string, unknown> };
const calls: Call[] = [];
type Reply = () => Promise<unknown>;
let replies: Reply[] = [];

const json = (status: number, body: unknown): Reply => async () => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const raw = (status: number, text: string): Reply => async () => ({ ok: status < 400, status, text: async () => text });
/** headers มาถึงแล้ว แต่ body ขาดกลางทาง */
const bodyFails = (status: number): Reply => async () => ({ ok: status < 400, status, text: () => Promise.reject(new TypeError('terminated')) });
/** คำขอไปไม่ถึง/เน็ตขาดก่อนได้ headers */
const offline: Reply = () => Promise.reject(new TypeError('Failed to fetch'));

beforeEach(() => {
  calls.length = 0;
  replies = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ path: url.replace(/^\/api/, ''), body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown> });
    const next = replies.shift();
    if (!next) throw new Error('unexpected fetch ' + url);
    return next();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  replace.mockReset();
});

const PW = 'Coconut-Beach-77';
function fill(slug = 'sairee-bike') {
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: 'Sairee Bike Rental' } });
  fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: slug } });
  fireEvent.change(screen.getByLabelText('ชื่อที่แสดง'), { target: { value: 'พี่ต้น' } });
  fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ (ใช้เข้าระบบ)'), { target: { value: 'ton.sairee' } });
  fireEvent.change(screen.getByLabelText('อีเมลเจ้าของ'), { target: { value: 'ton@example.com' } });
  fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: PW } });
  fireEvent.change(screen.getByLabelText('ใส่รหัสผ่านอีกครั้ง'), { target: { value: PW } });
  // B9 · ติ๊กยอมรับข้อกำหนด (ติ๊กแล้วไม่กดซ้ำ)
  const agree = screen.getByRole('checkbox', { name: /ฉันอ่านและยอมรับ/ }) as HTMLInputElement;
  if (!agree.checked) fireEvent.click(agree);
}
const create = () => fireEvent.click(screen.getByRole('button', { name: 'สร้างร้าน' }));
const UNKNOWN = /ยังไม่รู้ว่าสร้างร้านสำเร็จหรือยัง/;
const EDITED = /แก้ข้อมูลแล้ว · คำขอก่อนหน้ายังไม่รู้ผล/;
const OK = json(201, { status: 'ok', orgId: 'o1', userId: 'u1', role: 'owner' });
const RECOVERED = json(200, { status: 'ok', recovered: true });
const NOT_CREATED = json(200, { status: 'not_created' });
const LIMITED = json(429, { error: 'rate_limited', retryAfterSeconds: 480 });
const RATE = /ลองบ่อยเกินไป/;
const paths = () => calls.map((c) => c.path);

describe('C · headers มาถึงแต่อ่าน body ไม่ได้', () => {
  it('เข้าสถานะไม่รู้ผล · กดซ้ำ → ถามผลคำขอเดิม (รหัสเดิม + รหัสผ่าน) → server กู้ได้ → เข้าร้าน', async () => {
    replies = [bodyFails(201), RECOVERED];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByText(/มีร้านอื่นใช้แล้ว/)).toBeNull();
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve']);
    expect(calls[0]!.body.attempt).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(calls[1]!.body).toEqual({ attempt: calls[0]!.body.attempt, password: PW });
  });
});

describe('D · คำตอบ JSON ขาด/ผิดรูป', () => {
  it('201 แต่ JSON ขาดกลางทาง → ไม่รู้ผล (ไม่ใช่ error ดิบ ไม่ชวนเปลี่ยนชื่อ)', async () => {
    replies = [raw(201, '{"status":"o')];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    expect(screen.queryByText(/เกิดข้อผิดพลาด/)).toBeNull();
  });

  it('502 จาก proxy (HTML) → ไม่รู้ผลเช่นกัน (server อาจทำไปแล้ว)', async () => {
    replies = [raw(502, '<html>Bad Gateway</html>')];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
  });
});

describe('ถามผลคำขอเดิมก่อนเสมอ', () => {
  it('ไม่ได้สร้าง (ยืนยันแล้ว) → สมัครข้อมูลใหม่ด้วยรหัสใหม่ → ชื่อย่อซ้ำแดงที่ช่องตามจริง ไม่อ้างว่าสร้างร้านแล้ว', async () => {
    replies = [offline, NOT_CREATED, json(409, { error: 'slug_taken' })];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-rental' } });
    expect(screen.getByText(EDITED)).toBeTruthy();
    create();
    expect(await screen.findByText(/ชื่อย่อนี้มีร้านอื่นใช้แล้ว/)).toBeTruthy();
    expect(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(screen.queryByText(EDITED)).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve', '/v1/auth/signup']);
    expect(calls[1]!.body.attempt).toBe(calls[0]!.body.attempt);
    expect(calls[2]!.body.attempt).not.toBe(calls[0]!.body.attempt); // รหัสเดิมถูกปักว่าไม่สร้างแล้ว
    expect(calls[2]!.body.slug).toBe('koh-tao-rental');
  });

  it('คำขอเดิมสร้างร้านไว้แล้ว (แม้แก้ข้อมูลไปแล้ว) → เข้าร้านนั้น ไม่สมัครร้านที่สอง', async () => {
    replies = [offline, RECOVERED];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-rental' } });
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve']);
  });

  it('ถามผลแล้วยังไม่รู้อีก → ไม่สมัครด้วยข้อมูลใหม่ คงแถบเตือนไว้', async () => {
    replies = [offline, offline];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-rental' } });
    create();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(screen.getByText(EDITED)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('สร้างแล้วแต่กู้ไม่ได้ ≠ ไม่ได้สร้าง', () => {
  it('409 signup_attempt_unrecoverable → บอกชื่อย่อร้าน/ชื่อผู้ใช้เดิม + ไปเข้าระบบ · ปุ่มสร้างร้านกดไม่ได้ ไม่สมัครใหม่', async () => {
    replies = [offline, json(409, { error: 'signup_attempt_unrecoverable', slug: 'sairee-bike', username: 'ton.sairee' })];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'sairee-bike-north' } });
    create();
    expect(await screen.findByText('คำขอก่อนหน้าสร้างร้านไว้แล้ว')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ไปหน้าเข้าระบบ' }).getAttribute('href')).toBe('/login');
    expect(document.body.textContent).toContain('sairee-bike');
    expect(document.body.textContent).toContain('ton.sairee');
    const btn = screen.getByRole('button', { name: 'สร้างร้าน' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.submit(btn.closest('form')!);
    expect(calls).toHaveLength(2); // ไม่สมัครใหม่
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('429 ไม่ล้างคำขอที่ยังไม่รู้ผล (re-review P2)', () => {
  it('ไม่รู้ผล → ถามผลได้ 429 → แก้ฟอร์ม → กดใหม่ → ยังถามผลคำขอเดิม (ไม่สมัครใหม่) → กู้ได้', async () => {
    replies = [bodyFails(201), LIMITED, RECOVERED];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    create();
    expect(await screen.findByText(RATE)).toBeTruthy();
    expect(screen.getByText(/ระบบยังจำคำขอก่อนหน้าไว้/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'sairee-bike-north' } });
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve', '/v1/auth/signup/resolve']);
    expect(calls[2]!.body.attempt).toBe(calls[0]!.body.attempt);
  });

  it('สมัครครั้งแรกได้ 429 → ยังถือว่าไม่รู้ผล · กดใหม่ถามผลคำขอนั้นก่อน', async () => {
    replies = [LIMITED, NOT_CREATED, OK];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(RATE)).toBeTruthy();
    expect(screen.getByText(UNKNOWN)).toBeTruthy();
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve', '/v1/auth/signup']);
    expect(calls[1]!.body.attempt).toBe(calls[0]!.body.attempt);
    expect(calls[2]!.body.attempt).not.toBe(calls[0]!.body.attempt);
  });
});

describe('ลืมสถานะเมื่อ server ตัดสินแล้วเท่านั้น', () => {
  it('ไม่ได้สร้าง → สมัครข้อมูลเดิมด้วยรหัสใหม่ → ชื่อผู้ใช้ซ้ำ → แสดงตามจริง ล้างแถบไม่รู้ผล', async () => {
    replies = [offline, NOT_CREATED, json(409, { error: 'username_taken' })];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    create();
    expect(await screen.findByText(/ชื่อผู้ใช้นี้มีคนใช้แล้ว/)).toBeTruthy();
    expect(screen.queryByText(UNKNOWN)).toBeNull();
  });

  it('รหัสคำขอและรหัสผ่านไม่ถูกเก็บลง storage', async () => {
    replies = [offline];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    const key = String(calls[0]!.body.attempt);
    const dump = JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage });
    expect(dump).not.toContain(key);
    expect(dump).not.toContain(PW);
  });
});

describe('คำตอบถามผลที่สำเร็จแต่รูปแบบไม่ถูก (Friday round 3 · P2)', () => {
  const bad: Array<[string, Reply]> = [
    ['200 {}', json(200, {})],
    ['200 body ว่าง', raw(200, '')],
    ['200 status ไม่รู้จัก', json(200, { status: 'maybe' })],
    ['200 status ผิดรูป (object)', json(200, { status: { value: 'not_created' } })],
    ['200 status ตัวพิมพ์ไม่ตรง', json(200, { status: 'NOT_CREATED' })],
    ['200 JSON เป็นสตริง', raw(200, '"not_created"')],
    ['200 null', raw(200, 'null')],
  ];
  it.each(bad)('%s → ไม่สมัครคำขอใหม่ ไม่ลืมคำขอเดิม ไม่อ้างว่าไม่ได้สร้าง · ถามผลครั้งถัดไปยังกู้คำขอเดิมได้', async (_label, reply) => {
    replies = [bodyFails(201), reply, RECOVERED];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    // แก้ทุกช่องที่ห้ามซ้ำ
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-other' } });
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ (ใช้เข้าระบบ)'), { target: { value: 'other.owner' } });
    fireEvent.change(screen.getByLabelText(/เบอร์โทร/), { target: { value: '+66899999999' } });
    create();
    expect(await screen.findByText(/ได้รับคำตอบไม่ครบ/)).toBeTruthy();
    expect(screen.getByText(EDITED)).toBeTruthy(); // ยังจำคำขอเดิม
    expect(screen.queryByText(/ไม่ได้สร้าง/)).toBeNull();
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve']);
    expect(replace).not.toHaveBeenCalled();

    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve', '/v1/auth/signup/resolve']);
    expect(calls[1]!.body.attempt).toBe(calls[0]!.body.attempt);
    expect(calls[2]!.body.attempt).toBe(calls[0]!.body.attempt);
  });

  it('not_created ที่ถูกต้อง → สมัครข้อมูลใหม่ด้วยรหัสใหม่ (positive case)', async () => {
    replies = [bodyFails(201), NOT_CREATED, OK];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-other' } });
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(paths()).toEqual(['/v1/auth/signup', '/v1/auth/signup/resolve', '/v1/auth/signup']);
    expect(calls[2]!.body.attempt).not.toBe(calls[0]!.body.attempt);
  });
});
