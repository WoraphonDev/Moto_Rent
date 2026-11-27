// หน้าจอไม่กระพริบ/ไม่กระโดด (เจ้าของสั่งตรวจ 26 พ.ย. 2569)
// · useLoad จำข้อมูลล่าสุดต่อผู้ใช้ → กลับมาหน้าเดิมเห็นทันที · เปลี่ยนคน/ออก = ล้าง (เครื่องหน้าร้านใช้ร่วมกัน)
// · แถบยืนยันอีเมลมากับ me → แสดงพร้อมหน้าแรก ไม่โผล่ทีหลัง
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const ui = await import('../src/components/ui');
const { AccountBanners } = await import('../src/components/account-banners');

function Probe({ k }: { k?: string }) {
  const r = ui.useLoad<string>(() => get('/x').then((x: { data: string }) => x.data), [], k);
  return <p>{r.data ?? 'กำลังโหลด'}</p>;
}

beforeEach(() => {
  get.mockReset();
  ui.clearPageCache();
});
afterEach(cleanup);

describe('useLoad จำข้อมูลล่าสุด', () => {
  it('เปิดหน้าเดิมอีกครั้ง = เห็นข้อมูลเดิมทันที (ไม่ผ่าน "กำลังโหลด") แล้วอัปเดตเป็นของใหม่', async () => {
    ui.setPageCacheOwner('u1:o1:owner:');
    get.mockResolvedValueOnce({ data: 'รอบแรก' });
    const a = render(<Probe k="x" />);
    expect(screen.getByText('กำลังโหลด')).toBeTruthy();
    await screen.findByText('รอบแรก');
    a.unmount();

    let release: (v: unknown) => void = () => {};
    get.mockImplementationOnce(() => new Promise((r) => (release = r)));
    render(<Probe k="x" />);
    expect(screen.getByText('รอบแรก')).toBeTruthy();
    expect(screen.queryByText('กำลังโหลด')).toBeNull();
    await act(async () => release({ data: 'รอบสอง' }));
    expect(screen.getByText('รอบสอง')).toBeTruthy();
  });

  it('คนอื่นเข้าเครื่องเดียวกัน / ออกจากระบบ = ไม่เห็นข้อมูลของคนก่อน · ไม่ใส่ key = ไม่จำ', async () => {
    ui.setPageCacheOwner('u1:o1:owner:');
    get.mockResolvedValue({ data: 'ของเจ้าของ' });
    const a = render(<Probe k="x" />);
    await screen.findByText('ของเจ้าของ');
    a.unmount();

    ui.setPageCacheOwner('u2:o1:staff:');
    get.mockImplementation(() => new Promise(() => {}));
    const b = render(<Probe k="x" />);
    expect(screen.getByText('กำลังโหลด')).toBeTruthy();
    b.unmount();

    ui.setPageCacheOwner('u1:o1:owner:');
    ui.clearPageCache();
    const c = render(<Probe k="x" />);
    expect(screen.getByText('กำลังโหลด')).toBeTruthy();
    c.unmount();

    render(<Probe />);
    expect(screen.getByText('กำลังโหลด')).toBeTruthy();
  });
});

describe('ของที่จำไว้ต้องไม่เก่า/ไม่ข้ามคน', () => {
  it('บันทึกข้อมูลที่ใดก็ตาม (DATA_CHANGED) = ล้างของที่จำไว้ · เปิดหน้าใหม่ต้องรอของจริง', async () => {
    ui.setPageCacheOwner('u1:o1:owner:');
    get.mockResolvedValueOnce({ data: 'ก่อนบันทึก' });
    const a = render(<Probe k="x" />);
    await screen.findByText('ก่อนบันทึก');
    a.unmount();
    window.dispatchEvent(new Event('rental:data-changed'));
    get.mockImplementation(() => new Promise(() => {}));
    render(<Probe k="x" />);
    expect(screen.getByText('กำลังโหลด')).toBeTruthy();
  });

  it('คำตอบที่มาหลังเปลี่ยนคน ไม่ถูกเก็บไว้ใต้ชื่อคนใหม่', () => {
    ui.setPageCacheOwner('u1:o1:owner:');
    const owner = ui.pageCacheOwner();
    ui.setPageCacheOwner('u2:o1:staff:');
    ui.putCached('x', 'ของคนเก่า', owner);
    expect(ui.getCached('x')).toBeNull();
    ui.putCached('x', 'ของคนนี้');
    expect(ui.getCached('x')).toBe('ของคนนี้');
  });
});

describe('useReady: รอข้อมูลหลักแต่ไม่ค้างทั้งหน้า', () => {
  function R({ ok }: { ok: boolean }) {
    return <p>{ui.useReady(ok, 800) ? 'แสดงหน้า' : 'skeleton'}</p>;
  }
  it('ข้อมูลมา = แสดงทันที · คำขอค้าง = แสดงหน้าเองหลัง 0.8 วิ', async () => {
    vi.useFakeTimers();
    const { rerender } = render(<R ok={false} />);
    expect(screen.getByText('skeleton')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(799);
    });
    expect(screen.getByText('skeleton')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(2);
    });
    expect(screen.getByText('แสดงหน้า')).toBeTruthy();
    vi.useRealTimers();
    cleanup();
    render(<R ok={true} />);
    expect(screen.getByText('แสดงหน้า')).toBeTruthy();
    rerender;
  });
});

describe('แถบบัญชีเจ้าของมากับ me', () => {
  it('ยังไม่ยืนยันอีเมล → แถบขึ้นทันทีตั้งแต่ render แรก (ไม่รอคำตอบ API)', () => {
    get.mockImplementation(() => new Promise(() => {}));
    render(<AccountBanners initial={{ emailVerified: false, recoveryPending: null }} />);
    expect(screen.getByText('ยังไม่ได้ยืนยันอีเมล')).toBeTruthy();
  });
  it('ยืนยันแล้ว → ไม่มีแถบ', () => {
    get.mockImplementation(() => new Promise(() => {}));
    render(<AccountBanners initial={{ emailVerified: true, recoveryPending: null }} />);
    expect(screen.queryByText('ยังไม่ได้ยืนยันอีเมล')).toBeNull();
  });
  it('เซิร์ฟเวอร์ยังไม่มีบัญชีส่งอีเมล → ไม่ชวนยืนยันอีเมล (กดแล้วจะส่งไม่สำเร็จ)', () => {
    get.mockImplementation(() => new Promise(() => {}));
    render(<AccountBanners initial={{ emailVerified: false, mailEnabled: false, recoveryPending: null }} />);
    expect(screen.queryByText('ยังไม่ได้ยืนยันอีเมล')).toBeNull();
  });
});
