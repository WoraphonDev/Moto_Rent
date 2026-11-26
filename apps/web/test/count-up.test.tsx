// ตัวเลขที่เปลี่ยน: ครั้งแรกค่าจริงทันที · เปลี่ยนซ้อนระหว่างเลื่อน = ไม่กระตุกกลับค่าเก่า
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountUp } from '../src/components/motion';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CountUp', () => {
  it('แสดงค่าจริงทันที · เปลี่ยนค่าซ้อนกลางทาง ตัวเลขไม่ย้อนกลับต่ำกว่าที่เห็นอยู่', async () => {
    let now = 0;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const step = async (ms: number) => {
      now += ms;
      const f = frames.splice(0);
      await act(async () => f.forEach((cb) => cb(now)));
    };
    const shown = () => Number(screen.getByLabelText(/./).textContent!.replace(/,/g, ''));
    const { rerender } = render(<CountUp value={100} />);
    expect(shown()).toBe(100);
    rerender(<CountUp value={200} />);
    await step(100);
    const mid = shown();
    expect(mid).toBeGreaterThan(100);
    rerender(<CountUp value={300} />);
    await step(10);
    expect(shown()).toBeGreaterThanOrEqual(mid);
    await step(300);
    expect(shown()).toBe(300);
  });
});
