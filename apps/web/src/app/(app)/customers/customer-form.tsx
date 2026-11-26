'use client';

import { useState, type FormEvent } from 'react';
import { ApiError, type CustomerKind } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from './customers.module.css';
import { Busy } from '@/components/busy';

/**
 * ฟอร์มลูกค้า (ช่วง 4 · ไทย/ต่างชาติ)
 * - ห้อง/วันเช็คเอาท์ย้ายไปติดสัญญาแล้ว (ช่วง 2a) จึงไม่อยู่ในฟอร์มลูกค้า · ค่าเดิมในลูกค้าไม่ถูกล้าง
 * - เลขเอกสาร: แก้ไข = เว้นว่างไว้ = ไม่เปลี่ยน (เห็นแค่ 4 ตัวท้าย)
 */
export interface CustomerValues {
  fullName: string;
  /** '' = ยังไม่เลือก (ไม่ส่ง · ลูกค้ายังเป็น "ยังไม่ระบุ" ให้ถามตอนปล่อยเช่า) */
  kind: CustomerKind | '';
  docNo: string;
  nationality: string;
  phone: string;
  lineId: string;
  province: string;
  email: string;
  notes: string;
}

export const emptyCustomer: CustomerValues = { fullName: '', kind: '', docNo: '', nationality: '', phone: '', lineId: '', province: '', email: '', notes: '' };

const CLEARABLE = ['nationality', 'phone', 'lineId', 'province', 'email', 'notes'] as const;

/** เพิ่มใหม่: ส่งเฉพาะช่องที่มีค่า · แก้ไข (forEdit): ช่องว่าง = ล้างค่าเดิม ยกเว้นเลขเอกสาร (ว่าง = ไม่เปลี่ยน) */
export function toPayload(v: CustomerValues, forEdit = false): Record<string, string> {
  const out: Record<string, string> = { fullName: v.fullName.trim() };
  if (v.kind) out.kind = v.kind;
  for (const k of CLEARABLE) {
    const val = v[k].trim();
    if (val || forEdit) out[k] = val;
  }
  if (v.docNo.trim()) out.docNo = v.docNo.trim();
  return out;
}

type FieldErrors = Partial<Record<'phone' | 'docNo' | 'email', string>>;

/** กติกาเดียวกับ API (customers.controller.ts) · QA U5: บอกช่องที่ผิดก่อนส่ง ไม่ใช่แค่ "ข้อมูลไม่ครบ" */
export function customerFieldErrors(v: CustomerValues): FieldErrors {
  const out: FieldErrors = {};
  const phone = v.phone.trim();
  if (phone && !/^\+?[0-9 ()-]{6,20}$/.test(phone)) out.phone = 'เบอร์ใช้ได้แค่ตัวเลข + ( ) - และเว้นวรรค 6–20 ตัว';
  const doc = v.docNo.trim();
  if (doc && (doc.length < 4 || !/^[A-Za-z0-9 ./-]+$/.test(doc))) out.docNo = 'เลขเอกสารใช้ตัวอังกฤษ ตัวเลข และ . / - อย่างน้อย 4 ตัว';
  const email = v.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.email = 'อีเมลไม่ถูกต้อง';
  return out;
}

/** แปลง fields จาก API ({ path, message }) เป็นข้อความใต้ช่อง */
function serverFieldErrors(err: unknown): FieldErrors {
  if (!(err instanceof ApiError) || !Array.isArray(err.data.fields)) return {};
  const label: Record<string, string> = { phone: 'เบอร์ไม่ถูกรูปแบบ', docNo: 'เลขเอกสารไม่ถูกรูปแบบ', email: 'อีเมลไม่ถูกต้อง' };
  const out: FieldErrors = {};
  for (const f of err.data.fields as Array<{ path?: string }>) {
    const k = f.path as keyof FieldErrors | undefined;
    if (k && label[k]) out[k] = label[k];
  }
  return out;
}

/** ฟอร์มลูกค้าใช้ทั้งเพิ่มใหม่และแก้ไข (ใช้เฉพาะในหน้าลูกค้า) */
export function CustomerForm({ initial, submitLabel, onSubmit, docMasked }: { initial: CustomerValues; submitLabel: string; onSubmit: (v: CustomerValues) => Promise<void>; docMasked?: string | null }) {
  const [v, setV] = useState<CustomerValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof CustomerValues) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const thai = v.kind === 'thai';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local = customerFieldErrors(v);
    setFieldErr(local);
    if (Object.keys(local).length) {
      setError('แก้ช่องที่ขึ้นสีแดงก่อน');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(v);
    } catch (err) {
      const fe = serverFieldErrors(err);
      setFieldErr(fe);
      setError(Object.keys(fe).length ? 'แก้ช่องที่ขึ้นสีแดงก่อน' : messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <div className={styles.kindPick} role="radiogroup" aria-label="ประเภทลูกค้า">
        {(['thai', 'foreign'] as const).map((k) => (
          <label key={k} data-on={v.kind === k || undefined}>
            <input type="radio" name="kind" value={k} checked={v.kind === k} onChange={() => setV((x) => ({ ...x, kind: k }))} />
            {k === 'thai' ? 'คนไทย' : 'ต่างชาติ'}
          </label>
        ))}
      </div>
      <div className={styles.formGrid}>
        <label className="field" style={{ gridColumn: '1 / -1' }}>
          {thai ? 'ชื่อ–นามสกุล' : 'ชื่อตามพาสปอร์ต'}
          <input className="input" required maxLength={100} autoComplete="off" value={v.fullName} onChange={set('fullName')} />
        </label>
        <label className="field">
          {thai ? 'เลขบัตรประชาชน' : 'เลขพาสปอร์ต'}
          <input className="input" maxLength={30} autoComplete="off" placeholder={docMasked ? `เดิม ${docMasked} · ว่าง = ไม่เปลี่ยน` : undefined} value={v.docNo} onChange={set('docNo')} aria-invalid={!!fieldErr.docNo || undefined} />
          {fieldErr.docNo && <small className="field-error" role="alert">{fieldErr.docNo}</small>}
        </label>
        <label className="field">
          {thai ? 'เบอร์โทร' : 'WhatsApp / เบอร์'}
          <input className="input" inputMode="tel" placeholder={thai ? '0812345678' : '+4512345678'} maxLength={20} value={v.phone} onChange={set('phone')} aria-invalid={!!fieldErr.phone || undefined} />
          {fieldErr.phone && <small className="field-error" role="alert">{fieldErr.phone}</small>}
        </label>
        {thai ? (
          <>
            <label className="field">
              LINE ID
              <input className="input" maxLength={60} value={v.lineId} onChange={set('lineId')} />
            </label>
            <label className="field">
              จังหวัด
              <input className="input" maxLength={60} value={v.province} onChange={set('province')} />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              สัญชาติ
              <input className="input" maxLength={40} value={v.nationality} onChange={set('nationality')} />
            </label>
            <label className="field">
              อีเมล
              <input className="input" type="email" maxLength={120} value={v.email} onChange={set('email')} aria-invalid={!!fieldErr.email || undefined} />
              {fieldErr.email && <small className="field-error" role="alert">{fieldErr.email}</small>}
            </label>
          </>
        )}
        <label className="field" style={{ gridColumn: '1 / -1' }}>
          หมายเหตุ
          <input className="input" maxLength={1000} placeholder="เช่น ขับดี มาทุกปี" value={v.notes} onChange={set('notes')} />
        </label>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      {!v.fullName.trim() && <span className="muted" style={{ fontSize: 13 }}>ใส่ชื่อก่อน แล้วจึงบันทึกได้</span>}
      <button className="btn btn-primary btn-block" disabled={busy || !v.fullName.trim()}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : submitLabel}
      </button>
    </form>
  );
}
