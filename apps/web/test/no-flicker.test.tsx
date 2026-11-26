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
});
