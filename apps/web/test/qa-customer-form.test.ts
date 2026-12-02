// QA (เจ้ไก่ · 27 พ.ย.) U5: ฟอร์มลูกค้าบอกช่องที่ผิด แทน "ข้อมูลไม่ครบหรือไม่ถูกรูปแบบ"
import { describe, expect, it } from 'vitest';
import { customerFieldErrors, emptyCustomer } from '../src/app/(app)/customers/customer-form';

describe('customerFieldErrors (กติกาเดียวกับ API)', () => {
  it('เบอร์มีตัวอักษร → บอกที่ช่องเบอร์', () => {
    expect(customerFieldErrors({ ...emptyCustomer, fullName: 'A', phone: 'abc123' })).toHaveProperty('phone');
  });
  it('เบอร์/เลขเอกสาร/อีเมลถูกรูปแบบ หรือเว้นว่าง → ไม่มี error', () => {
    expect(customerFieldErrors({ ...emptyCustomer, fullName: 'A', phone: '+45 1234-5678', docNo: 'AB123456', email: 'a@b.co' })).toEqual({});
    expect(customerFieldErrors({ ...emptyCustomer, fullName: 'A' })).toEqual({});
  });
  it('เลขเอกสารสั้นหรือมีอักษรพิเศษ · อีเมลไม่มี @ → บอกทีละช่อง', () => {
    const e = customerFieldErrors({ ...emptyCustomer, fullName: 'A', docNo: 'A1', email: 'not-an-email' });
    expect(Object.keys(e).sort()).toEqual(['docNo', 'email']);
  });
});

// ADR 0004 (2 ธ.ค. 2569): กติกาตามกลุ่มลูกค้า · เลขบัตรตรวจหลักสุดท้าย
describe('customerFieldErrors · กติกาตามกลุ่มลูกค้า (ADR 0004)', () => {
  it('ลูกค้าไทย: เลขบัตรผิดสูตร / เบอร์ไม่ใช่ 10 หลัก → บอกที่ช่อง', () => {
    const e = customerFieldErrors({ ...emptyCustomer, kind: 'thai', fullName: 'A', docNo: '1101700230709', phone: '812345678' });
    expect(e.docNo).toMatch(/ไม่ถูกต้อง/);
    // ADR 0004 ขั้น 3: ช่องเบอร์เลือกรหัสประเทศ · เลขดิบไม่มี + = ยังไม่ได้เลือกประเทศ
    expect(e.phone).toMatch(/เลือกรหัสประเทศ/);
    expect(customerFieldErrors({ ...emptyCustomer, kind: 'thai', fullName: 'A', phone: '+6681234567' }).phone).toMatch(/\+66 ตามด้วย 9 หลัก/);
    expect(customerFieldErrors({ ...emptyCustomer, kind: 'thai', fullName: 'A', docNo: '1101700230708', phone: '0812345678' })).toEqual({});
    expect(customerFieldErrors({ ...emptyCustomer, kind: 'thai', fullName: 'A', phone: '+66812345678' })).toEqual({});
  });
  it('ลูกค้าต่างชาติ: พาสปอร์ตสั้นไป / เบอร์ไม่มี + → บอกที่ช่อง', () => {
    const e = customerFieldErrors({ ...emptyCustomer, kind: 'foreign', fullName: 'A', docNo: 'AB12', phone: '4512345678' });
    expect(Object.keys(e).sort()).toEqual(['docNo', 'phone']);
  });
});
