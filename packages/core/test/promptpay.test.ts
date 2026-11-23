import { describe, expect, it } from 'vitest';
import { crc16, invoiceReference, maskPromptPay, promptPayPayload, promptPayTarget } from '../src/index.ts';

/** แยก TLV ระดับบน */
function parse(p: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < p.length) {
    const id = p.slice(i, i + 2);
    const len = Number(p.slice(i + 2, i + 4));
    out[id] = p.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

describe('PromptPay', () => {
  it('CRC-16/CCITT-FALSE ตามค่าตรวจมาตรฐาน', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
  it('เบอร์มือถือ → 0066 + 9 หลัก · บัตร/ภาษี 13 หลัก · e-Wallet 15 หลัก', () => {
    expect(promptPayTarget('081-234-5678')).toEqual({ kind: 'mobile', value: '0066812345678' });
    expect(promptPayTarget('1234567890123')).toEqual({ kind: 'tax_id', value: '1234567890123' });
    expect(promptPayTarget('123456789012345')?.kind).toBe('ewallet');
    expect(promptPayTarget('12345')).toBeNull();
  });
  it('payload มียอด + อ้างอิง + CRC ที่ตรวจผ่าน', () => {
    const p = promptPayPayload('0812345678', 85_200, 'SV-2569-11-0003');
    const t = parse(p);
    expect(t['00']).toBe('01');
    expect(t['01']).toBe('12');
    expect(parse(t['29']!)).toEqual({ '00': 'A000000677010111', '01': '0066812345678' });
    expect(t['53']).toBe('764');
    expect(t['54']).toBe('852.00');
    expect(t['58']).toBe('TH');
    expect(parse(t['62']!)['05']).toBe('SV2569110003');
    expect(p.slice(-4)).toBe(crc16(p.slice(0, -4)));
  });
  it('ไม่มียอด = QR แบบ static', () => {
    expect(parse(promptPayPayload('0812345678', null))['01']).toBe('11');
  });
  it('อ้างอิงบิล + ปิดเลขบางส่วน', () => {
    expect(invoiceReference('SV-2569-11-0003')).toBe('SV2569110003');
    expect(maskPromptPay('0812345678')).toBe('xxxxxx5678');
  });
});
