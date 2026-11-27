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
  it('กดลิงก์ภายในแอป → หลัง 150ms เห็นแถบ · หน้าใหม่มา → วิ่งสุดแล้วหาย', async () => {
    const { rerender } = render(
      <>
        <NavProgress />
        <a href="/rentals">สัญญา</a>
      </>,
    );
    fireEvent.click(screen.getByText('สัญญา'));
    expect(screen.queryByRole('progressbar')).toBeNull();
    // หน้าเดิมจางลงทันทีที่กด (ต่อเนื่องกับหน้าใหม่ที่จางเข้า)
    expect(document.body.dataset.navLeaving).toBe('page');
    await act(async () => {
      vi.advanceTimersByTime(160);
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
    expect(document.body.dataset.navLeaving).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('หน้าเปิดเร็ว (< 150ms) ไม่เห็นแถบเลย · ลิงก์หน้าเดิม/แท็บใหม่/ภายนอก ไม่เริ่ม', async () => {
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

describe('แถบเปลี่ยนหน้า (เหมือนของจริง)', () => {
  it('ลิงก์ที่เรียก preventDefault เอง (แบบ next/link) ก็ยังเริ่มแถบ · แถวที่กดขึ้นสถานะกำลังเปิดทันที', async () => {
    const { rerender } = render(
      <>
        <NavProgress />
        <a href="/rentals/b" onClick={(e) => e.preventDefault()}>
          สัญญา B
        </a>
      </>,
    );
    const link = screen.getByText('สัญญา B');
    fireEvent.click(link);
    expect(link.hasAttribute('data-nav-pending')).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(160);
    });
    expect(screen.getByRole('progressbar').getAttribute('data-phase')).toBe('run');
    pathname = '/rentals/b';
    rerender(
      <>
        <NavProgress />
        <a href="/rentals/b" onClick={(e) => e.preventDefault()}>
          สัญญา B
        </a>
      </>,
    );
    expect(link.hasAttribute('data-nav-pending')).toBe(false);
  });

  it('กดลิงก์หน้าอื่นแล้วกดลิงก์หน้าเดิมก่อนหน้าใหม่มา = แถบและไฮไลต์หายทันที (ไม่ค้าง 10 วินาที)', async () => {
    render(
      <>
        <NavProgress />
        <a href="/rentals/b" onClick={(e) => e.preventDefault()}>
          สัญญา B
        </a>
        <a href="/?tab=x" onClick={(e) => e.preventDefault()}>
          หน้าเดิม
        </a>
      </>,
    );
    fireEvent.click(screen.getByText('สัญญา B'));
    await act(async () => {
      vi.advanceTimersByTime(160);
    });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    fireEvent.click(screen.getByText('หน้าเดิม'));
    await act(async () => {
      vi.advanceTimersByTime(10);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('สัญญา B').hasAttribute('data-nav-pending')).toBe(false);
  });

  it('ย้อนกลับที่เปลี่ยนแค่ ?query (path เดิม) ไม่เริ่มแถบ · path ต่าง = เริ่ม', async () => {
    render(<NavProgress />);
    window.history.pushState({}, '', '/?tab=a');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
    window.history.pushState({}, '', '/fleet');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      vi.advanceTimersByTime(160);
    });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    window.history.pushState({}, '', '/');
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
