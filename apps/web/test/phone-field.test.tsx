// ADR 0004 ขั้น 3 · ช่องเบอร์: เลือกรหัสประเทศ + เลข · เก็บรูปแบบสากล · เบอร์เก่า 0… อ่านเป็น +66
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhoneField } from '../src/components/fields';
import { DIAL_OPTIONS } from '../src/lib/choices';

afterEach(cleanup);

function Harness({ initial, iso, spy }: { initial: string; iso: string; spy: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <PhoneField
      label="เบอร์"
      value={v}
      defaultIso={iso}
      options={DIAL_OPTIONS}
      onChange={(x) => {
        setV(x);
        spy(x);
      }}
    />
  );
}

describe('PhoneField', () => {
  it('เบอร์เก่า 0812345678 = ไทย +66 · เลข 812345678 · แก้แล้วเก็บ +66', () => {
    const spy = vi.fn();
    render(<Harness initial="0812345678" iso="TH" spy={spy} />);
    expect((screen.getByLabelText('รหัสประเทศ') as HTMLSelectElement).value).toBe('TH');
    const num = screen.getByLabelText('เบอร์') as HTMLInputElement;
    expect(num.value).toBe('812345678');
    fireEvent.change(num, { target: { value: '0899999999' } });
    expect(spy).toHaveBeenLastCalledWith('+66899999999');
  });
  it('เปลี่ยนประเทศ = รหัสเปลี่ยน เลขคงเดิม', () => {
    const spy = vi.fn();
    render(<Harness initial="+66812345678" iso="TH" spy={spy} />);
    fireEvent.change(screen.getByLabelText('รหัสประเทศ'), { target: { value: 'DE' } });
    expect(spy).toHaveBeenLastCalledWith('+49812345678');
  });
  it('ลูกค้าต่างชาติยังไม่เลือกประเทศ = ส่งเลขดิบ (กติกาบอกให้เลือก)', () => {
    const spy = vi.fn();
    render(<Harness initial="" iso="" spy={spy} />);
    fireEvent.change(screen.getByLabelText('เบอร์'), { target: { value: '15123456789' } });
    expect(spy).toHaveBeenLastCalledWith('15123456789');
  });
});

describe('PhoneField · วางเบอร์สากล', () => {
  it('วาง +44 7700 900123 ในช่องเลข = ประเทศเปลี่ยนเป็นรหัส 44 · ไม่ต่อรหัสซ้ำ', () => {
    const spy = vi.fn();
    render(<Harness initial="" iso="TH" spy={spy} />);
    fireEvent.change(screen.getByLabelText('เบอร์'), { target: { value: '+44 7700 900123' } });
    expect(spy).toHaveBeenLastCalledWith('+447700900123');
    expect(DIAL_OPTIONS.find((o) => o.iso === (screen.getByLabelText('รหัสประเทศ') as HTMLSelectElement).value)?.dial).toBe('44');
  });
  it('วาง 0049 151… = +49', () => {
    const spy = vi.fn();
    render(<Harness initial="" iso="TH" spy={spy} />);
    fireEvent.change(screen.getByLabelText('เบอร์'), { target: { value: '0049 151 2345678' } });
    expect(spy).toHaveBeenLastCalledWith('+491512345678');
  });
});
