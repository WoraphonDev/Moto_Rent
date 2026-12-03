// ร้านเปิดใช้เอง ส่วนที่ 4 (mock อนุมัติ 2026-12-03): บทความช่วยเหลือ · ค้นในเครื่อง · ปุ่ม ? · ส่งเรื่องอยู่ล่างสุด
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELP_ARTICLES } from '../src/lib/help/articles';
import { articlesFor, hasQuery, searchHelp } from '../src/lib/help/search';
import { HELP_GROUPS, type HelpScreen } from '../src/lib/help/types';

const get = vi.fn();
let slug = 'extend';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useParams: () => ({ slug }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/help' }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() } }));
const { default: HelpPage } = await import('../src/app/(app)/help/page');
const { default: ArticlePage } = await import('../src/app/(app)/help/guide/[slug]/page');
const { HelpButton } = await import('../src/components/help-button');

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/v1/support/contact') return { data: { line: '@motorent', hours: '08:30–20:00' } };
    if (url === '/v1/support/cases') return { data: { rows: [] } };
    throw new Error('unexpected ' + url);
  });
});
afterEach(cleanup);

describe('เนื้อหาบทความ', () => {
  it('slug ไม่ซ้ำ · ทุกกลุ่มมีบทความ · ขั้นละ 2–5 ข้อ · ทุกเรื่องยังเป็นร่างจนเจ้าของอ่านผ่าน', () => {
    expect(new Set(HELP_ARTICLES.map((a) => a.slug)).size).toBe(HELP_ARTICLES.length);
    for (const g of HELP_GROUPS) expect(HELP_ARTICLES.some((a) => a.group === g.key)).toBe(true);
    for (const a of HELP_ARTICLES) {
      expect(a.steps.length).toBeGreaterThanOrEqual(2);
      expect(a.steps.length).toBeLessThanOrEqual(5);
      expect(a.draft).toBe(true);
    }
  });

  it('ลำดับในปุ่ม ?: เรื่องหลักของหน้าขึ้นก่อน (สัญญา = รับคืน · ปล่อยเช่า = มัดจำ · ปล่อยรถ = รูป 5 มุม)', () => {
    expect(articlesFor(HELP_ARTICLES, 'rental').map((a) => a.slug)).toEqual(['return', 'extend', 'cancel-15', 'deposit']);
    expect(articlesFor(HELP_ARTICLES, 'checkout')[0]!.slug).toBe('deposit');
    expect(articlesFor(HELP_ARTICLES, 'release')[0]!.slug).toBe('release-photos');
  });

  it('ทุกหน้าที่มีปุ่ม ? มีบทความอย่างน้อย 1 เรื่อง', () => {
    const screens: HelpScreen[] = ['checkout', 'release', 'rental', 'shift', 'fleet-count', 'billing'];
    for (const s of screens) expect(articlesFor(HELP_ARTICLES, s).length).toBeGreaterThan(0);
  });

  it('ค่าบริการตรงกับ ADR 0002: 6 บาทต่อคันที่ปล่อยจริง · ไม่มีค่ารายเดือน · ต่อเวลา/ยกเลิกใน 15 นาทีไม่คิด', () => {
    const text = HELP_ARTICLES.filter((a) => a.group === 'billing')
      .map((a) => [a.title, a.summary, ...a.steps, ...(a.notes ?? [])].join(' '))
      .join(' ');
    expect(text).toContain('6 บาทต่อรถ 1 คันที่ปล่อยออกจริง');
    expect(text).toContain('ไม่มีค่ารายเดือน');
    expect(text).toMatch(/ต่อเวลา: ไม่คิดเพิ่ม/);
    expect(text).toMatch(/ภายใน 15 นาที/);
    expect(text).not.toMatch(/ต่อวัน.*คิด 6 บาท|รายเดือน \d/);
  });
});

describe('ค้นหา', () => {
  it('คำในหัวข้อขึ้นก่อน · ไม่สนช่องว่าง · ทุกคำต้องเจอ · ไม่มีคำ = ว่าง', () => {
    expect(searchHelp(HELP_ARTICLES, 'ต่อ เวลา')[0]!.slug).toBe('extend');
    expect(searchHelp(HELP_ARTICLES, 'พาสปอร์ต ลิ้นชัก')[0]!.slug).toBe('deposit');
    expect(searchHelp(HELP_ARTICLES, 'ลืมรหัส').map((a) => a.slug)).toContain('forgot-password');
    expect(searchHelp(HELP_ARTICLES, 'xyzไม่มีจริง')).toEqual([]);
    expect(searchHelp(HELP_ARTICLES, '   ')).toEqual([]);
    expect(hasQuery(' · ')).toBe(false);
    expect(hasQuery('ปิดกะ')).toBe(true);
  });
});

describe('หน้าช่วยเหลือ', () => {
  it('ช่องค้นและหัวข้อขึ้นก่อน · ส่งเรื่องอยู่ล่าง · พิมพ์ค้นแล้วเห็นผล · ไม่เจอบอกให้ส่งเรื่อง', async () => {
    render(<HelpPage />);
    const search = screen.getByRole('searchbox', { name: 'ค้นวิธีใช้' });
    const send = screen.getByRole('heading', { name: /ยังไม่เจอคำตอบ/ });
    expect(search.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'ค่าบริการระบบ' })).toBeTruthy();
    expect(screen.getByText(/ร่าง/)).toBeTruthy();

    fireEvent.change(search, { target: { value: 'ต่อเวลา' } });
    const results = screen.getByRole('region', { name: 'ผลค้นหา' });
    expect(within(results).getAllByRole('link')[0]!.getAttribute('href')).toBe('/help/guide/extend');

    fireEvent.change(search, { target: { value: 'ภาษาจีน' } });
    expect(screen.getByText(/ไม่พบเรื่องที่ค้น/)).toBeTruthy();
    // ฟอร์มส่งเรื่องยังอยู่
    expect(screen.getByLabelText('เล่าปัญหา')).toBeTruthy();
  });
});

describe('หน้าบทความ', () => {
  it('แสดงขั้น ข้อควรรู้ ป้ายร่าง และลิงก์ส่งเรื่อง · slug ไม่มีจริงบอกว่าไม่พบ', () => {
    slug = 'extend';
    render(<ArticlePage />);
    expect(screen.getByRole('heading', { name: 'ลูกค้าขอต่อเวลา' })).toBeTruthy();
    expect(screen.getByText(/ยืนยันต่อ … วัน/)).toBeTruthy();
    expect(screen.getByText('ร่าง · รอเจ้าของระบบตรวจ')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ส่งเรื่อง' }).getAttribute('href')).toBe('/help#send');
    cleanup();
    slug = 'nope';
    render(<ArticlePage />);
    expect(screen.getByRole('heading', { name: 'ไม่พบบทความ' })).toBeTruthy();
  });
});

describe('ปุ่ม ?', () => {
  it('หน้าสัญญา: เปิดวิธีทำเรื่องแรก + ลิงก์เรื่องอื่นของหน้านี้ + อ่านทั้งเรื่อง', () => {
    render(<HelpButton screen="rental" />);
    fireEvent.click(screen.getByRole('button', { name: 'วิธีใช้หน้านี้' }));
    const dlg = screen.getByRole('dialog');
    const first = articlesFor(HELP_ARTICLES, 'rental')[0]!;
    expect(within(dlg).getByRole('heading', { name: first.title })).toBeTruthy();
    expect(within(dlg).getAllByRole('listitem').length).toBeGreaterThanOrEqual(first.steps.length);
    expect(within(dlg).getByRole('link', { name: 'อ่านทั้งเรื่อง' }).getAttribute('href')).toBe(`/help/guide/${first.slug}`);
    expect(within(dlg).getByRole('link', { name: 'ลูกค้าขอต่อเวลา' })).toBeTruthy();
  });
});
