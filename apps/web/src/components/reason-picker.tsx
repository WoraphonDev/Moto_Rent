'use client';

/**
 * เหตุผลแบบรายการ (ADR 0004 ขั้น 4 · mock "ReasonsSlots" · เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * - แตะเหตุผลของร้าน 1 ครั้ง · "อื่น ๆ" = พิมพ์เอง (อย่างน้อย 2 ตัว) · รายละเอียดเพิ่มไม่บังคับ
 * - ส่ง API เป็น { reasonId, reason } · ร้านที่ยังโหลดรายการไม่ได้ = พิมพ์อย่างเดียว (ทำงานต่อได้)
 */
import { useId } from 'react';
import { TextArea } from '@/components/fields';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import styles from './reason-picker.module.css';

export type ReasonKind = 'rental_cancel' | 'bill_void' | 'refund' | 'late_fee' | 'discount' | 'stock_adjust' | 'shift_mismatch' | 'shift_reopen';
export interface ReasonOption {
  id: string;
  kind: ReasonKind;
  label: string;
  sortOrder: number;
  hidden: boolean;
  /** จำนวนครั้งที่ใช้ 30 วัน (เจ้าของ/ผู้จัดการ) · พนักงาน = null */
  uses30d: number | null;
}
/** reasonId: '' = ยังไม่เลือก · OTHER = พิมพ์เอง */
export interface ReasonValue {
  reasonId: string;
  text: string;
}
export const OTHER_REASON = '__other';
export const emptyReason: ReasonValue = { reasonId: '', text: '' };

export const REASON_KIND_LABEL: Record<ReasonKind, string> = {
  rental_cancel: 'ยกเลิกสัญญา',
  bill_void: 'ยกเลิกบิล',
  refund: 'คืนเงิน',
  late_fee: 'แก้ค่าคืนช้า',
  discount: 'ส่วนลด',
  stock_adjust: 'ปรับสต็อก',
  shift_mismatch: 'ยอดกะไม่ตรง',
  shift_reopen: 'เปิดกะใหม่',
};

export function useReasons() {
  return useLoad(() => api.get<ReasonOption[]>('/v1/reasons').then((r) => r.data), [], 'reasons');
}

/** พร้อมส่งไหม · เลือกจากรายการ = พร้อม · อื่น ๆ (หรือไม่มีรายการ) = พิมพ์อย่างน้อย min ตัว */
export function reasonReady(v: ReasonValue, min = 2): boolean {
  if (v.reasonId && v.reasonId !== OTHER_REASON) return true;
  return v.text.trim().length >= min;
}

/** ค่าที่ส่ง API */
export function reasonPayload(v: ReasonValue): { reasonId?: string; reason?: string } {
  const text = v.text.trim();
  if (v.reasonId && v.reasonId !== OTHER_REASON) return { reasonId: v.reasonId, ...(text ? { reason: text } : {}) };
  return text ? { reason: text } : {};
}

export function ReasonPicker({
  kind,
  value,
  onChange,
  label = 'เหตุผล',
  max = 300,
  otherMin = 2,
}: {
  kind: ReasonKind;
  value: ReasonValue;
  onChange: (v: ReasonValue) => void;
  label?: string;
  max?: number;
  otherMin?: number;
}) {
  const id = useId();
  const list = useReasons();
  const options = (Array.isArray(list.data) ? list.data : []).filter((r) => r.kind === kind && !r.hidden);
  // โหลดรายการไม่ได้/ยังไม่มี = พิมพ์อย่างเดียว
  const typing = value.reasonId === OTHER_REASON || (!!list.error && !list.data) || (list.data !== null && options.length === 0);
  const picked = value.reasonId && value.reasonId !== OTHER_REASON;
  // ไม่มีรายการ = ช่องพิมพ์ถือป้ายเอง (ไม่ซ้ำ 2 ที่)
  const plainTyping = typing && options.length === 0;
  return (
    <div className={styles.wrap}>
      {!plainTyping && (
        <span className={styles.label} id={`${id}-l`}>
          {label}
        </span>
      )}
      {!list.data && !list.error ? (
        <div className="skeleton" style={{ height: 38 }} />
      ) : (
        options.length > 0 && (
          <div className={styles.chips} role="radiogroup" aria-labelledby={`${id}-l`}>
            {options.map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={value.reasonId === o.id} className={styles.chip} onClick={() => onChange({ ...value, reasonId: o.id })}>
                {o.label}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={value.reasonId === OTHER_REASON} className={styles.chip} onClick={() => onChange({ ...value, reasonId: OTHER_REASON })}>
              อื่น ๆ
            </button>
          </div>
        )
      )}
      {(typing || picked) && (
        <TextArea
          label={typing ? (options.length ? 'เหตุผล (พิมพ์)' : label) : 'รายละเอียดเพิ่ม (ไม่บังคับ)'}
          max={max}
          placeholder={typing ? `บอกเหตุผลให้คนอ่านทีหลังเข้าใจ · อย่างน้อย ${otherMin} ตัว` : 'เช่น ลูกค้าโทรมาแจ้ง 10:30'}
          value={value.text}
          onChange={(text) => onChange({ ...value, text })}
        />
      )}
    </div>
  );
}
