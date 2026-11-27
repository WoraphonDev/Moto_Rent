// ADR 0003 · กล่องแชตรวม: ลูกค้าต่างชาติ พนักงานพิมพ์ไทย ระบบร่างอังกฤษ พนักงานเลือกส่งไทย/อังกฤษเอง
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
let search = 'c=c1';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(search), usePathname: () => '/inbox' }));
vi.mock('@/components/shell', () => ({ useMe: () => ({ me: { role: 'staff', user: { id: 'u1', displayName: 'เจ' } } }) }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(), patch: (...a: unknown[]) => patch(...a), delete: vi.fn() } }));
const uploadForm = vi.fn();
vi.mock('@/lib/api-p1', async (orig) => ({ ...(await orig<object>()), resizeImage: async (f: File) => new Blob([f.name], { type: 'image/jpeg' }), uploadForm: (...a: unknown[]) => uploadForm(...a) }));
const { default: InboxPage } = await import('../src/app/(app)/inbox/page');

const summary = { unread: 1, waiting: 1, channels: { line: 'active' }, line: { used: 10, quota: 300, level: 'ok', month: '2026-11' }, translate: { available: true, configured: true, used: 0, cap: 100000, level: 'ok' } };
const row = { id: 'c1', provider: 'line', displayName: 'Emma Larsen', status: 'open', unread: 1, lastMessageAt: '2026-11-27T03:00:00Z', lastInboundAt: '2026-11-27T03:00:00Z', preview: 'Is a scooter available?', lastDirection: 'in', customer: null, rental: null, assignedTo: null, disputeOpen: false, langOverride: null };
const detail = (foreign: boolean, autoIncoming = false) => ({
  conversation: { id: 'c1', provider: 'line', displayName: 'Emma Larsen', status: 'open', unread: 0, langOverride: null, foreign, disputeOpen: false, disputeClosedAt: null, assignedTo: null, lastInboundAt: '2026-11-27T03:00:00Z', freeReplyUntil: null, messengerWindowUntil: null, canSend: true, customer: null, rental: null },
  channel: { status: 'active', displayName: 'OA', lastError: null },
  translate: { available: true, autoIncoming },
  messages: [{ id: 'm1', direction: 'in', kind: 'text', body: 'Is a scooter available tomorrow?', hasContent: false, lang: null, originalText: null, translatedText: null, sentBy: null, via: null, status: 'received', errorCode: null, createdAt: '2026-11-27T03:00:00Z' }],
  hasMore: false,
});

function mockApi(foreign: boolean, autoIncoming = false) {
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/v1/chat/summary')) return { data: summary };
    if (url.startsWith('/v1/chat/conversations?')) return { data: { rows: [row], nextBefore: null } };
    if (url === '/v1/chat/conversations/c1') return { data: detail(foreign, autoIncoming) };
    if (url === '/v1/chat/conversations/c1/quick')
      return {
        data: foreign
          ? { lang: 'en', items: [{ key: 'location', label: 'ตำแหน่งร้าน', text: 'ร้านเกาะเต่า location\nhttps://maps.app.goo.gl/x' }] }
          : { lang: 'th', items: [{ key: 'prices', label: 'รถว่าง + ราคา', text: 'รถที่ว่างตอนนี้\n• Click ฿250/วัน' }] },
      };
    throw new Error(`unexpected ${url}`);
  });
  post.mockImplementation(async (url: string, body: { text?: string }) => {
    if (url === '/v1/chat/translate/draft') return { data: { translated: `EN(${body.text})`, defaultSend: 'en', reason: null } };
    if (url === '/v1/chat/messages/m1/translate') return { data: { id: 'm1', translatedText: 'มีสกู๊ตเตอร์ว่างพรุ่งนี้ไหม' } };
    if (url.endsWith('/messages')) return { data: { id: 'o1', status: 'sent', direction: 'out' } };
    return { data: {} };
  });
}

beforeEach(() => {
  search = 'c=c1';
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const box = () => screen.getByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' });
const sendCalls = () => post.mock.calls.filter(([u]) => String(u).endsWith('/messages'));

describe('กล่องแชต · ลูกค้าต่างชาติ', () => {
  it('พิมพ์ไทย → ระบบร่างอังกฤษให้ → ปุ่มตั้งต้น "ส่งอังกฤษ" ส่งคำแปลพร้อมข้อความไทยที่พิมพ์', async () => {
    mockApi(true);
    render(<InboxPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' }), { target: { value: 'ว่างครับ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(await screen.findByText('EN(ว่างครับ)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ส่งอังกฤษ', pressed: true })).toBeTruthy();
    const submit = screen.getAllByRole('button', { name: 'ส่งอังกฤษ' }).find((b) => b.getAttribute('type') === 'submit')!;
    fireEvent.click(submit);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ text: 'EN(ว่างครับ)', lang: 'en', originalText: 'ว่างครับ' });
  });

  it('เลือก "ส่งไทย" = ส่งตามที่พิมพ์ ไม่แปล', async () => {
    mockApi(true);
    render(<InboxPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' }), { target: { value: 'ว่างครับ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งไทย', pressed: false }));
    expect(screen.getByText('ลูกค้าจะได้รับภาษาไทยตามที่พิมพ์ · ไม่แปล')).toBeTruthy();
    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ text: 'ว่างครับ', lang: 'th' });
    expect((sendCalls()[0]![1] as { originalText?: string }).originalText).toBeUndefined();
  });

  it('แก้คำแปลก่อนส่งได้', async () => {
    mockApi(true);
    render(<InboxPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' }), { target: { value: 'ว่างครับ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'แก้คำแปล' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'แก้คำแปลภาษาอังกฤษ' }), { target: { value: 'Yes, it is available.' } });
    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ text: 'Yes, it is available.', lang: 'en', originalText: 'ว่างครับ' });
  });

  it('ปุ่ม "แปล" ใต้ข้อความลูกค้า แสดงคำแปลไทย', async () => {
    mockApi(true);
    render(<InboxPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'แปล' }));
    expect(await screen.findByText('มีสกู๊ตเตอร์ว่างพรุ่งนี้ไหม')).toBeTruthy();
  });
});

describe('กล่องแชต · แปลอัตโนมัติ (ค่าตั้งต้นของร้าน)', () => {
  it('เปิดแชตลูกค้าต่างชาติ = แปลเป็นไทยให้เลย ไม่ต้องกดทีละข้อความ · ปิดสวิตช์ = ซ่อนคำแปล', async () => {
    mockApi(true, true);
    render(<InboxPage />);
    expect(await screen.findByText('มีสกู๊ตเตอร์ว่างพรุ่งนี้ไหม')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'แปลเป็นไทย' }));
    expect(screen.queryByText('มีสกู๊ตเตอร์ว่างพรุ่งนี้ไหม')).toBeNull();
  });

  it('รายการ: แชตที่รอตอบมีป้าย "รอ … นาที" · แท็บตั้งต้น = ยังไม่ตอบ', async () => {
    mockApi(false);
    render(<InboxPage />);
    expect(await screen.findByRole('button', { name: 'ยังไม่ตอบ', pressed: true })).toBeTruthy();
    expect(get.mock.calls.some(([u]) => String(u).startsWith('/v1/chat/conversations?filter=waiting'))).toBe(true);
    expect(screen.getAllByText(/^รอ \d+ (นาที|ชม\.|วัน)$/).length).toBeGreaterThan(0);
  });
});

describe('กล่องแชต · ลูกค้าไทย', () => {
  it('ไม่ร่างอังกฤษ · ไม่มีปุ่มเลือกภาษา · ส่งไทย', async () => {
    mockApi(false);
    render(<InboxPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' }), { target: { value: 'ว่างครับ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(post.mock.calls.some(([u]) => u === '/v1/chat/translate/draft')).toBe(false);
    expect(screen.queryByRole('group', { name: 'ภาษาที่จะส่ง' })).toBeNull();
    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ text: 'ว่างครับ', lang: 'th' });
  });

  it('แถบ LINE บอกโควตาที่เหลือ', async () => {
    mockApi(false);
    render(<InboxPage />);
    expect(await screen.findByText('LINE: ส่งจากที่นี่ใช้โควตา 1 · ใช้ไป 10/300 เดือนนี้ (เหลือ 290)')).toBeTruthy();
  });
});

// เจ้าของ 27 พ.ย.: ร้านใช้ช่องทางไหนก็แสดงแค่ช่องทางนั้น · ยังไม่เชื่อมเลย = การ์ดเดียว
describe('กล่องแชต · แสดงเฉพาะช่องทางที่ร้านใช้', () => {
  // ไม่ได้เปิดแชตไหน (?c= ว่าง) หน้าเช็กขนาดจอก่อนเปิดแชตแรก · jsdom ไม่มี matchMedia
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  });
  it('เชื่อม LINE อย่างเดียว → ไม่มีป้าย L/M ทุกแชต · มีแถบโควตา LINE', async () => {
    search = '';
    mockApi(false);
    const { container } = render(<InboxPage />);
    expect(await screen.findByText('Emma Larsen')).toBeTruthy();
    expect(container.querySelector('[data-p]')).toBeNull();
    expect(screen.getByText(/LINE ใช้ไป 10\/300/)).toBeTruthy();
  });

  it('เชื่อมทั้ง LINE และ Messenger → มีป้ายบอกช่องทาง', async () => {
    search = '';
    mockApi(false);
    const both = { ...summary, channels: { line: 'active', messenger: 'active' } };
    const base = get.getMockImplementation()!;
    get.mockImplementation(async (url: string) => (url.startsWith('/v1/chat/summary') ? { data: both } : base(url)));
    const { container } = render(<InboxPage />);
    await screen.findByText('Emma Larsen');
    await waitFor(() => expect(container.querySelector('[data-p="line"]')).toBeTruthy());
  });

  it('ยังไม่เชื่อมช่องทางไหน → การ์ดเดียว ไม่มีช่องค้นหา/แท็บ', async () => {
    search = '';
    mockApi(false);
    const none = { ...summary, channels: {} };
    const base = get.getMockImplementation()!;
    get.mockImplementation(async (url: string) => (url.startsWith('/v1/chat/summary') ? { data: none } : base(url)));
    render(<InboxPage />);
    expect(await screen.findByText(/ยังไม่ได้เชื่อมช่องทาง/)).toBeTruthy();
    expect(screen.queryByRole('searchbox', { name: 'ค้นชื่อลูกค้า' })).toBeNull();
    expect(screen.getByText(/ให้เจ้าของร้านเชื่อมที่/)).toBeTruthy();
  });
});

describe('กล่องแชต · ปุ่มด่วน', () => {
  it('ลูกค้าต่างชาติ: กด "ตำแหน่งร้าน" = เติมข้อความอังกฤษ ส่งตามนั้น ไม่ร่างแปลซ้ำ (ชื่อร้านไทยปนได้)', async () => {
    mockApi(true);
    render(<InboxPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ตำแหน่งร้าน' }));
    expect((box() as HTMLTextAreaElement).value).toBe('ร้านเกาะเต่า location\nhttps://maps.app.goo.gl/x');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(post.mock.calls.some(([u]) => u === '/v1/chat/translate/draft')).toBe(false);
    expect(screen.queryByRole('group', { name: 'ภาษาที่จะส่ง' })).toBeNull();
    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ text: 'ร้านเกาะเต่า location\nhttps://maps.app.goo.gl/x', lang: 'en' });
  });

  it('ลูกค้าไทย: เติมต่อท้ายข้อความที่พิมพ์ไว้ · ส่งไทย', async () => {
    mockApi(false);
    render(<InboxPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'พิมพ์ข้อความตอบลูกค้า' }), { target: { value: 'สวัสดีครับ' } });
    fireEvent.click(await screen.findByRole('button', { name: 'รถว่าง + ราคา' }));
    expect((box() as HTMLTextAreaElement).value).toBe('สวัสดีครับ\n\nรถที่ว่างตอนนี้\n• Click ฿250/วัน');
    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    expect(sendCalls()[0]![1]).toMatchObject({ lang: 'th' });
  });
});

describe('กล่องแชต · ส่งรูป', () => {
  it('เลือกรูป = ย่อแล้วส่งไปที่ /images พร้อม clientId · ส่งไม่สำเร็จ = แจ้ง', async () => {
    mockApi(true);
    uploadForm.mockReset();
    uploadForm.mockResolvedValueOnce({ id: 'img1', status: 'sent', direction: 'out', kind: 'image' });
    render(<InboxPage />);
    const input = (await screen.findByLabelText('เลือกรูปที่จะส่ง')) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'bike.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(uploadForm).toHaveBeenCalledTimes(1));
    const [path, form] = uploadForm.mock.calls[0]! as [string, FormData];
    expect(path).toBe('/v1/chat/conversations/c1/images');
    expect(form.get('clientId')).toMatch(/^[0-9a-f-]{36}$/);
    expect(form.get('file')).toBeInstanceOf(Blob);
    uploadForm.mockResolvedValueOnce({ id: 'img2', status: 'failed', errorCode: 'line_quota_full', direction: 'out', kind: 'image' });
    fireEvent.change(input, { target: { files: [new File(['y'], 'b2.jpg', { type: 'image/jpeg' })] } });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
