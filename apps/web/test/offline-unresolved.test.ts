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
    expect(r).toBe(true);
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

describe('Codex รอบ 3', () => {
  it('ข้อ 3: อ่านไม่ได้ / ข้อมูลเสีย → โยน UnresolvedStorageError (ไม่ใช่ "ไม่มีรายการค้าง")', () => {
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recA);
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() => getUnresolved('payment', bill)).toThrow(UnresolvedStorageError);
    spy.mockReturnValue('{not json');
    expect(() => getUnresolved('payment', bill)).toThrow(UnresolvedStorageError);
  });

  it('ข้อ 2: ล้างด้วยเจ้าของที่ระบุ (คนที่กด) → ไม่ลบของคนที่เข้าระบบอยู่ตอนนี้', () => {
    const a = { userId: 'userA', orgId: 'org1' };
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recA);
    setOutboxOwner('userB', 'org1');
    saveUnresolved(recB);
    clearUnresolved('payment', bill, a);
    expect(getUnresolved('payment', bill)?.ids).toEqual(['b']);
    setOutboxOwner('userA', 'org1');
    expect(getUnresolved('payment', bill)).toBeNull();
  });
});

describe('Codex รอบ 4', () => {
  it('ข้อ 1: ล้างเฉพาะเมื่อรหัสในเครื่องตรงกับรายการที่จบ · แท็บเก่าไม่ลบรายการใหม่ของอีกแท็บ', () => {
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recB); // แท็บ A บันทึกรายการใหม่ Y (ids b) ทับ X (ids a) ที่จบไปแล้ว
    clearUnresolved('payment', bill, undefined, ['a']); // แท็บ B เพิ่งยืนยัน X
    expect(getUnresolved('payment', bill)?.ids).toEqual(['b']);
    clearUnresolved('payment', bill, undefined, ['b']);
    expect(getUnresolved('payment', bill)).toBeNull();
  });
});

describe('Codex รอบ 5', () => {
  it('บันทึกแบบมีเงื่อนไข: ทับได้เฉพาะเมื่อรายการในเครื่องเป็นรายการเดียวกัน (หรือไม่มี) · คำตอบช้าของ X ไม่ทับ Y ของอีกแท็บ', () => {
    setOutboxOwner('userA', 'org1');
    saveUnresolved(recB); // อีกแท็บบันทึก Y แล้ว
    const wrote = saveUnresolved({ ...recA, queued: true }, undefined, { onlyIfIds: ['a'] });
    expect(wrote).toBe(false);
    expect(getUnresolved('payment', bill)?.ids).toEqual(['b']);
    saveUnresolved(recA);
    expect(saveUnresolved({ ...recA, queued: true }, undefined, { onlyIfIds: ['a'] })).toBe(true);
    expect(getUnresolved('payment', bill)?.queued).toBe(true);
    clearUnresolved('payment', bill);
    expect(saveUnresolved({ ...recA, queued: true }, undefined, { onlyIfIds: ['a'] })).toBe(true);
  });
});
