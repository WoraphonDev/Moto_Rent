// B9 · PUB-01 landing · PUB-02 ข้อกำหนด/ความเป็นส่วนตัว (ร่าง) · AUTH-08c ยินยอม · DAY-10 ข้อความความเป็นส่วนตัว · Q11
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as web from '../src/lib/legal';

// เว็บไม่ import core ตรง (tsconfig ของเว็บไม่อ่าน .ts ของ core) · เทสต์โหลดแบบ runtime เพื่อเทียบค่า
const CORE_LEGAL = '../../../packages/core/src/legal.ts';
const core = (await import(/* @vite-ignore */ CORE_LEGAL)) as typeof web;

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));

const { default: Welcome } = await import('../src/app/welcome/page');
const { default: Terms } = await import('../src/app/terms/page');
const { default: Privacy } = await import('../src/app/privacy/page');
const { default: Signup } = await import('../src/app/signup/page');
const { PrivacyNote } = await import('../src/app/sign/[rentalId]/privacy-note');
const { proxy } = await import('../src/proxy');

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockResolvedValue({ data: { line: '@rentalhelp', hours: '08:30–20:00' } });
});
afterEach(cleanup);

describe('ค่าคงที่ฝั่งเว็บตรงกับ core', () => {
  it('เลขฉบับ + ระยะเก็บข้อมูล', () => {
    expect(web.LEGAL_VERSION).toBe(core.LEGAL_VERSION);
    expect(web.LEGAL_IS_DRAFT).toBe(core.LEGAL_IS_DRAFT);
    expect(web.RETENTION).toEqual(core.RETENTION);
  });
});

describe('PUB-01 landing', () => {
  it('`/` ไม่มี session → แสดง landing (URL เดิม) · มี session → หน้าหลักร้านเดิม', () => {
    const anon = proxy(new NextRequest('http://localhost/'));
    expect(anon.headers.get('x-middleware-rewrite')).toBe('http://localhost/welcome');
    const signedIn = proxy(new NextRequest('http://localhost/', { headers: { cookie: 'rs=abc' } }));
    expect(signedIn.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('ราคาอยู่ที่ landing · ลิงก์สมัคร/เข้าระบบ/ข้อกำหนด · ช่องทาง LINE', async () => {
    render(<Welcome />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/ทุกคัน ทุกบาท/);
    expect(screen.getByLabelText('6 บาท')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /^เริ่มใช้งาน/ })[0]!.getAttribute('href')).toBe('/signup');
    expect(screen.getAllByRole('link', { name: 'เข้าสู่ระบบ' })[0]!.getAttribute('href')).toBe('/login');
    expect(screen.getByRole('link', { name: 'ข้อกำหนดการใช้งาน' }).getAttribute('href')).toBe('/terms');
    expect(screen.getByRole('link', { name: 'ความเป็นส่วนตัว' }).getAttribute('href')).toBe('/privacy');
    await screen.findByText(/@rentalhelp/);
  });

  it('ยังไม่ได้ตั้งช่องทางติดต่อ = ไม่แสดงเลย (ไม่ขึ้น "ยังไม่ได้ตั้ง")', async () => {
    get.mockResolvedValue({ data: { line: null, hours: '08:30–20:00' } });
    render(<Welcome />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/v1/support/contact'));
    expect(screen.queryByText(/ยังไม่ได้ตั้ง/)).toBeNull();
    expect(screen.queryByText(/ติดต่อ LINE/)).toBeNull();
  });

  it('ตัวคำนวณราคา: 6 บาท × จำนวนครั้งที่ปล่อยรถ', () => {
    render(<Welcome />);
    fireEvent.change(screen.getByLabelText(/ปล่อยรถต่อเดือน/), { target: { value: '300' } });
    expect(screen.getByText('฿1,800')).toBeTruthy();
  });
});

describe('PUB-02 ข้อกำหนด/ความเป็นส่วนตัว', () => {
  it('ติดป้ายร่าง + เลขฉบับ · เรื่องที่ยังไม่ตัดสินเขียนว่ารอกำหนด', () => {
    render(<Terms />);
    expect(screen.getByText(/ฉบับร่าง 1/)).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/ร่าง/);
    expect(screen.getByText(/รอเจ้าของระบบกำหนด ยังไม่ใช่ข้อตกลง/)).toBeTruthy();
  });

  it('ระยะเก็บข้อมูลตรงกับที่ระบบทำ (30/30/90/14/7 วัน)', () => {
    render(<Privacy />);
    expect(screen.getByText(/รูปพาสปอร์ต: ลบ 30 วันหลังคืนรถ หรือหลังยกเลิกสัญญา/)).toBeTruthy();
    expect(screen.getByText(/เหลือ 4 ตัวท้าย 30 วันหลังคืนรถ/)).toBeTruthy();
    expect(screen.getByText(/คำขอสมัครร้าน .* ลบหลัง 90 วัน/)).toBeTruthy();
    expect(screen.getByText(/เก็บ 14 วันล่าสุด/)).toBeTruthy();
  });
});

describe('AUTH-08c ยินยอมตอนสมัคร', () => {
  function fill() {
    fireEvent.change(screen.getByLabelText('ชื่อร้าน'), { target: { value: 'Sairee Bike Rental' } });
    fireEvent.change(screen.getByLabelText('ชื่อย่อร้าน (ภาษาอังกฤษ)'), { target: { value: 'sairee-bike' } });
    fireEvent.change(screen.getByLabelText('ชื่อที่แสดง'), { target: { value: 'พี่ต้น' } });
    fireEvent.change(screen.getByLabelText('ชื่อผู้ใช้ (ใช้เข้าระบบ)'), { target: { value: 'ton.sairee' } });
    fireEvent.change(screen.getByLabelText('อีเมลเจ้าของ'), { target: { value: 'ton@example.com' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: 'Coconut-Beach-77' } });
    fireEvent.change(screen.getByLabelText('ใส่รหัสผ่านอีกครั้ง'), { target: { value: 'Coconut-Beach-77' } });
  }

  it('ไม่ติ๊ก → ไม่ส่ง แจ้งที่ช่อง · ติ๊ก → ส่งเลขฉบับ · ระหว่างรอบอกอย่าปิดหน้า · หน้าสมัครไม่มีราคา', async () => {
    let finish: (v: unknown) => void = () => undefined;
    post.mockImplementation(() => new Promise((r) => (finish = r)));
    render(<Signup />);
    expect(screen.queryByText(/6 บาท/)).toBeNull();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'สร้างร้าน' }));
    await screen.findByText('ติ๊กยอมรับก่อนสร้างร้าน');
    expect(post).not.toHaveBeenCalled();
    const box = screen.getByRole('checkbox', { name: /ฉันอ่านและยอมรับ/ });
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('link', { name: 'ข้อกำหนดการใช้งาน' }).getAttribute('href')).toBe('/terms');
    fireEvent.click(box);
    expect(screen.queryByText('ติ๊กยอมรับก่อนสร้างร้าน')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'สร้างร้าน' }));
    await screen.findByText('อย่าปิดหน้านี้จนกว่าจะรู้ผล');
    expect((post.mock.calls[0]![1] as { termsVersion: string }).termsVersion).toBe('draft-1');
    finish({ status: 201, data: { status: 'ok' } });
  });

  it('คำขอไม่รู้ผล → แถบเตือนบอกอย่าปิดหน้า (Q11)', async () => {
    const { ApiError } = await import('../src/lib/api');
    post.mockRejectedValue(new ApiError(0, 'network_error'));
    render(<Signup />);
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: /ฉันอ่านและยอมรับ/ }));
    fireEvent.click(screen.getByRole('button', { name: 'สร้างร้าน' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/อย่าปิดหน้านี้จนกว่าจะรู้ผล/));
  });
});

describe('DAY-10 ข้อความความเป็นส่วนตัวในหน้าลูกค้าเซ็น', () => {
  it('บอกระยะลบรูป/ปิดเลขพาสปอร์ต และว่าผู้ให้บริการไม่ดูข้อมูลลูกค้า', () => {
    render(<PrivacyNote />);
    const text = screen.getByText(/The rental shop keeps your name/).textContent ?? '';
    expect(text).toMatch(/deleted\s+30 days after the vehicle is returned or the rental is cancelled/);
    expect(text).toMatch(/last 4 characters after\s+30 days/);
    expect(text).toMatch(/does not look at customer or passport data/);
    expect(screen.getByText(/Notice version: draft-1 \(draft\)/)).toBeTruthy();
  });
});
