import { describe, expect, it } from 'vitest';
import { passwordProblems } from '../src/auth/password-policy.js';

const has = (pw: string, avoid: Array<string | null | undefined>) => passwordProblems(pw, avoid).includes('password_contains_identity');

describe('passwordProblems: รหัสมีชื่อผู้ใช้/เบอร์/ชื่อย่อร้าน', () => {
  it('ชื่อผู้ใช้มีจุด และรหัสพิมพ์ตามแบบมีจุด → จับได้ (เดิมหลุด)', () => {
    expect(has('ton.sairee99', ['ton.sairee'])).toBe(true);
  });
  it('รหัสใส่ตัวคั่นต่างจากชื่อ → จับได้', () => {
    expect(has('Ton_Sairee!2026', ['ton.sairee'])).toBe(true);
    expect(has('xx-sairee-bike-xx', ['sairee-bike'])).toBe(true);
  });
  it('เบอร์มี + และรหัสมีเลขเดียวกัน → จับได้', () => {
    expect(has('a66812345678z', ['+66812345678'])).toBe(true);
  });
  it('รหัสที่ไม่เกี่ยวกับชื่อ → ผ่าน', () => {
    expect(has('Coconut-Beach-77', ['ton.sairee', '+66812345678', 'sairee-bike'])).toBe(false);
  });
  it('ชื่อที่ตัดแล้วสั้นกว่า 3 ตัว หรือว่าง (ไทยล้วน) → ไม่นับ', () => {
    expect(has('abcdefgh-1', ['a.b'])).toBe(false);
    expect(has('Coconut-Beach-77', ['ร้านเรา', null, undefined, ''])).toBe(false);
  });
  it('รหัสเดาง่ายยังถูกจับเหมือนเดิม', () => {
    expect(passwordProblems('12345678', [])).toEqual(['password_too_common']);
    expect(passwordProblems('aaaaaaaa', [])).toEqual(['password_too_common']);
  });
});
