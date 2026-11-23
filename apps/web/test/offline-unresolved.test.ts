// B1 Codex รอบ 2 ข้อ 2, 3 · ที่เก็บ "ยังไม่รู้ผล" ในเครื่อง
// - เก็บแบบทันที (localStorage) รอดการรีเฟรช · ผูกกับคน + ร้าน (คนละคนในเครื่องเดียวกันไม่ทับ/ไม่ลบของกัน)
// - เก็บไม่ได้ = โยน error (ผู้เรียกต้องไม่ส่งคำขอเงิน/ต่อเวลา) · ไม่ใช่เงียบแล้วทำเหมือนไม่มีรายการค้าง
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUnresolved, getUnresolved, saveUnresolved, setOutboxOwner, UnresolvedStorageError } from '../src/lib/offline';

const bill = '11111111-1111-4111-8111-111111111111';
const recA = { kind: 'payment' as const, targetId: bill, ids: ['a'], createdAt: 1 };
const recB = { kind: 'payment' as const, targetId: bill, ids: ['b'], createdAt: 2 };

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  setOutboxOwner(null, null);
});

describe('ยังไม่รู้ผล · ผูกกับคน + ร้าน', () => {
  it('A ออกจากระบบ B ใช้บิลเดียวกัน บันทึก/ล้างของ B → ของ A ยังอยู่ · กลับมาเป็น A เห็นของ A', () => {
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recA);
    setOutboxOwner('userB', 'org1');
    expect(getUnresolved('payment', bill)).toBeNull();
    saveUnresolved(recB);
    expect(getUnresolved('payment', bill)?.ids).toEqual(['b']);
    clearUnresolved('payment', bill);
    expect(getUnresolved('payment', bill)).toBeNull();
    setOutboxOwner('userA', 'org1');
    expect(getUnresolved('payment', bill)?.ids).toEqual(['a']);
  });

  it('คนเดียวกันคนละร้าน ไม่ปนกัน', () => {
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recA);
    setOutboxOwner('userA', 'org2');
    expect(getUnresolved('payment', bill)).toBeNull();
  });

  it('เก็บแบบทันที (ไม่ต้องรอ) · อ่านกลับได้ในคำสั่งถัดไป', () => {
    setOutboxOwner('userA', 'org1');
    const r = saveUnresolved(recA);
    expect(r).toBeUndefined();
    expect(getUnresolved('payment', bill)?.ids).toEqual(['a']);
  });
});

describe('เก็บไม่ได้ = บอกผู้เรียก', () => {
  it('localStorage เต็ม/ถูกปิด → saveUnresolved โยน UnresolvedStorageError', () => {
    setOutboxOwner('userA', 'org1');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => saveUnresolved(recA)).toThrow(UnresolvedStorageError);
  });

  it('ไม่รู้ว่าใครเข้าระบบ → เก็บไม่ได้ (โยน error) แทนที่จะเงียบ', () => {
    expect(() => saveUnresolved(recA)).toThrow(UnresolvedStorageError);
  });
});
