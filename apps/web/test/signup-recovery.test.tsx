// สมัครร้านเมื่อไม่รู้ผล (Friday review findings 1–3) · ผ่าน API wrapper จริง (lib/api) โดยจำลองแค่ fetch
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
  fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: PW } });
  fireEvent.change(screen.getByLabelText('ใส่รหัสผ่านอีกครั้ง'), { target: { value: PW } });
}
const create = () => fireEvent.click(screen.getByRole('button', { name: 'สร้างร้าน' }));
const UNKNOWN = /ยังไม่รู้ว่าสร้างร้านสำเร็จหรือยัง/;
const EDITED = /แก้ข้อมูลแล้ว · คำขอก่อนหน้ายังไม่รู้ผล/;
const OK = json(201, { status: 'ok', orgId: 'o1', userId: 'u1', role: 'owner' });

describe('C · headers มาถึงแต่อ่าน body ไม่ได้', () => {
  it('เข้าสถานะไม่รู้ผล · กดซ้ำส่งรหัสคำขอเดิม + ข้อมูลเดิม → เข้าร้าน (server คืนผลเดิม)', async () => {
    replies = [bodyFails(201), json(201, { status: 'ok', recovered: true })];
    render(<SignupPage />);
    fill();
    create();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByText(/มีร้านอื่นใช้แล้ว/)).toBeNull();
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(calls.map((c) => c.path)).toEqual(['/v1/auth/signup', '/v1/auth/signup']);
    expect(calls[1]!.body).toEqual(calls[0]!.body); // คำขอเดิมทุกช่อง รวมรหัสคำขอ
    expect(calls[0]!.body.attempt).toMatch(/^[A-Za-z0-9_-]{43}$/);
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

describe('B · คำขอแรกไม่ถึง server แล้วแก้ข้อมูลไปชนร้านอื่น', () => {
  it('ตรวจคำขอเดิมก่อน (ไม่เจอ) → สมัครด้วยรหัสใหม่ → ชื่อย่อซ้ำแดงที่ช่องตามจริง ไม่อ้างว่าสร้างร้านแล้ว', async () => {
    replies = [offline, json(404, { error: 'signup_attempt_not_found' }), json(409, { error: 'slug_taken' })];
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

    expect(calls.map((c) => c.path)).toEqual(['/v1/auth/signup', '/v1/auth/signup/resume', '/v1/auth/signup']);
    const first = calls[0]!.body;
    expect(calls[1]!.body).toEqual({ attempt: first.attempt, password: PW });
    expect(calls[2]!.body.attempt).not.toBe(first.attempt); // ข้อมูลใหม่ = คำขอใหม่
    expect(calls[2]!.body.slug).toBe('koh-tao-rental');
  });

  it('คำขอเดิมสร้างร้านไว้แล้ว → เข้าร้านนั้น ไม่สมัครร้านที่สอง', async () => {
    replies = [offline, json(200, { status: 'ok', recovered: true })];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'koh-tao-rental' } });
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(calls.map((c) => c.path)).toEqual(['/v1/auth/signup', '/v1/auth/signup/resume']);
  });

  it('ตรวจคำขอเดิมแล้วยังไม่รู้ผลอีก → ไม่สมัครด้วยข้อมูลใหม่ คงแถบเตือนไว้', async () => {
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

describe('สถานะไม่รู้ผลผูกกับคำขอ ไม่ติดค้าง', () => {
  it('ส่งคำขอเดิมซ้ำแล้ว server ตอบชัด (ชื่อซ้ำ) → แสดงตามจริง ล้างแถบไม่รู้ผล', async () => {
    replies = [offline, json(409, { error: 'username_taken' })];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    create();
    expect(await screen.findByText(/ชื่อผู้ใช้นี้มีคนใช้แล้ว/)).toBeTruthy();
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(calls[1]!.body.attempt).toBe(calls[0]!.body.attempt);
  });

  it('แก้ข้อมูลแล้วแก้กลับเป็นชุดเดิม → ใช้รหัสคำขอเดิม (ไม่ต้องตรวจแยก)', async () => {
    replies = [offline, OK];
    render(<SignupPage />);
    fill();
    create();
    await screen.findByText(UNKNOWN);
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'sairee-bike' } });
    expect(screen.getByText(UNKNOWN)).toBeTruthy();
    create();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(calls.map((c) => c.path)).toEqual(['/v1/auth/signup', '/v1/auth/signup']);
    expect(calls[1]!.body.attempt).toBe(calls[0]!.body.attempt);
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
