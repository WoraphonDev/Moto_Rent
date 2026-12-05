'use client';

import { useEffect } from 'react';
import { shake, shakeHost } from './shake';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const MSG = {
  th: {
    tick: 'ติ๊กช่องนี้ก่อน',
    pick: 'เลือกก่อน',
    file: 'แนบไฟล์ก่อน',
    fill: 'กรอกช่องนี้ก่อน',
    email: 'อีเมลไม่ถูกต้อง',
    url: 'ลิงก์ไม่ถูกต้อง',
    format: 'รูปแบบไม่ถูกต้อง',
    number: 'ใส่ตัวเลขเท่านั้น',
    date: 'วันที่ไม่ครบ',
    digits: 'ใส่ตัวเลขให้ครบ',
    short: (n: number) => `สั้นไป อย่างน้อย ${n} ตัว`,
    long: (n: number) => `ยาวไป ไม่เกิน ${n} ตัว`,
    min: (v: string) => `ต่ำสุด ${v}`,
    max: (v: string) => `สูงสุด ${v}`,
    step: 'ตัวเลขไม่ถูกต้อง',
    other: 'ข้อมูลไม่ถูกต้อง',
  },
  en: {
    tick: 'Please tick this box',
    pick: 'Please choose one',
    file: 'Please attach a file',
    fill: 'Please fill this in',
    email: 'Please check the email address',
    url: 'Please check the link',
    format: 'Please check the format',
    number: 'Numbers only',
    date: 'Please complete the date',
    digits: 'Please enter all the digits',
    short: (n: number) => `Too short — at least ${n} characters`,
    long: (n: number) => `Too long — at most ${n} characters`,
    min: (v: string) => `Minimum ${v}`,
    max: (v: string) => `Maximum ${v}`,
    step: 'Please check the number',
    other: 'Please check this field',
  },
};

/** ภาษาของส่วนนั้นของหน้า (หน้าลูกค้าจอง/เซ็นใช้ lang="en" ได้) · ไม่ใช่ไทย = อังกฤษ */
function langOf(el: Element): 'th' | 'en' {
  return (el.closest('[lang]')?.getAttribute('lang') ?? 'th').toLowerCase().startsWith('th') ? 'th' : 'en';
}

/** ข้อความแทนกล่องเตือนของเบราว์เซอร์ ("Please fill out this field.") */
export function hintFor(el: Field): string {
  const t = MSG[langOf(el)];
  const v = el.validity;
  const input = el instanceof HTMLInputElement ? el : null;
  if (v.valueMissing) {
    if (input && (input.type === 'checkbox' || input.type === 'radio')) return t.tick;
    if (el instanceof HTMLSelectElement) return t.pick;
    if (input?.type === 'file') return t.file;
    return t.fill;
  }
  if (v.typeMismatch) {
    if (input?.type === 'email') return t.email;
    if (input?.type === 'url') return t.url;
    return t.format;
  }
  if (v.badInput) {
    if (input?.type === 'number') return t.number;
    if (input && /^(date|datetime-local|time|month|week)$/.test(input.type)) return t.date;
    return t.format;
  }
  if (v.tooShort && input) return t.short(input.minLength);
  if (v.tooLong) return t.long((el as HTMLInputElement).maxLength);
  if (v.rangeUnderflow && input) return t.min(input.min);
  if (v.rangeOverflow && input) return t.max(input.max);
  if (v.stepMismatch) return t.step;
  if (v.patternMismatch) return el.title || (el.inputMode === 'numeric' ? t.digits : t.format);
  // setCustomValidity ของหน้าเอง (หน้าเขียนข้อความเองอยู่แล้ว)
  return el.validationMessage || t.other;
}

function isField(t: unknown): t is Field {
  return t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
}

type Hint = { node: HTMLElement; prevInvalid: string | null };
// จำข้อความของแต่ละช่องไว้เอง · หน้าอาจเขียนทับ aria-describedby ตอน render ใหม่
const hints = new Map<Field, Hint>();
let seq = 0;

/** หน้าแสดงข้อความผิดของช่องนี้เองอยู่แล้ว (.field-error ที่ aria-describedby ชี้) = ไม่ซ้อนอีกอัน */
function pageShowsError(el: Field, own?: HTMLElement): boolean {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.some((id) => {
    const n = document.getElementById(id);
    return !!n && n !== own && n.classList.contains('field-error') && n.textContent !== '';
  });
}

export function showHint(el: Field) {
  const text = hintFor(el);
  let h = hints.get(el);
  if (h && !h.node.isConnected) {
    hints.delete(el);
    h = undefined;
  }
  if (!h) {
    if (pageShowsError(el)) return;
    // วางใน .field/label ของช่อง (ใส่นอก label จะไปกินช่อง grid ของฟอร์ม) · aria-hidden = ไม่ปนกับชื่อช่อง
    // แต่ยังอ่านผ่าน aria-describedby ได้ (ชี้ตรง = อ่านแม้ซ่อน) · โฟกัสย้ายมาที่ช่อง = ได้ยินข้อความพร้อมชื่อช่อง
    const host = el.closest('.field, label');
    const node = document.createElement('span');
    node.id = `fh-${++seq}`;
    node.className = 'field-error';
    node.setAttribute('aria-hidden', 'true');
    if (host) host.appendChild(node);
    else if (el.parentElement) el.insertAdjacentElement('afterend', node);
    else return;
    h = { node, prevInvalid: el.getAttribute('aria-invalid') };
    hints.set(el, h);
    el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), node.id].filter(Boolean).join(' '));
    el.setAttribute('aria-invalid', 'true');
  }
  if (h.node.textContent !== text) h.node.textContent = text;
}

export function clearHint(el: Field) {
  const h = hints.get(el);
  if (!h) return;
  hints.delete(el);
  h.node.remove();
  const rest = (el.getAttribute('aria-describedby') ?? '').split(' ').filter((x) => x && x !== h.node.id);
  if (rest.length) el.setAttribute('aria-describedby', rest.join(' '));
  else el.removeAttribute('aria-describedby');
  // คืนค่าเดิมเฉพาะเมื่อยังเป็นค่าที่เราใส่ · หน้าเปลี่ยนเองระหว่างนั้น = ของหน้า ไม่แตะ
  if (el.getAttribute('aria-invalid') === 'true') {
    if (h.prevInvalid === null) el.removeAttribute('aria-invalid');
    else el.setAttribute('aria-invalid', h.prevInvalid);
  }
}

/** ตรวจทุกช่องที่มีข้อความอยู่: ถูกแล้ว/หายไป = ลบ · ช่องที่กำลังพิมพ์ = อัปเดตข้อความ · ช่องอื่นเปลี่ยนเหตุผล (เช่น สลับโหมดรหัส) = ลบ */
function recheck(editing: Field | null) {
  for (const [el, h] of [...hints]) {
    if (!el.isConnected || !h.node.isConnected) {
      hints.delete(el);
      h.node.remove();
      continue;
    }
    if (!el.willValidate || el.validity.valid) clearHint(el);
    else if (el === editing) showHint(el);
    else if (h.node.textContent !== hintFor(el)) clearHint(el);
  }
}

/** ช่องแรกที่ยังไม่ครบในฟอร์มเดียวกัน (ตามลำดับในฟอร์ม) */
function firstInvalid(el: Field): Field {
  const all = el.form ? Array.from(el.form.elements) : [el];
  return (all.find((x) => isField(x) && x.willValidate && !x.validity.valid) as Field | undefined) ?? el;
}

/**
 * ทั้งแอป: ช่องบังคับกรอกที่ยังว่าง/ผิดรูปแบบ แสดงข้อความสีแดงใต้ช่อง + กรอบแดง (แบบ .field-error ที่อนุมัติแล้ว)
 * แทนกล่องเตือนภาษาอังกฤษของเบราว์เซอร์ · กดส่งแล้วไปที่ช่องแรกที่ยังไม่ครบ · แก้ช่องแล้วข้อความหายเอง
 * หน้าภาษาอังกฤษ (lang="en") ได้ข้อความอังกฤษ
 */
export function FormHints() {
  useEffect(() => {
    // เบราว์เซอร์ยิง invalid ทีละช่อง และอาจรัน microtask คั่นระหว่างช่อง · กันด้วย setTimeout (หลังจบชุด)
    let batch = false;
    const onInvalid = (e: Event) => {
      if (!isField(e.target)) return;
      e.preventDefault(); // ไม่ให้เบราว์เซอร์เด้งกล่องเตือนของตัวเอง
      showHint(e.target);
      shake(shakeHost(e.target)); // ทุกช่องที่ยังผิดสั่นพร้อมกัน (mock p15)
      if (!batch) {
        batch = true;
        firstInvalid(e.target).focus();
        setTimeout(() => {
          batch = false;
        }, 0);
      }
    };
    const onEdit = (e: Event) => {
      if (hints.size) recheck(isField(e.target) ? e.target : null);
    };
    // คลิกปุ่มที่สลับช่อง (เช่น ใช้รหัสสำรอง) โดยไม่มี input/change · ตรวจหลัง React วาดใหม่
    const onClick = () => {
      if (hints.size) setTimeout(() => recheck(null), 0);
    };
    // กล่องดำ "Please fill out this field." ตอนเอาเมาส์ชี้ช่องบังคับกรอก · title ว่าง = ไม่แสดง
    const onOver = (e: Event) => {
      const t = e.target;
      if (isField(t) && !t.hasAttribute('title')) t.setAttribute('title', '');
    };
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('mouseover', onOver, true);
    return () => {
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('mouseover', onOver, true);
    };
  }, []);
  return null;
}
