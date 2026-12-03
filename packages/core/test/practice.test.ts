import { describe, expect, it } from 'vitest';
import { isPracticeStep, nextPracticeStep, PRACTICE_STEPS, practiceComplete } from '../src/practice.ts';

describe('โหมดฝึก', () => {
  it('5 ขั้นตามลำดับปล่อยรถจริง', () => {
    expect(PRACTICE_STEPS).toEqual(['scan', 'photos', 'deposit', 'return', 'shift']);
    expect(isPracticeStep('photos')).toBe(true);
    expect(isPracticeStep('release')).toBe(false);
    expect(isPracticeStep(3)).toBe(false);
  });
  it('ขั้นถัดไป = ขั้นแรกที่ยังไม่ทำ · ครบเมื่อทำทุกขั้น (ลำดับที่ทำไม่สำคัญ)', () => {
    expect(nextPracticeStep([])).toBe('scan');
    expect(nextPracticeStep(['scan', 'deposit'])).toBe('photos');
    expect(practiceComplete(['shift', 'return', 'deposit', 'photos'])).toBe(false);
    expect(practiceComplete(['shift', 'return', 'deposit', 'photos', 'scan'])).toBe(true);
    expect(nextPracticeStep(PRACTICE_STEPS)).toBeNull();
  });
});
