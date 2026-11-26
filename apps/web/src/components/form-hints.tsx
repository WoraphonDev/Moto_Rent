'use client';

import { useEffect } from 'react';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const MARK = 'data-hint-invalid';
const HINT = 'data-form-hint';

/** ข้อความไทยแทนกล่องเตือนของเบราว์เซอร์ ("Please fill out this field.") */
export function hintFor(el: Field): string {
  const v = el.validity;
  const input = el instanceof HTMLInputElement ? el : null;
  if (v.valueMissing) {
    if (input && (input.type === 'checkbox' || input.type === 'radio')) return 'ติ๊กช่องนี้ก่อน';
    if (el instanceof HTMLSelectElement) return 'เลือกก่อน';
    if (input?.type === 'file') return 'แนบไฟล์ก่อน';
    return 'กรอกช่องนี้ก่อน';
  }
  if (v.typeMismatch) {
    if (input?.type === 'email') return 'อีเมลไม่ถูกต้อง';
    if (input?.type === 'url') return 'ลิงก์ไม่ถูกต้อง';
    return 'รูปแบบไม่ถูกต้อง';
  }
  if (v.badInput) return 'ใส่ตัวเลขเท่านั้น';
  if (v.tooShort && input) return `สั้นไป อย่างน้อย ${input.minLength} ตัว`;
  if (v.tooLong) return `ยาวไป ไม่เกิน ${(el as HTMLInputElement).maxLength} ตัว`;
  if (v.rangeUnderflow && input) return `ต่ำสุด ${input.min}`;
  if (v.rangeOverflow && input) return `สูงสุด ${input.max}`;
  if (v.stepMismatch) return 'ตัวเลขไม่ถูกต้อง';
  if (v.patternMismatch) return el.title || 'รูปแบบไม่ถูกต้อง';
  // setCustomValidity ของหน้าเอง (หน้าเขียนเป็นภาษาไทยอยู่แล้ว)
  return el.validationMessage || 'ข้อมูลไม่ถูกต้อง';
}

function isField(t: EventTarget | null): t is Field {
  return t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
}

/** ที่วางข้อความ: ท้ายป้าย .field ของช่องนั้น (มีอยู่แทบทุกฟอร์ม) · ไม่มีก็ต่อท้ายช่อง */
function anchor(el: Field): { parent: Element; after: Element | null } | null {
  const field = el.closest('.field, label');
  if (field) return { parent: field, after: null };
  return el.parentElement ? { parent: el.parentElement, after: el } : null;
}

// จำข้อความของแต่ละช่องไว้เอง · หน้าอาจเขียนทับ aria-describedby ตอน render ใหม่
const nodes = new WeakMap<Field, HTMLElement>();

function hintNode(el: Field): HTMLElement | null {
  const n = nodes.get(el);
  return n && n.isConnected ? n : null;
}

let seq = 0;

export function showHint(el: Field) {
  const text = hintFor(el);
  let node = hintNode(el);
  if (!node) {
    const at = anchor(el);
    if (!at) return;
    node = document.createElement('span');
    node.id = `fh-${++seq}`;
    node.className = 'field-error';
    node.setAttribute(HINT, '');
    node.setAttribute('role', 'alert');
    if (at.after) at.after.insertAdjacentElement('afterend', node);
    else at.parent.appendChild(node);
    nodes.set(el, node);
    el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), node.id].filter(Boolean).join(' '));
  }
  node.textContent = text;
  if (el.getAttribute('aria-invalid') !== 'true') {
    el.setAttribute('aria-invalid', 'true');
    el.setAttribute(MARK, '');
  }
}

export function clearHint(el: Field) {
  const node = hintNode(el);
  if (node) {
    node.remove();
    nodes.delete(el);
    const rest = (el.getAttribute('aria-describedby') ?? '').split(' ').filter((x) => x && x !== node.id);
    if (rest.length) el.setAttribute('aria-describedby', rest.join(' '));
    else el.removeAttribute('aria-describedby');
  }
  if (el.hasAttribute(MARK)) {
    el.removeAttribute(MARK);
    el.removeAttribute('aria-invalid');
  }
}

/**
 * ทั้งแอป: ช่องบังคับกรอกที่ยังว่าง/ผิดรูปแบบ แสดงข้อความไทยสีแดงใต้ช่อง + กรอบแดง (แบบ .field-error ที่อนุมัติแล้ว)
 * แทนกล่องเตือนภาษาอังกฤษของเบราว์เซอร์ · กดส่งแล้วเลื่อนไปช่องแรกที่ยังไม่ครบ · แก้ช่องแล้วข้อความหายเอง
 */
export function FormHints() {
  useEffect(() => {
    let first: Field | null = null;
    const onInvalid = (e: Event) => {
      if (!isField(e.target)) return;
      e.preventDefault(); // ไม่ให้เบราว์เซอร์เด้งกล่องเตือนของตัวเอง
      showHint(e.target);
      if (!first) {
        first = e.target;
        queueMicrotask(() => {
          first?.focus();
          first = null;
        });
      }
    };
    const onEdit = (e: Event) => {
      const t = e.target;
      if (!isField(t) || !hintNode(t)) return;
      if (t.validity.valid) clearHint(t);
      else showHint(t);
    };
    // กล่องดำ "Please fill out this field." ตอนเอาเมาส์ชี้ช่องบังคับกรอก · title ว่าง = ไม่แสดง
    const onOver = (e: Event) => {
      const t = e.target;
      if (isField(t) && !t.hasAttribute('title')) t.setAttribute('title', '');
    };
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    document.addEventListener('mouseover', onOver, true);
    return () => {
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
      document.removeEventListener('mouseover', onOver, true);
    };
  }, []);
  return null;
}
