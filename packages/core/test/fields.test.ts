import { describe, expect, it } from 'vitest';
import {
  canonicalDocNo,
  canonicalPhone,
  COUNTRIES,
  countryCodeFrom,
  countryName,
  docNoError,
  formatThaiId,
  isValidPassportNo,
  isValidThaiId,
  moneyInput,
  onlyDigits,
  phoneError,
  provinceFrom,
  THAI_PROVINCES,
  vehicleColorFrom,
  vehicleColorHex,
  DIAL_CODES,
  joinPhone,
  splitPhone,
  normalizePaymentRef,
  isValidPaymentRef,
} from '../src/fields.ts';

describe('เลขบัตรประชาชน (ADR 0004)', () => {
  it('หลักสุดท้ายถูกตามสูตร = ผ่าน · เปลี่ยนหลักเดียว = ไม่ผ่าน', () => {
    expect(isValidThaiId('1101700230708')).toBe(true);
    expect(isValidThaiId('1-1017-00230-70-8')).toBe(true);
    expect(isValidThaiId('1101700230709')).toBe(false);
    expect(isValidThaiId('110170023070')).toBe(false);
  });
  it('หลักตรวจที่ได้ 10 หรือ 11 ใช้ mod 10 (0 และ 1)', () => {
    // 12 หลักแรกที่ผลรวม mod 11 = 1 → (11−1) mod 10 = 0 · mod 11 = 0 → (11−0) mod 10 = 1
    const make = (first12: string) => {
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (13 - i);
      return first12 + String((11 - (sum % 11)) % 10);
    };
    for (const p of ['100000000000', '200000000001', '312345678901', '999999999999']) expect(isValidThaiId(make(p))).toBe(true);
  });
  it('จัดรูปแบบมีขีดได้ระหว่างพิมพ์ยังไม่ครบ', () => {
    expect(formatThaiId('1101700230708')).toBe('1-1017-00230-70-8');
    expect(formatThaiId('11017')).toBe('1-1017');
    expect(formatThaiId('abc1')).toBe('1');
  });
  it('docNoError: ไทยต้องเป็นตัวเลข 13 หลักล้วน · ตัวอักษรปน = รูปแบบผิด · ครบแต่หลักตรวจผิด = thai_id_invalid', () => {
    expect(docNoError('thai', '1-1017-00230-70-8')).toBeNull();
    expect(docNoError('thai', 'ABC1234567890')).toBe('doc_no_format');
    expect(docNoError('thai', '1101700230709')).toBe('thai_id_invalid');
    expect(docNoError('thai', '123')).toBe('doc_no_format');
  });
});

describe('พาสปอร์ต', () => {
  it('A–Z 0–9 ยาว 5–20 · เว้นวรรค/ขีดตัดทิ้ง · อักขระอื่น = ผิด', () => {
    expect(isValidPassportNo('C01X00T47')).toBe(true);
    expect(isValidPassportNo('c01x 00t-47')).toBe(true);
    expect(isValidPassportNo('AB12')).toBe(false);
    expect(isValidPassportNo('AB12345678901234567890')).toBe(false);
    expect(isValidPassportNo('AB12./345')).toBe(false);
    expect(docNoError('foreign', 'AB123456')).toBeNull();
    expect(canonicalDocNo('foreign', 'ab 1234-56')).toBe('AB123456');
    expect(canonicalDocNo('thai', '1-1017-00230-70-8')).toBe('1101700230708');
  });
});

describe('เบอร์โทร', () => {
  it('ไทย: มือถือ 10 หลักขึ้นต้น 0 หรือ +66 ตามด้วย 9 หลัก', () => {
    expect(phoneError('thai', '0812345678')).toBeNull();
    expect(phoneError('thai', '081-234-5678')).toBeNull();
    expect(phoneError('thai', '+66812345678')).toBeNull();
    expect(phoneError('thai', '812345678')).toBe('phone_format');
    expect(phoneError('thai', '02123456')).toBe('phone_format');
    expect(phoneError('thai', '08123456ab')).toBe('phone_format');
  });
  it('ต่างชาติ: + ตามด้วย 8–15 หลัก', () => {
    expect(phoneError('foreign', '+49 151 555 0142')).toBeNull();
    expect(phoneError('foreign', '491515550142')).toBe('phone_format');
    expect(phoneError('foreign', '+1234567')).toBe('phone_format');
    expect(canonicalPhone(' +49 (151) 555-0142 ')).toBe('+491515550142');
  });
});

describe('ช่องตัวเลข', () => {
  it('onlyDigits / moneyInput กรองตอนพิมพ์', () => {
    expect(onlyDigits('12a3 4')).toBe('1234');
    expect(moneyInput('1,250.505')).toBe('1250.50');
    expect(moneyInput('12.3.4')).toBe('12.34');
    expect(moneyInput('abc')).toBe('');
  });
});

describe('ประเทศ จังหวัด สี', () => {
  it('รายการประเทศไม่มีรหัสซ้ำ และมีประเทศที่ลูกค้าของร้านมาบ่อย', () => {
    const codes = COUNTRIES.map((c) => c[0]);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.length).toBe(243);
    for (const c of ['TH', 'DE', 'GB', 'US', 'FR', 'IL', 'KR', 'CN', 'XK']) expect(codes).toContain(c);
    expect(codes).not.toContain('AQ');
  });
  it('จับคู่ค่าที่พิมพ์ไว้เดิม: รหัส ชื่อไทย ชื่ออังกฤษ · จับคู่ไม่ได้ = null', () => {
    expect(countryCodeFrom('de')).toBe('DE');
    expect(countryCodeFrom('เยอรมนี')).toBe('DE');
    expect(countryCodeFrom('germany')).toBe('DE');
    expect(countryCodeFrom('Germn')).toBeNull();
    expect(countryName('DE')).toBe('เยอรมนี');
    expect(countryName('ค่าเดิมพิมพ์เอง')).toBe('ค่าเดิมพิมพ์เอง');
  });
  it('จังหวัดครบ 77 ไม่ซ้ำ · จับคู่ จ./กทม.', () => {
    expect(THAI_PROVINCES.length).toBe(77);
    expect(new Set(THAI_PROVINCES).size).toBe(77);
    expect(provinceFrom('จ.สุราษฎร์ธานี')).toBe('สุราษฎร์ธานี');
    expect(provinceFrom('กทม.')).toBe('กรุงเทพมหานคร');
    expect(provinceFrom('สุราษ')).toBeNull();
  });
  it('สีรถ: จับคู่ไทย/อังกฤษ · จุดสี · ไม่รู้จัก = null', () => {
    expect(vehicleColorFrom('White')).toBe('ขาว');
    expect(vehicleColorFrom('สีแดง')).toBe('แดง');
    expect(vehicleColorFrom('ลายพราง')).toBeNull();
    expect(vehicleColorHex('ขาว')).toBe('#ffffff');
    expect(vehicleColorHex('อื่น ๆ')).toBeNull();
  });
});

describe('ผลตรวจรอบ 1 (ADR 0004)', () => {
  it('+66 ตามด้วย 0 ตัด 0 ออก · เทียบลูกค้าซ้ำได้ตรงกับ 08x', async () => {
    const { normalizePhone } = await import('../src/customers.ts');
    expect(canonicalPhone('+66 081 234 5678')).toBe('+66812345678');
    expect(normalizePhone('+66 081 234 5678')).toBe(normalizePhone('0812345678'));
  });
});

describe('เบอร์แบบรหัสประเทศ (ADR 0004 ขั้น 3)', () => {
  it('ทุกประเทศในรายการมีรหัสโทร', () => {
    for (const [code] of COUNTRIES) expect(DIAL_CODES[code], code).toMatch(/^\d{1,3}$/);
    expect(DIAL_CODES.TH).toBe('66');
    expect(DIAL_CODES.DE).toBe('49');
  });
  it('joinPhone ตัด 0 นำหน้า · splitPhone แยกกลับได้', () => {
    expect(joinPhone('66', '081-234 5678')).toBe('+66812345678');
    expect(joinPhone('+49', '0151 2345678')).toBe('+491512345678');
    expect(joinPhone('66', '')).toBe('');
    expect(splitPhone('+66812345678')).toEqual({ dial: '66', rest: '812345678' });
    expect(splitPhone('+4915123456789')).toEqual({ dial: '49', rest: '15123456789' });
    expect(splitPhone('+85291234567')).toEqual({ dial: '852', rest: '91234567' });
    expect(splitPhone('0812345678')).toBeNull();
  });
  it('เบอร์ที่รวมแล้วผ่านกติกาเบอร์ของลูกค้าไทย/ต่างชาติ', () => {
    expect(phoneError('thai', joinPhone('66', '0812345678'))).toBeNull();
    expect(phoneError('foreign', joinPhone('49', '15123456789'))).toBeNull();
  });
});

describe('เลขอ้างอิงการรับเงิน (ADR 0004 ขั้น 5)', () => {
  it('ตัดเว้นวรรค/ขีด/จุด · ตัวใหญ่ · 4–40 ตัว', () => {
    expect(normalizePaymentRef(' 2025-1202 abc.12 ')).toBe('20251202ABC12');
    expect(isValidPaymentRef('482113')).toBe(true);
    expect(isValidPaymentRef('ABC')).toBe(false);
    expect(isValidPaymentRef('สลิป1234')).toBe(false);
    expect(isValidPaymentRef('A'.repeat(41))).toBe(false);
  });
});
