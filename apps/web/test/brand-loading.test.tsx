// โลโก้ 3C + การโหลด (เจ้าของเลือก 26 พ.ย. 2569 · mock brand): แถบเปลี่ยนหน้า · วงหมุนในปุ่ม
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
const { NavProgress } = await import('../src/components/nav-progress');
const { Busy } = await import('../src/components/busy');

beforeEach(() => {
  vi.useFakeTimers();
  pathname = '/';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('แถบเปลี่ยนหน้า', () => {
  it('กดลิงก์ภายในแอป → หลัง 120ms เห็นแถบ · หน้าใหม่มา → วิ่งสุดแล้วหาย', async () => {
    const { rerender } = render(
      <>
        <NavProgress />
        <a href="/rentals">สัญญา</a>
      </>,
    );
    fireEvent.click(screen.getByText('สัญญา'));
    expect(screen.queryByRole('progressbar')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(130);
    });
    expect(screen.getByRole('progressbar').getAttribute('data-phase')).toBe('run');
    pathname = '/rentals';
    rerender(
      <>
        <NavProgress />
        <a href="/rentals">สัญญา</a>
      </>,
    );
    expect(screen.getByRole('progressbar').getAttribute('data-phase')).toBe('done');
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('หน้าเปิดเร็ว (< 120ms) ไม่เห็นแถบเลย · ลิงก์หน้าเดิม/แท็บใหม่/ภายนอก ไม่เริ่ม', async () => {
    const { rerender } = render(
      <>
        <NavProgress />
        <a href="/fleet">รถ</a>
        <a href="/">หน้าเดิม</a>
        <a href="/fleet" target="_blank">แท็บใหม่</a>
        <a href="https://example.com/x">ภายนอก</a>
      </>,
    );
    fireEvent.click(screen.getByText('หน้าเดิม'));
    fireEvent.click(screen.getByText('แท็บใหม่'));
    fireEvent.click(screen.getByText('ภายนอก'));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();

    fireEvent.click(screen.getByText('รถ'));
    await act(async () => {
      vi.advanceTimersByTime(60);
    });
    pathname = '/fleet';
    rerender(
      <>
        <NavProgress />
        <a href="/fleet">รถ</a>
      </>,
    );
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});

describe('ปุ่มกำลังส่ง', () => {
  it('วงหมุน (ซ่อนจากโปรแกรมอ่านจอ) + ข้อความ · ชื่อปุ่มยังเป็นข้อความเดิม', () => {
    render(
      <button disabled>
        <Busy>กำลังบันทึก…</Busy>
      </button>,
    );
    const b = screen.getByRole('button', { name: 'กำลังบันทึก…' });
    expect(b.querySelector('.btn-spin')?.getAttribute('aria-hidden')).toBe('true');
  });
});
