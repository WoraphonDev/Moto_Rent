// ตัวช่วยเทสต์ของตัวเลือกกลาง (components/picker) แทน fireEvent.change บน <select>
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';

const label = (o: HTMLElement) => (o.querySelector('b')?.textContent ?? o.textContent ?? '').trim();

/** เปิดช่อง → แตะตัวเลือกที่ชื่อตรง (string = ชื่อหลักตรงทั้งคำ · RegExp = ค้นในข้อความทั้งแถว) → รอแผ่นปิด */
export async function pick(field: HTMLElement, name: string | RegExp) {
  fireEvent.click(field);
  const lists = await screen.findAllByRole('listbox');
  const list = lists[lists.length - 1]!;
  const opt = within(list)
    .getAllByRole('option')
    .find((o) => (typeof name === 'string' ? label(o) === name : name.test(o.textContent ?? '')));
  if (!opt) throw new Error(`ไม่พบตัวเลือก ${String(name)} ใน: ${within(list).getAllByRole('option').map(label).join(' | ')}`);
  fireEvent.click(opt);
  await closed();
}

/** รอให้แผ่นตัวเลือกปิดสนิท (ท่าปิด 200ms) */
export async function closed() {
  await act(async () => {});
  await waitFor(() => expect(document.querySelector('[data-closing]')).toBeNull());
}

/** ค่าที่ช่องเลือกอยู่ */
export const valueOf = (field: HTMLElement | null) => field?.getAttribute('data-value') ?? null;
