'use client';

/**
 * ช่องกรอกที่ใช้ร่วมกัน (ADR 0004 · mock "FormFields" เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * - TextArea: ข้อความยาว · สูงขึ้นตามที่พิมพ์ (2–8 บรรทัด) · ตัวนับ "120/300" · เกิน 90% ตัวนับเป็นสีแดง
 * - SearchSelect: ตัวเลือกแบบพิมพ์ค้นหา (ประเทศ จังหวัด) · เลือกได้เฉพาะจากรายการ · ออกจากช่องโดยไม่เลือก = กลับเป็นค่าเดิม
 *   ค่าเดิมที่ไม่อยู่ในรายการ (พิมพ์เองก่อนมีรายการ) แสดงตามเดิมพร้อมป้าย "ค่าเดิม" จนกว่าจะเลือกใหม่
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from 'react';
import styles from './fields.module.css';
import { joinPhone, onlyDigits, splitPhone } from '@rental/core';

export function TextArea({
  value,
  onChange,
  max,
  label,
  hint,
  className,
  ...rest
}: { value: string; onChange: (v: string) => void; max: number; label?: ReactNode; hint?: ReactNode } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'maxLength'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // สูงตามเนื้อหา: วัดจาก scrollHeight หลังรีเซ็ตความสูง · จำกัด 8 บรรทัดแล้วเลื่อนข้างใน
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const line = parseFloat(getComputedStyle(el).lineHeight) || 21;
    el.style.height = `${Math.min(el.scrollHeight + 2, line * 8 + 24)}px`;
  }, [value]);
  const near = value.length >= max * 0.9;
  // ตัวนับแสดงด้วย CSS (::after) · ไม่เป็นส่วนของชื่อช่อง (ป้ายของช่องอ่านได้เหมือนเดิม) · ผู้ใช้โปรแกรมอ่านจอรู้เพดานจาก maxLength
  const count = `${value.length.toLocaleString('th-TH')}/${max.toLocaleString('th-TH')}`;
  const box = (
    <textarea
      ref={ref}
      rows={2}
      {...rest}
      className={`input ${styles.area} ${className ?? ''}`}
      value={value}
      maxLength={max}
      onChange={(e) => onChange(e.target.value.slice(0, max))}
    />
  );
  // ไม่มี label (วางในช่อง .field ที่มีอยู่แล้ว) = กล่อง + ตัวนับชิดขวาใต้กล่อง
  if (label === undefined)
    return (
      <>
        {box}
        <span className={`${styles.count} ${styles.countBelow}`} data-near={near || undefined} data-count={count} aria-hidden="true" />
      </>
    );
  return (
    <label className="field">
      <span className={styles.labelRow}>
        <span>{label}</span>
        <span className={styles.count} data-near={near || undefined} data-count={count} aria-hidden="true" />
      </span>
      {box}
      {hint}
    </label>
  );
}

export interface SearchOption {
  value: string;
  label: string;
  /** คำค้นเพิ่ม เช่น ชื่ออังกฤษ รหัส */
  keywords?: string;
  hint?: string;
}

export function SearchSelect({
  value,
  onChange,
  options,
  label,
  placeholder,
  emptyText = 'ไม่พบในรายการ',
  required,
  clearLabel = 'ไม่ระบุ',
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  options: SearchOption[];
  label: ReactNode;
  placeholder?: string;
  emptyText?: string;
  required?: boolean;
  /** ตัวเลือกล้างค่า (แสดงเมื่อมีค่าอยู่ และช่องไม่บังคับ) */
  clearLabel?: string;
  /** ข้อความผิดใต้ช่อง (เช่น จาก API) */
  error?: string;
}) {
  const id = useId();
  const current = options.find((o) => o.value === value);
  const legacy = value && !current ? value : null;
  const shown = current?.label ?? legacy ?? '';
  const [q, setQ] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = q !== null;
  const term = (q ?? '').trim().toLowerCase();
  const hits = useMemo(
    // ยังไม่พิมพ์ = แสดงครบทุกรายการ (จังหวัด 77 · ประเทศ 243) · พิมพ์แล้วกรอง
    () => (term ? options.filter((o) => `${o.label} ${o.keywords ?? ''} ${o.value}`.toLowerCase().includes(term)) : options),
    [options, term],
  );
  useEffect(() => setActive(0), [term]);
  const pick = (o: SearchOption) => {
    onChange(o.value);
    setQ(null);
  };
  return (
    <div className="field">
      <span id={`${id}-l`}>
        {label}
        {legacy && <span className={styles.legacy}>ค่าเดิม · เลือกจากรายการเพื่อแก้</span>}
      </span>
      <div className={styles.combo} data-open={open || undefined}>
        <input
          className="input"
          role="combobox"
          aria-labelledby={`${id}-l`}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && hits[active] ? `${id}-o${active}` : undefined}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          placeholder={placeholder}
          value={open ? (q ?? '') : shown}
          onFocus={() => setQ('')}
          onClick={() => !open && setQ('')}
          onChange={(e) => setQ(e.target.value)}
          onBlur={() => setQ(null)}
          onKeyDown={(e) => {
            if (!open) {
              if (e.key === 'ArrowDown' || (e.altKey && e.key === 'ArrowDown')) {
                e.preventDefault();
                setQ('');
              }
              return;
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter' && hits[active]) {
              e.preventDefault();
              pick(hits[active]!);
            } else if (e.key === 'Escape') {
              setQ(null);
            }
          }}
        />
        <svg className={styles.chev} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
        {open && (
          // mousedown ในรายการ (เช่น ลากแถบเลื่อน) ไม่ให้ช่องเสียโฟกัสแล้วรายการปิด
          <ul className={styles.menu} role="listbox" id={`${id}-list`} onMouseDown={(e) => e.preventDefault()}>
            {value && !required && !term && (
              <li
                role="option"
                aria-selected={false}
                className={`${styles.opt} ${styles.clear}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange('');
                  setQ(null);
                }}
              >
                {clearLabel}
              </li>
            )}
            {hits.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-o${i}`}
                role="option"
                aria-selected={o.value === value}
                data-active={i === active || undefined}
                className={styles.opt}
                // mousedown: เลือกก่อนช่องเสียโฟกัส (blur ปิดรายการ)
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
              >
                <span>{o.label}</span>
                {o.hint && <small>{o.hint}</small>}
              </li>
            ))}
            {hits.length === 0 && <li className={styles.none}>{emptyText}</li>}
          </ul>
        )}
      </div>
      {error && (
        <small className="field-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

/**
 * เบอร์โทรแบบเลือกรหัสประเทศ + พิมพ์เลข (ADR 0004 ขั้น 3 · mock "ContactLine") · เก็บรูปแบบสากล +66812345678
 * - เบอร์เก่าแบบ 0812345678 = แสดงเป็น +66 812345678 · พิมพ์ 0 นำหน้ามาได้ ระบบตัดให้
 * - ยังไม่เลือกประเทศ = ส่งเลขดิบ (ไม่ผ่านกติกา บอกใต้ช่องให้เลือก)
 */
export function PhoneField({
  label,
  value,
  onChange,
  defaultIso,
  options,
  error,
  hint,
  onBlur,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  /** ประเทศเริ่มต้นเมื่อยังไม่มีเบอร์ (ลูกค้าไทย = TH · ต่างชาติ = สัญชาติ) */
  defaultIso: string;
  options: Array<{ iso: string; dial: string; label: string }>;
  error?: string | undefined;
  hint?: ReactNode;
  onBlur?: () => void;
}) {
  const id = useId();
  const parsed = splitPhone(value);
  const legacyThai = !parsed && /^0\d{8,9}$/.test(value);
  const [iso, setIso] = useState(() => {
    if (parsed) return options.find((o) => o.iso === defaultIso && o.dial === parsed.dial)?.iso ?? options.find((o) => o.dial === parsed.dial)?.iso ?? defaultIso;
    return legacyThai ? 'TH' : defaultIso;
  });
  // ยังไม่มีเบอร์ + ประเทศเริ่มต้นเปลี่ยน (เปลี่ยนกลุ่ม/สัญชาติ) = ตามไปด้วย
  useEffect(() => {
    if (!value) setIso(defaultIso);
  }, [defaultIso, value]);
  const dial = options.find((o) => o.iso === iso)?.dial ?? '';
  const rest = parsed ? parsed.rest : legacyThai ? value.slice(1) : value.replace(/^\+/, '');
  const emit = (nextDial: string, num: string) => onChange(nextDial ? joinPhone(nextDial, num) : onlyDigits(num));
  return (
    <div className="field">
      <label htmlFor={`${id}-n`}>{label}</label>
      <div className={styles.phone}>
        <select
          className="input"
          aria-label="รหัสประเทศ"
          value={iso}
          onChange={(e) => {
            setIso(e.target.value);
            emit(options.find((o) => o.iso === e.target.value)?.dial ?? '', rest);
          }}
        >
          {!iso && <option value="">เลือกประเทศ</option>}
          {options.map((o) => (
            <option key={o.iso} value={o.iso}>
              {o.label}
            </option>
          ))}
        </select>
        <input
          id={`${id}-n`}
          className="input"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          placeholder={dial === '66' ? '81 234 5678' : 'เลขเบอร์'}
          value={rest}
          onChange={(e) => {
            // วางเบอร์สากลทั้งเบอร์ (+44 7700 900123 / 0044…) = อ่านประเทศจากเบอร์ ไม่ต่อรหัสซ้ำ
            const t = e.target.value.trim();
            const intl = /^(\+|00)/.test(t) ? splitPhone(`+${onlyDigits(t).replace(/^00/, '')}`) : null;
            if (intl) {
              const nextIso = options.find((o) => o.iso === iso && o.dial === intl.dial)?.iso ?? options.find((o) => o.dial === intl.dial)?.iso ?? iso;
              setIso(nextIso);
              return emit(intl.dial, intl.rest.slice(0, 15));
            }
            emit(dial, onlyDigits(t).slice(0, 15));
          }}
          onBlur={onBlur}
          aria-invalid={!!error || undefined}
        />
      </div>
      {error ? (
        <small className="field-error" role="alert">
          {error}
        </small>
      ) : (
        hint && <small className="muted">{hint}</small>
      )}
    </div>
  );
}
