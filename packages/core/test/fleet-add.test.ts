import { describe, expect, it } from 'vitest';
import { BULK_ADD_MAX, cleanPlate, nextCodes, parsePlateList, parsePlateLines, dropPlateIssues, plateKey } from '../src/fleet-add.ts';

describe('ทะเบียน', () => {
  it('cleanPlate ตัดช่องว่างเกิน · plateKey ไม่สนช่องว่าง ขีด จุด ตัวพิมพ์', () => {
    expect(cleanPlate('  1กข   1234  ')).toBe('1กข 1234');
    expect(plateKey('1กข-1234')).toBe(plateKey('1กข 1234'));
    expect(plateKey('ab.12')).toBe('AB12');
    expect(plateKey(null)).toBe('');
  });
});

describe('parsePlateList', () => {
  it('วางจากสมุด: บรรทัดว่างข้าม · ตัดเลขข้อและจุดนำ · คั่นด้วย , ; ได้', () => {
    const r = parsePlateList('1. 1กข 1234\n\n2) 1กข 1235\n- 1กค 5501, 1กค 5502; • 1กค 5503\r\n');
    expect(r.map((x) => x.plate)).toEqual(['1กข 1234', '1กข 1235', '1กค 5501', '1กค 5502', '1กค 5503']);
    expect(r.map((x) => x.no)).toEqual([1, 2, 3, 4, 5]);
    expect(r.every((x) => x.issue === null)).toBe(true);
  });

  it('ทะเบียนที่ขึ้นต้นด้วยเลขแต่ไม่ใช่เลขข้อ ยังอยู่ครบ', () => {
    expect(parsePlateList('1กข 1234\n12 กท 99').map((x) => x.plate)).toEqual(['1กข 1234', '12 กท 99']);
  });

  it('ซ้ำกันเอง → รายการหลังติด dup_line บอกว่าซ้ำกับลำดับไหน', () => {
    const r = parsePlateList('1กข 1234\n1กข 1235\n1กข-1234');
    expect(r[2]).toEqual({ no: 3, plate: '1กข-1234', issue: 'dup_line', dupOf: 1 });
  });

  it('ซ้ำกับรถที่มีในร้าน → dup_existing · ยาวเกิน 20 ตัว → too_long', () => {
    const r = parsePlateList('1กข 1234\n1กข 1236 สุราษฎร์ธานี ยาวมาก', ['1กข1234', null]);
    expect(r.map((x) => x.issue)).toEqual(['dup_existing', 'too_long']);
  });

  it('ค่าคงที่เพิ่มครั้งละไม่เกิน 100 คัน', () => {
    expect(BULK_ADD_MAX).toBe(100);
  });
});

describe('nextCodes', () => {
  it('รันต่อจากเลขมากสุดของประเภท (ข้ามรหัสที่ไม่ใช่ตัวเลข)', () => {
    expect(nextCodes(['C-01', 'C-12', 'C-07', 'C-X'], 'C-', 3)).toEqual(['C-13', 'C-14', 'C-15']);
  });
  it('นับเฉพาะรหัสที่ขึ้นต้นด้วยรหัสนำหน้า (ไม่สนตัวพิมพ์) · รวมประเภทอื่นที่ใช้รหัสนำหน้าเดียวกัน', () => {
    expect(nextCodes(['X-500', 'c-03', 'C-01'], 'C-', 1)).toEqual(['C-04']);
  });
  it('ยังไม่มีรถ → เริ่ม 01 · เกิน 99 ไม่ตัดหลัก', () => {
    expect(nextCodes([], 'A', 2)).toEqual(['A01', 'A02']);
    expect(nextCodes(['A99'], 'A', 2)).toEqual(['A100', 'A101']);
    expect(nextCodes(['A01'], 'A', 0)).toEqual([]);
  });
});

describe('parsePlateLines / dropPlateIssues (mock ช 3 ธ.ค. 2569)', () => {
  it('คืนตามบรรทัดที่พิมพ์ · บรรทัดว่าง = [] · คั่นด้วย , ในบรรทัดเดียว = หลายคัน · ลำดับนับต่อกันเหมือน parsePlateList', () => {
    const text = '1กข 1234\n\n1กข 1235, 1กข 1236\n1กข-1234';
    const lines = parsePlateLines(text, ['9กก 9999']);
    expect(lines.map((l) => l.map((i) => i.no))).toEqual([[1], [], [2, 3], [4]]);
    expect(lines[3]![0]).toMatchObject({ issue: 'dup_line', dupOf: 1 });
    expect(lines.flat()).toEqual(parsePlateList(text, ['9กก 9999']));
  });
  it('ลบบรรทัดที่ซ้ำ/มีในร้านแล้ว/ยาวเกิน · ตัวแรกของทะเบียนซ้ำยังอยู่', () => {
    expect(dropPlateIssues('1. 1กข 1235\n1กข-1234\n1กข 1236, 1กข 1235\n' + 'ก'.repeat(21), ['1กข 1234'])).toBe('1กข 1235\n1กข 1236');
  });
});
