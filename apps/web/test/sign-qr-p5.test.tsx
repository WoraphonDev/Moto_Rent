// ช่วง 5: หน้าเซ็นสัญญาทีละ 3 ขั้น EN/ไทย · หน้า QR ติดรถ 5 ช่องทางเรียงตามภาษาเครื่อง
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('next/navigation', () => ({ useParams: () => ({ rentalId: 'r1' }), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
const { default: SignPage } = await import('../src/app/sign/[rentalId]/page');
const { channels } = await import('../src/app/q/[token]/channels');

const rental = (kind: string) => ({
  id: 'r1', status: 'active', startAt: '2026-11-25T03:00:00.000Z', dueAt: '2026-11-27T03:00:00.000Z', returnedAt: null, signedAt: null, signerName: null,
  customer: { id: 'c1', fullName: 'สมชาย ใจดี', hotelRoom: null, phone: null, checkoutDate: null, kind },
  items: [{ id: 'i1', assetId: 'a1', code: 'C04', variantId: null, label: 'Click C04', publicLabel: 'Honda Click C04', quantity: 1, pricePerDay: 25_000, releasedAt: null, model: 'Click 125', color: 'ขาว', plate: 'กข 12', marks: 'รอยขีดบังโคลนหลัง' }],
  paymentMode: 'at_checkout', depositMethod: 'cash', deposit: 100_000, drawerSlot: null, total: 50_000,
  stayName: 'Mango Bay', stayRoom: '112', stayCheckoutDate: '2026-11-27', payLaterReasonLabel: 'แขกที่พักคู่ค้า',
});
const me = { org: { name: 'ร้านทดลอง' }, settings: { lateGraceMinutes: 30, lateHalfDayUntilMinutes: 240, contactLine: '@kohtao', contactPhone: '+66812345678', contactWhatsapp: null } };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

function setup(kind: string) {
  get.mockImplementation(async (u: string) => {
    if (u === '/v1/rentals/r1') return { data: rental(kind) };
    if (u === '/v1/auth/me') return { data: me };
    if (u.startsWith('/v1/media')) return { data: [{ id: 'm1', kind: 'vehicle_photo', stage: 'checkout', slot: 'front' }] };
    throw new Error(u);
  });
}

describe('หน้าเซ็นสัญญา 3 ขั้น', () => {
  it('คนไทยเปิดเป็นภาษาไทย · ขั้น 1: เวลาคืน + กฎคืนช้าเป็นตัวเลข + ที่พัก + จ่ายภายหลัง + มัดจำ + จุดสังเกต + ช่องทางติดต่อ', async () => {
    setup('thai');
    render(<SignPage />);
    expect(await screen.findByText('คืนรถภายใน')).toBeTruthy();
    expect(screen.getByText(/คืนช้าไม่เกิน 30 นาที ไม่คิด · ไม่เกิน 4 ชม. คิดครึ่งวัน \(฿125\) · เกินกว่านั้นคิดเต็มวัน \(฿250\)/)).toBeTruthy();
    expect(screen.getByText(/Mango Bay · ห้อง 112 · เช็คเอาท์/)).toBeTruthy();
    expect(screen.getByText(/จ่ายภายหลัง · ก่อนเช็คเอาท์/)).toBeTruthy();
    // ผู้ตรวจช่วง 5: เหตุผลจ่ายภายหลัง (พนักงานพิมพ์เองได้) ไม่แสดงให้ลูกค้า
    expect(screen.queryByText(/แขกที่พักคู่ค้า/)).toBeNull();
    expect(screen.getByText('เงินสด ฿1,000')).toBeTruthy();
    expect(screen.getByText(/จุดสังเกตเดิม: C04 รอยขีดบังโคลนหลัง/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'LINE' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'โทร' })).toBeTruthy();
  });

  it('มัดจำพาสปอร์ตไม่บอกช่องในลิ้นชัก (ข้อมูลภายในร้าน)', async () => {
    get.mockImplementation(async (u: string) => {
      if (u === '/v1/rentals/r1') return { data: { ...rental('thai'), depositMethod: 'passport', drawerSlot: 'A3' } };
      if (u === '/v1/auth/me') return { data: me };
      return { data: [] };
    });
    render(<SignPage />);
    expect(await screen.findByText('พาสปอร์ต · ร้านเก็บไว้ให้')).toBeTruthy();
    expect(screen.queryByText(/A3/)).toBeNull();
    // ไม่มีรูปตอนปล่อยก็ยังเห็นจุดสังเกตเดิม
    expect(screen.getByText(/จุดสังเกตเดิม: C04/)).toBeTruthy();
  });

  it('สลับเป็น EN · ขั้น 2 ต้องติ๊กครบก่อนไปขั้น 3', async () => {
    setup('foreign');
    render(<SignPage />);
    expect(await screen.findByText('Return by')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ไทย' }));
    expect(screen.getByText('คืนรถภายใน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(screen.getByRole('heading', { name: 'Sign' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Sign & confirm' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('หน้า QR ติดรถ', () => {
  const info = { shopName: 'ร้าน', shopSlug: 'r', code: 'C04', typeId: 't', typePublicName: 'Honda Click', contactWhatsapp: '+66 81 234 5678', contactPhone: '+66812345678', contactLine: '@kohtao', contactMessenger: 'kohtao', contactInstagram: 'kohtao', bookingEnabled: false, hasCover: false };
  it('ไทย = LINE ก่อน · อังกฤษ = WhatsApp ก่อน · ข้อความมีรหัสรถ · ช่องที่ไม่ใส่ไม่แสดง', () => {
    expect(channels(info, 'th').map((c) => c.key)).toEqual(['line', 'wa', 'tel', 'msg', 'ig']);
    expect(channels(info, 'en').map((c) => c.key)).toEqual(['wa', 'line', 'tel', 'msg', 'ig']);
    expect(decodeURIComponent(channels(info, 'th')[1]!.href)).toContain('เรื่องรถ C04');
    expect(channels(info, 'en')[1]!.href).toContain('oaMessage');
    expect(channels({ ...info, contactLine: null, contactMessenger: null, contactInstagram: null }, 'th').map((c) => c.key)).toEqual(['wa', 'tel']);
    // ไม่มีรหัสรถ (สัญญามีแต่อุปกรณ์) = ไม่ใส่ข้อความเปิด · LINE OA เปิดหน้าบัญชี
    const noCode = channels({ ...info, code: '' }, 'th');
    expect(noCode.find((c) => c.key === 'wa')!.href).toBe('https://wa.me/66812345678');
    expect(noCode.find((c) => c.key === 'line')!.href).toBe('https://line.me/R/ti/p/%40kohtao');
    expect(noCode.every((c) => !c.prefilled)).toBe(true);
  });
});
