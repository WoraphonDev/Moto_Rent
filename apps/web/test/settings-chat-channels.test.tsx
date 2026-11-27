// เจ้าของ 27 พ.ย.: ร้านเลือกใช้แค่ LINE → หน้าช่องทางแชตแสดงแค่ LINE · ช่องทางอื่นเหลือปุ่ม "+ เพิ่ม"
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/settings/chat' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'owner', user: { id: 'u1', displayName: 'เจ' } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
const { default: ChatSettingsPage } = await import('../src/app/(app)/settings/chat/page');

const settings = { translateEnabled: true, autoTranslateIncoming: false, translateMonthlyCap: 100000, lineMonthlyQuota: 300, lineQuotaWarn: true, autoReplyEnabled: false, autoReplyText: '', translatorConfigured: false };
const line = { provider: 'line', status: 'active', displayName: 'ร้านทดสอบ OA', externalId: 'U1', secretLast4: 'ab12', tokenLast4: 'cd34', webhookUrl: 'https://x/webhook', verifyToken: null, lastEventAt: null, lastError: null, updatedAt: '2026-11-27T03:00:00Z' };

function mock(rows: unknown[]) {
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/chat/connections') return { data: { rows } };
    if (url === '/v1/chat/settings') return { data: settings };
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  get.mockReset();
});
afterEach(cleanup);

describe('ช่องทางแชต · แสดงเฉพาะช่องทางที่ร้านใช้', () => {
  it('เชื่อม LINE อย่างเดียว → เห็นแค่ LINE · Messenger/WhatsApp ไม่ขึ้น เหลือปุ่ม "+ Messenger"', async () => {
    mock([line]);
    render(<ChatSettingsPage />);
    expect(await screen.findByText(/แชตจาก LINE ของร้าน/)).toBeTruthy();
    expect(screen.queryByText('Facebook Messenger')).toBeNull();
    expect(screen.queryByText(/WhatsApp ยังไม่เปิด/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Messenger' }));
    expect(screen.getByText(/App secret/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Messenger' })).toBeNull();
  });

  it('ยังไม่เชื่อมเลย → แสดงทุกช่องทางให้เลือก (แถวหุบ) ไม่มีปุ่ม "+ เพิ่ม"', async () => {
    mock([]);
    render(<ChatSettingsPage />);
    expect(await screen.findByText(/เลือกเฉพาะช่องทางที่ร้านใช้/)).toBeTruthy();
    expect(screen.getAllByText(/ยังไม่ได้ใช้ · กดเพื่อเชื่อม/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^\+ / })).toBeNull();
  });
});
