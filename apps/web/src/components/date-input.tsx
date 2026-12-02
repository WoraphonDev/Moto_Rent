'use client';

import { useState, type InputHTMLAttributes } from 'react';

/** "2026-11-26" → "พฤ. 26 พ.ย. 2569" (วันที่ล้วน = วันนั้นตามเวลาท้องถิ่น) */
export function thaiDateLabel(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  return new Date(`${value}T12:00:00`).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * ช่องวันที่ (นุ่ม v2 ข้อ 2.5): เบราว์เซอร์แสดง "dd/mm/yyyy" ดิบ → แสดงวันที่แบบไทยทับในช่องแทน
 * ใต้ข้อความยังเป็น <input type="date"> ตัวจริง (ค่า yyyy-mm-dd ส่ง API เท่าเดิม · ปฏิทินของเครื่อง · โปรแกรมอ่านจอ · ฟอร์มตรวจค่า)
 * กำลังพิมพ์ด้วยแป้นพิมพ์ = เห็นช่องจริงของเบราว์เซอร์ · เลือกจากปฏิทิน/ออกจากช่อง = วันที่แบบไทย
 * จอสัมผัสแตะตรงไหนก็เปิดปฏิทิน · ช่องว่าง = ตัวอักษรจาง "เลือกวันที่"
 */
export function DateInput({ className, placeholder = 'เลือกวันที่', onClick, onKeyDown, onBlur, onChange, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { value: string }) {
  const label = thaiDateLabel(rest.value);
  // กำลังพิมพ์ด้วยแป้นพิมพ์ = เห็นช่องจริง · เลือกจากปฏิทิน (มือถือ/ไอคอน) = เห็นวันที่ไทยทันที ไม่ต้องรอออกจากช่อง
  const [typing, setTyping] = useState(false);
  return (
    // ข้อความไทยวาดด้วย CSS (attr) ไม่ใช่ตัวหนังสือใน DOM: ช่องที่อยู่ใน <label> ชื่อช่องยังเป็นคำของ label เดิม
    <span
      className="date-input"
      data-label={label || placeholder}
      data-empty={label ? undefined : ''}
      data-typing={typing ? '' : undefined}
      style={rest.style?.maxWidth ? { maxWidth: rest.style.maxWidth } : undefined}
    >
      <input
        {...rest}
        type="date"
        className={className ?? 'input'}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.key !== 'Tab' && e.key !== 'Shift' && e.key !== 'Escape') setTyping(true);
        }}
        onBlur={(e) => {
          onBlur?.(e);
          setTyping(false);
        }}
        onChange={onChange}
        onClick={(e) => {
          onClick?.(e);
          // จอสัมผัส: แตะตรงไหนของช่องก็เปิดปฏิทิน · คอม: คลิกแล้วพิมพ์วันที่ได้ (ปฏิทินเปิดจากไอคอนเหมือนเดิม)
          if (e.detail === 0 || !window.matchMedia?.('(pointer: coarse)').matches) return;
          try {
            (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
          } catch {
            /* เปิดเองไม่ได้ (เช่น ไม่ได้มาจากการแตะจริง) */
          }
        }}
      />
    </span>
  );
}
