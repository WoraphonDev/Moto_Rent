// UI ใหม่ ช่วง 1: เปลือกแอป (เมนูไอคอน · เมนูชื่อ · ปุ่มล่าง 5 ปุ่ม) · ตั้งค่ารวมปุ่มเดียว · ป้ายรถ 3 ทรง · popup รถ
// สิทธิ์เห็นเมนูต้องเท่าเดิมทุกข้อ (ไม่เพิ่มสิทธิ์ผู้จัดการ/พนักงาน)
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
let pathname = '/';
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }), usePathname: () => pathname }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn().mockResolvedValue({ data: {} }), patch: vi.fn() } }));

const { Shell } = await import('../src/components/shell');
const { settingsFor, isActivePath, navFor } = await import('../src/lib/nav');
const { colorSwatch, vehicleLabel } = await import('../src/lib/vehicle');
const { VehicleRow, VehicleTile, VehicleCode } = await import('../src/components/vehicle-chip');

const meOf = (role: 'owner' | 'manager' | 'staff') => ({
  user: { id: 'u1', displayName: 'นิด', username: 'nid' },
  org: { id: 'o1', name: 'ร้านตัวอย่าง' },
  role,
  settings: { idleLockMinutes: 15 },
});

function mockApi(role: 'owner' | 'manager' | 'staff') {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/auth/me') return { data: meOf(role) };
    if (url === '/v1/auth/email') return { data: { verified: true, email: 'a@b.c' } };
    if (url === '/v1/auth/recovery-pending') return { data: { pending: null } };
    if (url.startsWith('/v1/notifications')) return { data: { unread: 0, rows: [] } };
    return { data: {} };
  });
}

beforeEach(() => {
  get.mockReset();
  replace.mockReset();
  pathname = '/';
});
afterEach(cleanup);

const railNames = () =>
  within(screen.getByRole('navigation', { name: 'เมนูหลัก' }))
    .getAllByRole('link')
    .map((a) => a.getAttribute('aria-label') ?? a.textContent);

describe('เปลือกแอป · เมนูไอคอนตามสิทธิ์', () => {
  it('เจ้าของ: ครบทุกเมนู + ภาพรวมร้าน + ตั้งค่าปุ่มเดียว · ไม่มีหน้าตั้งค่าแยกในเมนูหลัก', async () => {
    mockApi('owner');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    expect(railNames()).toEqual([
      'หน้าหลัก',
      'ภาพรวมร้าน',
      'ปล่อยเช่า',
      'สัญญา / รับคืน',
      'บิล',
      'ลูกค้า',
      'แชตลูกค้า',
      'รถและของ',
      'นับรถเช้า/เย็น',
      'ซ่อมบำรุง',
      'ปิดยอดเงินสด',
      'รายงาน',
      'ประวัติการใช้งาน',
      'ตั้งค่า',
    ]);
    expect(screen.queryByText('ตาเจ้าของร้าน')).toBeNull();
    expect(screen.queryByRole('link', { name: 'กฎและข้อมูลร้าน' })).toBeNull();
  });

  it('ผู้จัดการ: เห็นภาพรวม/รายงาน/ประวัติ/ตั้งค่า เท่าเดิม', async () => {
    mockApi('manager');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    const names = railNames();
    expect(names).toContain('ภาพรวมร้าน');
    expect(names).toContain('รายงาน');
    expect(names).toContain('ตั้งค่า');
  });

  it('พนักงาน: ไม่เห็นภาพรวม รายงาน ประวัติ และไม่มีปุ่มตั้งค่า', async () => {
    mockApi('staff');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    const names = railNames();
    for (const hidden of ['ภาพรวมร้าน', 'รายงาน', 'ประวัติการใช้งาน', 'ตั้งค่า']) expect(names).not.toContain(hidden);
    expect(names).toContain('ปล่อยเช่า');
  });

  it('ล็อกจอ/ออก ย้ายเข้าเมนูชื่อ · มีขอความช่วยเหลือ · แถบบนไม่มีปุ่มล็อกจอแล้ว', async () => {
    const u = userEvent.setup();
    mockApi('staff');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    expect(screen.queryByRole('button', { name: 'ล็อกจอ' })).toBeNull();
    const btn = screen.getByRole('button', { name: /นิด · พนักงาน · เมนูผู้ใช้/ });
    await u.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const menu = document.getElementById(btn.getAttribute('aria-controls')!)!;
    expect(within(menu).getByRole('link', { name: 'ขอความช่วยเหลือ' }).getAttribute('href')).toBe('/help');
    expect(within(menu).getByRole('button', { name: 'ล็อกจอ' })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: 'ออกจากระบบ' })).toBeTruthy();
    await u.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'ล็อกจอ' })).toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('มือถือ: ปุ่มล่าง 5 ปุ่ม หน้าหลัก · ปล่อยเช่า · รถ · บิล · เมนู', async () => {
    mockApi('staff');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    const bottom = screen.getByRole('navigation', { name: 'เมนูหลัก (มือถือ)' });
    expect(within(bottom).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['หน้าหลัก', '/'],
      ['ปล่อยเช่า', '/checkout'],
      ['รถ', '/fleet'],
      ['บิล', '/bills'],
      ['เมนู', '/more'],
    ]);
  });

  it('หน้าย่อยตั้งค่า → ปุ่มตั้งค่าในเมนูหลักติดสถานะ "อยู่"', async () => {
    pathname = '/settings/staff';
    mockApi('owner');
    render(<Shell>เนื้อหา</Shell>);
    await screen.findByText('เนื้อหา');
    const nav = screen.getByRole('navigation', { name: 'เมนูหลัก' });
    expect(within(nav).getByRole('link', { name: 'ตั้งค่า' }).getAttribute('aria-current')).toBe('page');
  });
});

describe('สิทธิ์ของหน้าตั้งค่า เท่าเดิม', () => {
  it('เจ้าของเห็นทุกหน้า · ผู้จัดการไม่เห็นข้อมูลร้านและกฎ/บัญชีของฉัน · พนักงานไม่เห็นเลย', () => {
    // ร้านที่เปิดหน้าจองออนไลน์ = มีโปสเตอร์ QR ในกลุ่ม "คุยกับลูกค้า" · ปิด = ไม่แสดง (ไม่มีกลุ่ม "ยังไม่เปิด" แล้ว)
    expect(settingsFor('owner', { booking: true }).map((s) => s.href)).toEqual([
      '/settings/shop',
      '/settings/rules',
      '/settings/pay-later',
      '/settings/reasons',
      '/settings/drawer-slots',
      '/settings/stays',
      '/settings/risk',
      '/settings/assets',
      '/settings/staff',
      '/settings/account',
      '/settings/chat',
      '/settings/messages',
      '/settings/poster',
      '/settings/notifications',
      '/settings/security',
      '/settings/billing',
    ]);
    expect(settingsFor('owner').map((s) => s.href)).not.toContain('/settings/poster');
    // ผู้จัดการ = ตาม mock settings: ประเภทและราคา · พนักงานและเครื่อง · ข้อความ WhatsApp · การแจ้งเตือน · ค่าบริการระบบ
    expect(settingsFor('manager').map((s) => s.href)).toEqual(['/settings/assets', '/settings/staff', '/settings/messages', '/settings/notifications', '/settings/billing']);
    expect(settingsFor('staff')).toEqual([]);
  });

  it('เมนูหลักของพนักงานไม่มีหน้าของเจ้าของ/ผู้จัดการ', () => {
    expect(navFor('staff').map((n) => n.href)).not.toEqual(expect.arrayContaining(['/owner']));
    expect(navFor('staff').some((n) => ['/owner', '/reports', '/audit'].includes(n.href))).toBe(false);
  });

  it('เมนูที่อยู่: /fleet ไม่ติดตอนอยู่ /fleet-count · หน้าลูกติด', () => {
    expect(isActivePath('/fleet-count', '/fleet')).toBe(false);
    expect(isActivePath('/fleet/stickers', '/fleet')).toBe(true);
    expect(isActivePath('/rentals', '/')).toBe(false);
    expect(isActivePath('/', '/')).toBe(true);
  });
});

describe('ป้ายรถ 3 ทรง', () => {
  const v = { id: 'a3', code: 'C03', typeName: 'Honda Click', model: 'Click 125', color: 'ขาว', plate: 'กข 4211', coverMediaId: null };

  it('จุดสีจากชื่อสีไทย/อังกฤษ · สีที่ไม่รู้จักไม่เดา', () => {
    expect(colorSwatch('ขาว')).toBe('#ffffff');
    expect(colorSwatch('Matte Black')).toBe('#2a2a2a');
    expect(colorSwatch('น้ำเงินเข้ม')).toBe('#2a4f8f');
    expect(colorSwatch('ลายพราง')).toBeNull();
    expect(colorSwatch(null)).toBeNull();
    expect(vehicleLabel(v)).toBe('C03 Click 125 สีขาว ทะเบียน กข 4211');
  });

  it('แถว: บรรทัดบน = เรื่องของหน้า · บรรทัดล่าง = รหัส รุ่น สี ทะเบียน · แตะรูปเปิด popup', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    render(<VehicleRow v={v} title="Lukas Becker · ห้อง 112" onOpen={onOpen} />);
    expect(screen.getByText('Lukas Becker · ห้อง 112')).toBeTruthy();
    expect(screen.getByText('C03')).toBeTruthy();
    expect(screen.getByText('กข 4211')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'ดูรถ C03 Click 125 สีขาว ทะเบียน กข 4211' }));
    expect(onOpen).toHaveBeenCalledWith('a3');
  });

  it('ไทล์ที่มีงานของหน้า: แตะไทล์ = งาน · i = popup', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    const onClick = vi.fn();
    render(<VehicleTile v={v} label="คืน 12:30" state="rented" onOpen={onOpen} onClick={onClick} />);
    await u.click(screen.getByRole('button', { name: /^C03 Click 125/ }));
    expect(onClick).toHaveBeenCalledWith('a3');
    expect(onOpen).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'ดูรถ C03' }));
    expect(onOpen).toHaveBeenCalledWith('a3');
  });

  it('ไทล์ที่ไม่มีงานอื่น: แตะไทล์เปิด popup · ไม่มีปุ่ม i ซ้ำ', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    render(<VehicleTile v={v} onOpen={onOpen} />);
    expect(screen.queryByRole('button', { name: 'ดูรถ C03' })).toBeNull();
    await u.click(screen.getByRole('button', { name: /^C03 Click 125/ }));
    expect(onOpen).toHaveBeenCalledWith('a3');
  });

  it('รหัสในข้อความ: แตะเปิด popup', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <p>
        ค่าเช่า <VehicleCode v={v} onOpen={onOpen} /> Scoopy
      </p>,
    );
    await u.click(screen.getByRole('button', { name: 'ดูรถ C03' }));
    expect(onOpen).toHaveBeenCalledWith('a3');
  });
});
