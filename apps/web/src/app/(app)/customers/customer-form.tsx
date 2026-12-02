'use client';

import { useState, type FormEvent } from 'react';
import { ApiError, type CustomerKind } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from './customers.module.css';
import { Busy } from '@/components/busy';
import { docNoError, formatThaiId, isCountryCode, isThaiProvince, normalizePassportNo, onlyDigits, phoneError, TEXT_MAX } from '@rental/core';
import { PhoneField, SearchSelect, TextArea } from '@/components/fields';
import { COUNTRY_OPTIONS, DIAL_OPTIONS, PROVINCE_OPTIONS } from '@/lib/choices';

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
  /** LINE ID ที่พิมพ์ไว้เดิม · ไม่มีช่องแก้แล้ว ไม่ส่งกลับ (ADR 0004 ขั้น 3 · เชื่อม LINE ที่หน้าลูกค้าแทน) */
  lineId: string;
  province: string;
  email: string;
  notes: string;
}

export const emptyCustomer: CustomerValues = { fullName: '', kind: '', docNo: '', nationality: '', phone: '', lineId: '', province: '', email: '', notes: '' };

const CLEARABLE = ['nationality', 'phone', 'province', 'email', 'notes'] as const;

/** เพิ่มใหม่: ส่งเฉพาะช่องที่มีค่า · แก้ไข (forEdit): ช่องว่าง = ล้างค่าเดิม ยกเว้นเลขเอกสาร (ว่าง = ไม่เปลี่ยน) */
export function toPayload(v: CustomerValues, forEdit = false, initial?: CustomerValues): Record<string, string> {
  const out: Record<string, string> = { fullName: v.fullName.trim() };
  if (v.kind) out.kind = v.kind;
  for (const k of CLEARABLE) {
    const val = v[k].trim();
    // แก้ไข: เบอร์ที่ไม่ได้แตะ = ไม่ส่ง (เบอร์เก่ารูปแบบเดิมไม่ขวางการแก้ช่องอื่น · ADR 0004)
    if (forEdit && initial && k === 'phone' && val === initial.phone.trim()) continue;
    // ค่าเดิมที่พิมพ์เองก่อนมีรายการ (ไม่ใช่รหัสประเทศ/จังหวัดในรายการ) = ไม่ส่ง · คงค่าเดิมไว้จนกว่าจะเลือกจากรายการ
    if (k === 'nationality' && val && !isCountryCode(val)) continue;
    if (k === 'province' && val && !isThaiProvince(val)) continue;
    if (val || forEdit) out[k] = val;
  }
  if (v.docNo.trim()) out.docNo = v.docNo.trim();
  return out;
}

type FieldErrors = Partial<Record<'phone' | 'docNo' | 'email' | 'nationality' | 'province', string>>;

/**
 * กติกาเดียวกับ API (ADR 0004 · packages/core/fields.ts) · QA U5: บอกช่องที่ผิดก่อนส่ง ไม่ใช่แค่ "ข้อมูลไม่ครบ"
 * ยังไม่เลือกกลุ่ม (kind ว่าง) = ผ่านได้ถ้าเข้ากติกาแบบใดแบบหนึ่ง
 */
export function customerFieldErrors(v: CustomerValues, opts: { skipPhone?: boolean } = {}): FieldErrors {
  const out: FieldErrors = {};
  const phone = opts.skipPhone ? '' : v.phone.trim();
  const phoneOk = (k: 'thai' | 'foreign') => phoneError(k, phone) === null;
  if (phone && !(v.kind ? phoneOk(v.kind) : phoneOk('thai') || phoneOk('foreign')))
    out.phone = !phone.startsWith('+') ? 'เลือกรหัสประเทศก่อน แล้วพิมพ์เลขเบอร์' : v.kind === 'thai' ? 'เบอร์ไทย +66 ตามด้วย 9 หลัก (พิมพ์ 0 นำหน้ามาได้)' : 'เลขเบอร์ไม่ครบหรือยาวเกิน · ตรวจรหัสประเทศ';
  const doc = v.docNo.trim();
  if (doc) {
    const asThai = docNoError('thai', doc);
    const err = v.kind ? docNoError(v.kind, doc) : /^\d{13}$/.test(doc.replace(/[\s-]/g, '')) ? asThai : asThai === null ? null : docNoError('foreign', doc);
    if (err === 'thai_id_invalid') out.docNo = 'เลขบัตรไม่ถูกต้อง · เทียบกับบัตรจริงอีกครั้ง';
    else if (err) out.docNo = v.kind === 'thai' ? 'เลขบัตรประชาชนเป็นตัวเลข 13 หลัก' : 'เลขพาสปอร์ตใช้ตัวอังกฤษและตัวเลข 5–20 ตัว';
  }
  const email = v.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.email = 'อีเมลไม่ถูกต้อง';
  return out;
}

/** แปลง fields จาก API ({ path, message }) เป็นข้อความใต้ช่อง */
function serverFieldErrors(err: unknown): FieldErrors {
  if (!(err instanceof ApiError) || !Array.isArray(err.data.fields)) return {};
  const label: Record<string, string> = { phone: 'เบอร์ไม่ถูกรูปแบบ', docNo: 'เลขเอกสารไม่ถูกต้อง', email: 'อีเมลไม่ถูกต้อง', nationality: 'เลือกสัญชาติจากรายการ', province: 'เลือกจังหวัดจากรายการ' };
  const out: FieldErrors = {};
  for (const f of err.data.fields as Array<{ path?: string }>) {
    const k = f.path as keyof FieldErrors | undefined;
    if (k && label[k]) out[k] = label[k];
  }
  return out;
}

/** ฟอร์มลูกค้าใช้ทั้งเพิ่มใหม่และแก้ไข (ใช้เฉพาะในหน้าลูกค้า) */
export function CustomerForm({
  initial,
  submitLabel,
  onSubmit,
  docMasked,
  kindConfirmed = true,
}: {
  initial: CustomerValues;
  submitLabel: string;
  onSubmit: (v: CustomerValues) => Promise<void>;
  docMasked?: string | null;
  /** แก้ลูกค้าที่ยังไม่ยืนยันกลุ่ม: ไม่เปลี่ยนกลุ่ม = ตรวจแบบยังไม่ระบุ (เหมือน API) */
  kindConfirmed?: boolean;
}) {
  const [v, setV] = useState<CustomerValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof CustomerValues) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const thai = v.kind === 'thai';
  // เลขบัตรครบ 13 หลักแต่หลักสุดท้ายไม่ผ่านสูตร = บอกทันที ไม่ต้องรอกดบันทึก
  const liveDoc = thai && v.docNo.length === 13 && docNoError('thai', v.docNo) ? 'เลขบัตรไม่ถูกต้อง · เทียบกับบัตรจริงอีกครั้ง' : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    // ตรวจแบบเดียวกับ API: กลุ่มที่ยังไม่ยืนยันและไม่ได้เปลี่ยน = ยังไม่ระบุ · เบอร์ที่ไม่ได้แตะ = ไม่ตรวจ (ไม่ได้ส่ง)
    const asKind = !kindConfirmed && v.kind === initial.kind ? { ...v, kind: '' as const } : v;
    const local = customerFieldErrors(asKind, { skipPhone: !!initial.fullName && v.phone.trim() === initial.phone.trim() });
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
            <input type="radio" name="kind" value={k} checked={v.kind === k} onChange={() => setV((x) => ({ ...x, kind: k, docNo: k === 'thai' ? onlyDigits(x.docNo).slice(0, 13) : normalizePassportNo(x.docNo).slice(0, 20) }))} />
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
          {/* ไทย: ตัวเลข 13 หลัก ระบบใส่ขีดให้ · ต่างชาติ: ตัวอังกฤษพิมพ์ใหญ่และตัวเลข (ADR 0004) */}
          <input
            className="input"
            inputMode={thai ? 'numeric' : 'text'}
            autoComplete="off"
            placeholder={docMasked ? `เดิม ${docMasked} · ว่าง = ไม่เปลี่ยน` : thai ? '1-2345-67890-12-3' : 'เช่น C01X00T47'}
            value={thai ? formatThaiId(v.docNo) : v.docNo}
            onChange={(e) => setV((x) => ({ ...x, docNo: thai ? onlyDigits(e.target.value).slice(0, 13) : normalizePassportNo(e.target.value).slice(0, 20) }))}
            aria-invalid={!!(fieldErr.docNo || liveDoc) || undefined}
          />
          {(fieldErr.docNo || liveDoc) && <small className="field-error" role="alert">{fieldErr.docNo || liveDoc}</small>}
        </label>
        <PhoneField
          label={thai ? 'เบอร์โทร' : 'WhatsApp / เบอร์'}
          value={v.phone}
          onChange={(phone) => setV((x) => ({ ...x, phone }))}
          defaultIso={thai || !v.kind ? 'TH' : isCountryCode(v.nationality) ? v.nationality : ''}
          options={DIAL_OPTIONS}
          error={fieldErr.phone}
          hint="เลือกประเทศ แล้วพิมพ์เลข · 0 นำหน้าระบบตัดให้"
        />
        {thai ? (
          <>
            <SearchSelect label="จังหวัด" placeholder="พิมพ์เพื่อค้นหา เช่น สุราษ" value={v.province} onChange={(province) => setV((x) => ({ ...x, province }))} options={PROVINCE_OPTIONS} emptyText="ไม่พบ · เลือกได้เฉพาะ 77 จังหวัด" error={fieldErr.province} />
          </>
        ) : (
          <SearchSelect label="สัญชาติ" placeholder="พิมพ์เพื่อค้นหา เช่น ger หรือ เยอ" value={v.nationality} onChange={(nationality) => setV((x) => ({ ...x, nationality }))} options={COUNTRY_OPTIONS} emptyText="ไม่พบ · เลือกได้เฉพาะประเทศในรายการ" error={fieldErr.nationality} />
        )}
        {/* อีเมลใช้ส่งใบเสร็จ (เจ้าของ 2 ธ.ค. 2569) · ทั้งลูกค้าไทยและต่างชาติ */}
        <label className="field">
          <span>
            อีเมล <span className="muted" style={{ fontWeight: 400 }}>(ใช้ส่งใบเสร็จ)</span>
          </span>
          <input className="input" type="email" maxLength={120} value={v.email} onChange={set('email')} aria-invalid={!!fieldErr.email || undefined} />
          {fieldErr.email && <small className="field-error" role="alert">{fieldErr.email}</small>}
        </label>
        {v.lineId && (
          <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 12.5 }}>
            LINE ID ที่พิมพ์ไว้เดิม: {v.lineId} · เก็บไว้ดูเท่านั้น · เชื่อม LINE จริงที่หน้าลูกค้า (ปุ่ม “เชื่อม LINE”)
          </p>
        )}
        <div style={{ gridColumn: '1 / -1' }}>
          <TextArea label="หมายเหตุ" max={TEXT_MAX.note} placeholder="เช่น ขับดี มาทุกปี" value={v.notes} onChange={(notes) => setV((x) => ({ ...x, notes }))} />
        </div>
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
