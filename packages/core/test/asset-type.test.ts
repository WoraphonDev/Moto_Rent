import { describe, expect, it } from 'vitest';
import { prefixKey, suggestCodePrefix, typeNameFromModel } from '../src/asset-type.ts';

describe('ชื่อประเภทจากรุ่น', () => {
  it('แบรนด์ + รุ่น · รุ่นที่มีชื่อแบรนด์อยู่แล้วไม่ซ้ำ · ยาวสุด 60', () => {
    expect(typeNameFromModel('Honda', 'Click 125')).toBe('Honda Click 125');
    expect(typeNameFromModel('Vespa', 'Vespa Sprint 150')).toBe('Vespa Sprint 150');
    expect(typeNameFromModel('', 'NMAX')).toBe('NMAX');
    expect(typeNameFromModel('B'.repeat(40), 'M'.repeat(60))).toHaveLength(60);
  });
});

describe('รหัสนำหน้า', () => {
  it('ตัวแรกของรุ่นก่อน แล้วเพิ่มทีละตัว', () => {
    expect(suggestCodePrefix('Click 125', [])).toBe('C-');
    expect(suggestCodePrefix('Click 125', ['C-'])).toBe('CL-');
    expect(suggestCodePrefix('Click 125', ['c', 'CL-', 'CLI-'])).toBe('CLIC-');
  });
  it('ตัวอักษรหมด → ตัวแรก + เลข', () => {
    expect(suggestCodePrefix('PCX', ['P-', 'PC-', 'PCX-'])).toBe('P2-');
    expect(suggestCodePrefix('X', ['X-', 'X2-'])).toBe('X3-');
  });
  it('ไม่สนเครื่องหมาย · ชื่อไทยล้วน = ว่าง', () => {
    expect(suggestCodePrefix('GRAND FILANO HYBRID', [])).toBe('G-');
    expect(suggestCodePrefix('Smash Fi 115 “Plus”', ['S-'])).toBe('SM-');
    expect(suggestCodePrefix('รถไทย', [])).toBe('');
  });
  it('ผลลัพธ์ผ่านกฎ API เสมอ', () => {
    for (const m of ['Click 125', 'ADV160', 'V125', '150X']) expect(suggestCodePrefix(m, ['A-', 'V-', '1-'])).toMatch(/^[A-Z0-9]{1,4}-$/);
  });
  it('prefixKey เทียบไม่สนตัวพิมพ์และขีดท้าย', () => {
    expect(prefixKey(' c- ')).toBe('C');
    expect(prefixKey(null)).toBe('');
  });
});
