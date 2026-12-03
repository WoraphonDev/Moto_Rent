// ADR 0004 ขั้น 2 · ผู้ตรวจอิสระ: แก้แค่ปีรุ่นต้องไม่ล้างรุ่นเดิม (รถที่พิมพ์รุ่นไว้ก่อน / รอทีมงานตรวจ / รุ่นถูกปิดใช้)
import { describe, expect, it } from 'vitest';
import { initialChoice, modelPayload, NEW_MODEL, OTHER_BRAND } from '@/app/(app)/fleet/model-picker';

const blank = initialChoice();

describe('modelPayload', () => {
  it('ไม่แตะ = ไม่ส่งอะไร', () => {
    expect(modelPayload(blank, true)).toEqual({});
  });
  it('แก้แค่ปี = ส่งแค่ปี (ไม่ล้างรุ่น)', () => {
    expect(modelPayload({ ...blank, year: '2020', yearTouched: true }, true)).toEqual({ modelYear: 2020 });
    expect(modelPayload({ ...blank, year: '', yearTouched: true }, true)).toEqual({ modelYear: null });
  });
  it('เลือกแบรนด์ว่างเอง = ไม่มีรุ่น (แก้รถ: ล้างรุ่น · เพิ่มรถ: ไม่ใช้รุ่นตามประเภท) · ไม่แตะ = ไม่ส่ง', () => {
    expect(modelPayload({ ...blank, modelTouched: true }, true)).toEqual({ modelId: null });
    expect(modelPayload({ ...blank, modelTouched: true }, false)).toEqual({ modelId: null });
    expect(modelPayload(blank, false)).toEqual({});
  });
  it('เลือกแบรนด์แต่ยังไม่เลือกรุ่น = ยังไม่ครบ', () => {
    expect(modelPayload({ ...blank, brandId: 'b', modelTouched: true }, true)).toBeNull();
  });
  it('ขอเพิ่มรุ่น · แบรนด์อื่นต้องมีชื่อแบรนด์', () => {
    expect(modelPayload({ ...blank, brandId: 'b', modelId: NEW_MODEL, newName: ' X ', modelTouched: true }, false)).toEqual({ newModel: { brandId: 'b', name: 'X' } });
    expect(modelPayload({ ...blank, brandId: OTHER_BRAND, modelId: NEW_MODEL, newName: 'X', modelTouched: true }, false)).toBeNull();
  });
});
