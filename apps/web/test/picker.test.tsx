// ตัวเลือกกลางแทน dropdown (mock ก–ฉ เจ้าของอนุมัติ 3 ธ.ค. 2569)
// ช่องเดียวกันทั้งแอป · แผ่น/กล่องลอยมีเครื่องหมายถูก · เกิน 8 ข้อมีช่องค้น · Esc ปิดแค่ตัวเลือก · สีเป็นจุดสี · รุ่นรถเป็นแผ่นแบรนด์ → รุ่น
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../src/components/motion';
import { ColorPicker, Picker, type PickOption } from '../src/components/picker';
import { initialChoice, ModelPicker, modelPayload, NEW_MODEL, OTHER_BRAND, type Catalog, type ModelChoice } from '../src/app/(app)/fleet/model-picker';
import { closed, pick, valueOf } from './pick';

afterEach(cleanup);

const types: PickOption[] = [
  { value: 't1', label: 'Honda Click 160', hint: 'C- · 6 คัน', aside: '฿300/วัน' },
  { value: 't2', label: 'Honda Click 125', hint: 'CL- · 1 คัน', aside: '฿250/วัน' },
  { value: 't3', label: 'ATV 300', hint: 'A- · 2 คัน', aside: '฿1,200/วัน' },
];

function Harness({ options = types, initial = 't2', spy = vi.fn() }: { options?: PickOption[]; initial?: string; spy?: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <Picker
      label="ประเภท"
      title="เลือกประเภท"
      value={v}
      options={options}
      onChange={(x) => {
        setV(x);
        spy(x);
      }}
    />
  );
}

describe('Picker', () => {
  it('ช่องปิดแสดงชื่อ + บรรทัดรอง + ราคา · เปิดแล้วตัวที่เลือกอยู่มีเครื่องหมายถูก · แตะ = เลือกแล้วปิด', async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    const field = screen.getByRole('combobox', { name: 'ประเภท' });
    expect(field.textContent).toContain('Honda Click 125');
    expect(field.textContent).toContain('CL- · 1 คัน · ฿250/วัน');
    fireEvent.click(field);
    expect(field.getAttribute('aria-expanded')).toBe('true');
    const list = await screen.findByRole('listbox', { name: 'เลือกประเภท' });
    expect(within(list).getByRole('option', { selected: true }).textContent).toContain('Honda Click 125');
    // 3 ตัวเลือก = ไม่มีช่องค้น
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(within(list).getByRole('option', { name: /ATV 300/ }));
    expect(spy).toHaveBeenCalledWith('t3');
    await closed();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(valueOf(field)).toBe('t3');
    expect(document.activeElement).toBe(field);
  });

  it('แตะตัวเดิม = ไม่เรียก onChange · Esc ปิดโดยไม่เปลี่ยน', async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    await pick(screen.getByRole('combobox', { name: 'ประเภท' }), 'Honda Click 125');
    expect(spy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    await screen.findByRole('listbox');
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
    expect(spy).not.toHaveBeenCalled();
  });

  it('ลูกศรขึ้นลงเลื่อนระหว่างตัวเลือก · Enter บนช่องค้นเลือกตัวแรกที่เจอ', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ value: `v${i}`, label: `รายการ ${i}`, keywords: i === 7 ? 'special' : undefined }));
    const spy = vi.fn();
    render(<Harness options={many} initial="v0" spy={spy} />);
    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    const box = await screen.findByRole('searchbox', { name: 'ค้นหาในรายการ' });
    fireEvent.change(box, { target: { value: 'special' } });
    const opts = screen.getAllByRole('option');
    expect(opts).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(spy).toHaveBeenCalledWith('v7');
    await closed();

    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    const list = await screen.findByRole('listbox');
    const all = within(list).getAllByRole('option');
    all[0]!.focus();
    fireEvent.keyDown(all[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(all[1]);
    fireEvent.keyDown(all[1]!, { key: 'End' });
    expect(document.activeElement).toBe(all[all.length - 1]);
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
  });

  it('Tab วนอยู่ในแผ่น (ตัวเลือก tabIndex -1 ไม่ทำให้หลุด)', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ value: `v${i}`, label: `รายการ ${i}` }));
    render(<Harness options={many} initial="v3" />);
    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    await screen.findByRole('listbox');
    const sel = screen.getByRole('option', { selected: true });
    sel.focus();
    // ตัวสุดท้ายที่ Tab ถึง = ตัวที่เลือก (tabIndex 0) → Tab ต่อวนกลับไปปุ่มปิด
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    sel.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'ปิด' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
  });

  it('ค้นไม่เจอ = บอกว่าไม่พบ', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ value: `v${i}`, label: `รายการ ${i}` }));
    render(<Harness options={many} initial="v0" />);
    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getByText('ไม่พบ “zzz”')).toBeTruthy();
  });

  it('อยู่ใน popup: Esc ปิดแค่ตัวเลือก popup ยังเปิดอยู่', async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="เพิ่มรถ">
        <Harness />
      </Modal>,
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'ประเภท' }));
    await screen.findByRole('listbox');
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('ColorPicker', () => {
  function ColorHarness({ initial, spy }: { initial: string; spy: (v: string) => void }) {
    const [v, setV] = useState(initial);
    return (
      <label className="field">
        สี
        <ColorPicker
          value={v}
          onChange={(x) => {
            setV(x);
            spy(x);
          }}
        />
      </label>
    );
  }
  it('จุดสี 15 ช่อง + ปุ่มไม่ระบุสี · เลือกแล้วช่องแสดงจุดสี + ชื่อ', async () => {
    const spy = vi.fn();
    render(<ColorHarness initial="" spy={spy} />);
    const field = screen.getByLabelText('สี');
    expect(field.textContent).toContain('ไม่ระบุสี');
    fireEvent.click(field);
    const list = await screen.findByRole('listbox', { name: 'เลือกสีรถ' });
    expect(within(list).getAllByRole('option')).toHaveLength(16);
    fireEvent.click(within(list).getByRole('option', { name: 'ขาว' }));
    expect(spy).toHaveBeenLastCalledWith('ขาว');
    await closed();
    expect(field.textContent).toBe('ขาว');
    expect(field.querySelector('i[style]')).toBeTruthy();
    await pick(field, 'ไม่ระบุสี');
    expect(spy).toHaveBeenLastCalledWith('');
  });
  it('สีที่พิมพ์ไว้เดิมนอกรายการ = ค่าเดิม (ไม่หาย)', () => {
    render(<ColorHarness initial="ลายพราง" spy={vi.fn()} />);
    expect(screen.getByLabelText('สี').textContent).toContain('ค่าเดิม: ลายพราง');
  });
});

describe('ModelPicker · แผ่นแบรนด์ → รุ่น', () => {
  const catalog: Catalog = {
    brands: [
      { id: 'h', name: 'Honda' },
      { id: 'y', name: 'Yamaha' },
    ],
    models: [
      { id: 'm1', brandId: 'h', name: 'Click 125', category: 'scooter', ccClass: 125, discontinued: false },
      { id: 'm2', brandId: 'h', name: 'Wave 110', category: 'moped', ccClass: 110, discontinued: false },
      { id: 'm3', brandId: 'h', name: 'Dream', category: 'moped', ccClass: 100, discontinued: true },
      { id: 'm4', brandId: 'y', name: 'NMAX', category: 'big_scooter', ccClass: 155, discontinued: false },
    ],
    pendingRequests: [],
  };
  let last: ModelChoice = initialChoice();
  function MP({ initial = initialChoice(), shop }: { initial?: ModelChoice; shop?: string[] }) {
    const [c, setC] = useState(initial);
    last = c;
    return (
      <ModelPicker
        value={c}
        onChange={(x) => {
          last = x;
          setC(x);
        }}
        catalog={catalog}
        shopModels={shop}
      />
    );
  }
  const field = () => screen.getByRole('button', { name: /^รุ่นรถ/ });

  it('ยังไม่เลือก = แตะเพื่อเลือก · แบรนด์บอกจำนวนรุ่น · รุ่นจัดกลุ่มตามชนิด เลิกขายอยู่ท้าย · เลือกแล้วช่องบอกรุ่น + ชนิด + cc', async () => {
    render(<MP />);
    expect(field().textContent).toContain('แตะเพื่อเลือกแบรนด์และรุ่น');
    fireEvent.click(field());
    const sheet = await screen.findByRole('dialog', { name: 'เลือกแบรนด์' });
    expect(within(sheet).getByRole('button', { name: /^Honda/ }).textContent).toContain('2 รุ่น');
    fireEvent.click(within(sheet).getByRole('button', { name: /^Honda/ }));
    const list = await screen.findByRole('listbox', { name: 'Honda' });
    expect(within(list).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['สกู๊ตเตอร์', 'ครอบครัว', 'เลิกขายแล้ว']);
    fireEvent.click(within(list).getByRole('option', { name: /Wave 110/ }));
    await closed();
    expect(field().textContent).toContain('Honda · Wave 110');
    expect(field().textContent).toContain('ครอบครัว · 110 cc');
    expect(modelPayload(last, false)).toEqual({ modelId: 'm2' });
  });

  it('ค้นข้ามแบรนด์ไม่สนช่องว่าง (nmax / click125) · ปีรุ่นเป็นปุ่ม', async () => {
    render(<MP />);
    fireEvent.click(field());
    const box = await screen.findByRole('searchbox', { name: 'ค้นรุ่นทุกแบรนด์' });
    fireEvent.change(box, { target: { value: 'click125' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Honda · Click 125')]);
    fireEvent.change(box, { target: { value: 'nma' } });
    fireEvent.click(screen.getByRole('option', { name: /NMAX/ }));
    await closed();
    expect(last.modelId).toBe('m4');
    const years = screen.getByRole('group', { name: /ปีรุ่น/ });
    fireEvent.click(within(years).getByRole('button', { name: String(new Date().getFullYear()) }));
    expect(last.year).toBe(String(new Date().getFullYear()));
    expect(within(years).getByRole('button', { name: String(new Date().getFullYear()) }).getAttribute('aria-pressed')).toBe('true');
    // ปีอื่น = รายการปีทั้งหมด
    await pick(within(years).getByRole('button', { name: 'ปีอื่น…' }), '2010');
    expect(last.year).toBe('2010');
    expect(within(years).getByRole('button', { name: '2010' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('ค้นไม่เจอ → ขอเพิ่มรุ่นโดยใส่ชื่อที่พิมพ์ให้ · เลือกแบรนด์ของรุ่นที่ขอได้', async () => {
    render(<MP />);
    fireEvent.click(field());
    fireEvent.change(await screen.findByRole('searchbox', { name: 'ค้นรุ่นทุกแบรนด์' }), { target: { value: 'ATV 300' } });
    expect(screen.getByText('ไม่มี “ATV 300” ในรายการ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพิ่มรุ่น “ATV 300”' }));
    await closed();
    expect(last).toMatchObject({ brandId: OTHER_BRAND, modelId: NEW_MODEL, newName: 'ATV 300' });
    expect((screen.getByLabelText('ชื่อรุ่นที่ขอเพิ่ม') as HTMLInputElement).value).toBe('ATV 300');
    // แบรนด์อื่นต้องมีชื่อแบรนด์ · เปลี่ยนเป็นแบรนด์ที่มีในรายการได้
    expect(modelPayload(last, false)).toBeNull();
    await pick(screen.getByLabelText('แบรนด์ของรุ่นที่ขอเพิ่ม'), 'Yamaha');
    expect(modelPayload(last, false)).toEqual({ newModel: { brandId: 'y', name: 'ATV 300' } });
  });

  it('รุ่นที่ร้านใช้อยู่เป็นปุ่มลัด · มีรุ่นอยู่แล้ว = เปิดที่รุ่นของแบรนด์นั้น · ไม่ระบุรุ่นได้', async () => {
    render(<MP initial={initialChoice({ modelId: 'm1' }, catalog)} shop={['m4', 'm4', 'zz']} />);
    expect(field().textContent).toContain('Honda · Click 125');
    fireEvent.click(field());
    // เปิดมาที่รุ่นของ Honda (ตัวที่เลือกมีเครื่องหมายถูก)
    const list = await screen.findByRole('listbox', { name: 'Honda' });
    expect(within(list).getByRole('option', { selected: true }).textContent).toContain('Click 125');
    fireEvent.click(screen.getByRole('button', { name: 'ทุกแบรนด์' }));
    const chips = await screen.findByRole('heading', { name: 'รุ่นที่ร้านใช้อยู่' });
    expect(chips.parentElement!.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'ไม่ระบุรุ่น' }));
    await closed();
    expect(field().textContent).toContain('ไม่ระบุรุ่น');
    expect(modelPayload(last, true)).toEqual({ modelId: null });
  });

  it('ค้นไม่เจอแต่ขึ้นต้นด้วยชื่อแบรนด์ที่มี = ขอเพิ่มรุ่นของแบรนด์นั้น (ตัดชื่อแบรนด์ออก) · ชื่อไม่เกิน 60 ตัว', async () => {
    render(<MP />);
    fireEvent.click(field());
    const box = await screen.findByRole('searchbox', { name: 'ค้นรุ่นทุกแบรนด์' });
    fireEvent.change(box, { target: { value: 'honda PCX 170' } });
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพิ่มรุ่น “honda PCX 170”' }));
    await closed();
    expect(modelPayload(last, false)).toEqual({ newModel: { brandId: 'h', name: 'PCX 170' } });
    fireEvent.click(field());
    fireEvent.click(await screen.findByRole('button', { name: 'ทุกแบรนด์' }));
    fireEvent.change(await screen.findByRole('searchbox', { name: 'ค้นรุ่นทุกแบรนด์' }), { target: { value: 'x'.repeat(75) } });
    fireEvent.click(screen.getByRole('button', { name: /^ขอเพิ่มรุ่น/ }));
    await closed();
    expect(last.newName).toHaveLength(60);
  });

  it('ไม่เจอรุ่นในแบรนด์ = ขอเพิ่มรุ่นของแบรนด์นั้น', async () => {
    render(<MP />);
    fireEvent.click(field());
    fireEvent.click(await screen.findByRole('button', { name: /^Yamaha/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'ไม่เจอรุ่นนี้ · ขอเพิ่มรุ่น' }));
    await closed();
    expect(last).toMatchObject({ brandId: 'y', modelId: NEW_MODEL });
    await waitFor(() => expect(field().textContent).toContain('ขอเพิ่ม: Yamaha'));
  });
});
