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
