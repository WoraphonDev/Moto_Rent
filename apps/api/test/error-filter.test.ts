import { describe, expect, it } from 'vitest';
import { describeError } from '../src/common/error-filter.js';

// Drizzle ห่อ error ของ Postgres เป็นข้อความที่มี SQL + ค่าทุกตัว · log ต้องไม่มีค่าเหล่านั้น
function drizzleLike() {
  const cause = Object.assign(new Error('duplicate key value violates unique constraint "x"'), { code: '23505', constraint: 'chat_messages_ext_uq' });
  const e = new Error('Failed query: select * from auth.chat_ingest($1, $2, $3)\nparams: conn-1,Uemma,My passport is P1234567 call +66812345678');
  e.name = 'DrizzleQueryError';
  return Object.assign(e, { cause });
}

describe('log ของ error 500 ไม่มีข้อมูลลูกค้า', () => {
  it('มีชนิด + รหัส Postgres + constraint + บรรทัดโค้ด · ไม่มี SQL/params', () => {
    const out = describeError(drizzleLike());
    expect(out).toContain('DrizzleQueryError');
    expect(out).toContain('pg=23505');
    expect(out).toContain('constraint=chat_messages_ext_uq');
    expect(out).toMatch(/\n\s+at /);
    for (const leak of ['P1234567', '+66812345678', 'Uemma', 'Failed query', 'params']) expect(out).not.toContain(leak);
  });

  it('error ที่ไม่ใช่ Error ก็ไม่พัง', () => {
    expect(describeError('boom')).toBe('string');
    expect(describeError(undefined)).toBe('undefined');
  });
});
