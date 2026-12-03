'use client';

/**
 * ตัวเลือกกลาง แทน <select> ทั้งแอป (mock ก/จ/ฉ "ตัวเลือกแทน dropdown" เจ้าของอนุมัติ 3 ธ.ค. 2569)
 * - ช่องที่ปิดอยู่: หน้าตาเดียวกันทั้งแอป (พื้นขาว ตัวหนังสือชัด ลูกศรของแอป) · role=combobox
 * - มือถือ (≤760px) = แผ่นเลื่อนขึ้นจากล่าง แถวสูงแตะง่าย · คอม = ลอยใต้ช่อง
 * - ตัวที่เลือกอยู่มีเครื่องหมายถูก · เกิน 8 ตัวเลือก = มีช่องค้น · ↑↓ Home End เลือก · Enter ยืนยัน · Esc ปิด
 * - แบบจุดสี (layout="grid"): ตารางจุดสี 4 ช่อง + ปุ่มเต็มแถว (เช่น "ไม่ระบุสี")
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { VEHICLE_COLORS } from '@rental/core';
import styles from './picker.module.css';

export interface PickOption<T extends string = string> {
  value: T;
  label: string;
  /** บรรทัดรองช่วยตัดสินใจ เช่น "CL- · 1 คัน" */
  hint?: string | undefined;
  /** ชิดขวา เช่น ราคา */
  aside?: string | undefined;
  /** จุดสี · null = ไม่มีสี (วงประ) · ไม่ใส่ = ไม่แสดงจุด */
  swatch?: string | null | undefined;
  /** คำค้นเพิ่ม (ชื่ออังกฤษ รหัส) */
  keywords?: string | undefined;
  /** หัวกลุ่ม (ตัวเลือกที่ติดกันกลุ่มเดียวกันอยู่ใต้หัวเดียว) */
  group?: string | undefined;
  /** แบบตาราง: ปุ่มเต็มแถวใต้ตาราง */
  wide?: boolean | undefined;
  disabled?: boolean | undefined;
}

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const narrow = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;

export function Chevron({ className }: { className?: string | undefined }) {
  return (
    <svg className={className ?? styles.chev} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function Check({ className }: { className?: string | undefined }) {
  return (
    <svg className={className} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

export const dotStyle = (swatch: string | null | undefined): CSSProperties | undefined => (swatch ? { background: swatch } : undefined);

/** เปิด/ปิดตัวเลือก · ปิดแล้วเล่นท่าปิดก่อนถอดออก · โฟกัสกลับที่ช่อง */
export function usePopup(anchor: RefObject<HTMLElement | null>) {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const [sheet, setSheet] = useState(false);
  const open = useCallback(() => {
    setSheet(narrow());
    setState('open');
  }, []);
  const close = useCallback(() => setState((s) => (s === 'open' ? 'closing' : s)), []);
  useEffect(() => {
    if (state !== 'closing') return;
    const t = setTimeout(() => {
      // คืนโฟกัสที่ช่องเฉพาะเมื่อโฟกัสยังอยู่ในตัวเลือก/ไม่มีที่ไป (ผู้ใช้แตะช่องอื่นแล้ว = ไม่แย่ง)
      const a = document.activeElement;
      const back = !a || a === document.body || !!a.closest('[data-picker-layer]');
      setState('closed');
      if (back) anchor.current?.focus();
    }, reduced() ? 0 : 200);
    return () => clearTimeout(t);
  }, [state, anchor]);
  return { state, sheet, open, close, isOpen: state === 'open' };
}

/**
 * กรอบของตัวเลือกที่เปิดอยู่ (ใช้ร่วมกับตัวเลือกแบรนด์/รุ่น)
 * มือถือ = แผ่นล่างพร้อมหัวและปุ่มปิด · คอม = กล่องลอยใต้ช่อง (ไม่พอ = ขึ้นบน) · Esc ปิดเฉพาะตัวเลือก ไม่ปิด popup ข้างล่าง
 */
export function PopupLayer({
  popup,
  anchor,
  title,
  titleId,
  minWidth = 240,
  maxHeight = 420,
  tall,
  closeLabel = 'ปิด',
  children,
}: {
  popup: ReturnType<typeof usePopup>;
  anchor: RefObject<HTMLElement | null>;
  title: ReactNode;
  titleId: string;
  minWidth?: number;
  maxHeight?: number;
  /** แผ่นสูงคงที่ (สลับขั้นแล้วไม่กระโดด) */
  tall?: boolean;
  /** หน้าลูกค้าภาษาอังกฤษ = "Close" */
  closeLabel?: string;
  children: ReactNode;
}) {
  const { state, sheet, close } = popup;
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    if (sheet || state === 'closed') return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const below = vh - r.bottom - 12;
      const above = r.top - 12;
      const up = below < 260 && above > below;
      const width = Math.min(Math.max(r.width, minWidth), vw - 16);
      const left = Math.max(8, Math.min(r.left, vw - width - 8));
      const h = Math.max(160, Math.min(maxHeight, up ? above : below));
      setPos(up ? { left, width, bottom: vh - r.top + 6, maxHeight: h, transformOrigin: 'bottom center' } : { left, width, top: r.bottom + 6, maxHeight: h });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [sheet, state, anchor, minWidth, maxHeight]);

  useEffect(() => {
    if (state === 'closed') return;
    // ดักที่ window ขาลง (capture): Esc/Tab ของตัวเลือกไม่ไหลไปถึง popup ข้างล่าง (Modal ปิดเมื่อ Esc)
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        close();
      } else if (e.key === 'Tab' && panel.current) {
        e.stopPropagation();
        // เฉพาะที่ Tab ไปถึงจริง (ตัวเลือก tabIndex -1 ไม่นับ ไม่งั้นวนไม่ครบแล้วโฟกัสหลุดออกนอกแผ่น)
        const f = [...panel.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter((el, i, all) => all.indexOf(el) === i && el.tabIndex >= 0);
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (!panel.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state, close]);

  useEffect(() => {
    if (!sheet || state === 'closed') return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sheet, state]);

  if (state === 'closed' || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={styles.layer}
      data-picker-layer=""
      data-sheet={sheet || undefined}
      data-closing={state === 'closing' || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div ref={panel} className={styles.panel} data-tall={tall || undefined} role="dialog" aria-modal={sheet || undefined} aria-labelledby={titleId} style={sheet ? undefined : pos}>
        {sheet && <span className={styles.grip} aria-hidden="true" />}
        <div className={styles.head}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className={styles.close} aria-label={closeLabel} onClick={close}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** ลูกศร/Home/End เลื่อนโฟกัสระหว่างตัวเลือกในรายการ · ตาราง = ซ้ายขวาทีละช่อง ขึ้นลงทีละแถว */
export function moveFocus(e: KeyboardEvent, list: HTMLElement | null, opts: { cols?: number; onTop?: () => void } = {}) {
  if (!list) return;
  const items = [...list.querySelectorAll<HTMLElement>('[role="option"]:not([disabled])')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const cols = opts.cols ?? 1;
  let n = -1;
  if (e.key === 'ArrowDown') n = i < 0 ? 0 : Math.min(i + cols, items.length - 1);
  else if (e.key === 'ArrowUp') {
    if (i - cols < 0 && opts.onTop) {
      e.preventDefault();
      return opts.onTop();
    }
    n = Math.max(i - cols, 0);
  } else if (cols > 1 && e.key === 'ArrowRight') n = Math.min(i + 1, items.length - 1);
  else if (cols > 1 && e.key === 'ArrowLeft') n = Math.max(i - 1, 0);
  else if (e.key === 'Home') n = 0;
  else if (e.key === 'End') n = items.length - 1;
  if (n >= 0) {
    e.preventDefault();
    items[n]!.focus();
    items[n]!.scrollIntoView?.({ block: 'nearest' });
  }
}

export interface PickerProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: Array<PickOption<T>>;
  /** หัวของแผ่น เช่น "เลือกประเภท" */
  title: string;
  /** ชื่อช่องสำหรับโปรแกรมอ่านจอ (ช่องที่ไม่มี label ครอบ) */
  label?: string | undefined;
  /** ข้อความเมื่อยังไม่เลือก / ค่าไม่อยู่ในรายการ */
  placeholder?: string | undefined;
  id?: string | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  invalid?: boolean | undefined;
  /** ค่าเริ่ม: มีช่องค้นเมื่อเกิน 8 ตัวเลือก */
  searchable?: boolean | undefined;
  layout?: 'list' | 'grid' | undefined;
  /** ช่องปิดแสดงบรรทัดรอง/ราคาต่อท้ายชื่อ (ค่าเริ่ม: แสดง) */
  showHint?: boolean | undefined;
  /** popup เปิดมาแล้วโฟกัสช่องนี้ */
  autoFocus?: boolean | undefined;
  /** ช่องแบบอื่น (เช่น ปุ่ม "ปีอื่น…") · ได้ props ของปุ่มที่เปิดตัวเลือก */
  renderTrigger?: ((p: TriggerProps) => ReactNode) | undefined;
  /** ปุ่มปิดของแผ่น (หน้าลูกค้าภาษาอังกฤษ) */
  closeLabel?: string | undefined;
}

export interface TriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  type: 'button';
  'aria-haspopup': 'listbox';
  'aria-expanded': boolean;
  onClick: () => void;
}

export function Picker<T extends string>({
  value,
  onChange,
  options,
  title,
  label,
  placeholder = 'เลือก',
  id,
  className,
  style,
  disabled,
  required,
  invalid,
  searchable,
  layout = 'list',
  showHint = true,
  autoFocus,
  renderTrigger,
  closeLabel,
}: PickerProps<T>) {
  const uid = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const popup = usePopup(btn);
  const cur = options.find((o) => o.value === value);
  const shown = cur ? cur.label : value || placeholder;
  const choose = (o: PickOption<T>) => {
    if (o.disabled) return;
    if (o.value !== value) onChange(o.value);
    popup.close();
  };
  const toggle = () => (popup.isOpen ? popup.close() : popup.state === 'closed' && popup.open());
  const extra = showHint && cur ? [cur.hint, cur.aside].filter(Boolean).join(' · ') : '';
  return (
    <>
      {renderTrigger ? (
        renderTrigger({ ref: btn, type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': popup.isOpen, onClick: toggle })
      ) : (
        <button
          ref={btn}
          type="button"
          role="combobox"
          id={id}
          className={`input ${styles.field} ${className ?? ''}`}
          style={style}
          aria-haspopup="listbox"
          aria-expanded={popup.isOpen}
          aria-controls={popup.isOpen ? `${uid}-list` : undefined}
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-required={required || undefined}
          disabled={disabled}
          data-autofocus={autoFocus || undefined}
          data-value={value}
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (popup.state === 'closed') popup.open();
            }
          }}
        >
          {cur && cur.swatch !== undefined && <i className={styles.dot} style={dotStyle(cur.swatch)} data-none={!cur.swatch || undefined} aria-hidden="true" />}
          <span key={value} className={styles.value} data-empty={!cur && !value ? true : undefined}>
            {shown}
            {extra && <small> · {extra}</small>}
          </span>
          <Chevron />
        </button>
      )}
      <PopupLayer popup={popup} anchor={btn} title={title} titleId={`${uid}-t`} minWidth={layout === 'grid' ? 340 : 240} closeLabel={closeLabel}>
        <OptionList listId={`${uid}-list`} titleId={`${uid}-t`} options={options} value={value} onPick={choose} layout={layout} search={searchable ?? options.length > 8} />
      </PopupLayer>
    </>
  );
}

function OptionList<T extends string>({
  listId,
  titleId,
  options,
  value,
  onPick,
  layout,
  search,
}: {
  listId: string;
  titleId: string;
  options: Array<PickOption<T>>;
  value: T;
  onPick: (o: PickOption<T>) => void;
  layout: 'list' | 'grid';
  search: boolean;
}) {
  const [q, setQ] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const term = q.trim().toLowerCase();
  const hits = useMemo(() => (term ? options.filter((o) => `${o.label} ${o.hint ?? ''} ${o.aside ?? ''} ${o.keywords ?? ''}`.toLowerCase().includes(term)) : options), [options, term]);
  const grid = layout === 'grid';
  const cells = grid ? hits.filter((o) => !o.wide) : hits;
  const wides = grid ? hits.filter((o) => o.wide) : [];
  const focusIdx = Math.max(
    0,
    hits.findIndex((o) => o.value === value),
  );

  useEffect(() => {
    // เปิดมา: โฟกัสช่องค้น (ถ้ามี) ไม่งั้นตัวที่เลือกอยู่ · เลื่อนให้เห็นตัวที่เลือก
    const id = requestAnimationFrame(() => {
      const sel = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      sel?.scrollIntoView?.({ block: 'nearest' });
      if (search && !narrow()) box.current?.focus();
      else (sel ?? list.current?.querySelector<HTMLElement>('[role="option"]:not([disabled])') ?? box.current)?.focus();
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const opt = (o: PickOption<T>, i: number, kind: 'row' | 'cell' | 'wide') => {
    const on = o.value === value;
    const common = {
      type: 'button' as const,
      role: 'option',
      'aria-selected': on,
      disabled: o.disabled,
      tabIndex: hits.indexOf(o) === focusIdx ? 0 : -1,
      onClick: () => onPick(o),
      style: { '--i': Math.min(i, 8) } as CSSProperties,
    };
    if (kind === 'cell')
      return (
        <button key={o.value} {...common} className={styles.sw}>
          <i style={dotStyle(o.swatch)} data-none={!o.swatch || undefined} aria-hidden="true" />
          {o.label}
        </button>
      );
    if (kind === 'wide')
      return (
        <button key={o.value} {...common} className={styles.wide}>
          {o.label}
        </button>
      );
    return (
      <button key={o.value} {...common} className={styles.opt}>
        {o.swatch !== undefined && <i className={styles.dot} style={dotStyle(o.swatch)} data-none={!o.swatch || undefined} aria-hidden="true" />}
        <span className={styles.text}>
          <b>{o.label}</b>
          {o.hint && <small>{o.hint}</small>}
        </span>
        {o.aside && <span className={styles.aside}>{o.aside}</span>}
        <Check className={styles.check} />
      </button>
    );
  };

  // แบ่งกลุ่มตามหัว (ตัวที่ติดกัน)
  const groups: Array<{ name: string | undefined; items: Array<PickOption<T>> }> = [];
  for (const o of cells) {
    const last = groups[groups.length - 1];
    if (last && last.name === o.group) last.items.push(o);
    else groups.push({ name: o.group, items: [o] });
  }
  let n = 0;
  return (
    <>
      {search && (
        <label className={styles.search}>
          <SearchIcon />
          <input
            ref={box}
            type="search"
            aria-label="ค้นหาในรายการ"
            aria-controls={listId}
            placeholder="พิมพ์ค้นหา"
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                list.current?.querySelector<HTMLElement>('[role="option"]:not([disabled])')?.focus();
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const first = hits.find((o) => !o.disabled);
                if (first) onPick(first);
              }
            }}
          />
        </label>
      )}
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-labelledby={titleId}
        className={grid ? styles.gridWrap : styles.list}
        onKeyDown={(e) => moveFocus(e, list.current, { cols: grid ? 4 : 1, onTop: search ? () => box.current?.focus() : undefined })}
      >
        {grid ? (
          <>
            <div className={styles.grid}>{cells.map((o) => opt(o, n++, 'cell'))}</div>
            {wides.map((o) => opt(o, n++, 'wide'))}
          </>
        ) : (
          groups.map((g, gi) =>
            g.name ? (
              <div key={`g${gi}`} role="group" aria-label={g.name} className={styles.groupBox}>
                <div className={styles.group} aria-hidden="true">
                  {g.name}
                </div>
                {g.items.map((o) => opt(o, n++, 'row'))}
              </div>
            ) : (
              g.items.map((o) => opt(o, n++, 'row'))
            ),
          )
        )}
        {hits.length === 0 && <p className={styles.none}>ไม่พบ “{q.trim()}”</p>}
      </div>
    </>
  );
}

/** สีรถ (mock ฉ): จุดสี 14 สี + อื่น ๆ · ปุ่ม "ไม่ระบุสี" · สีที่พิมพ์ไว้เดิมนอกรายการแสดงเป็น "ค่าเดิม" */
export function ColorPicker({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const options = useMemo(() => {
    const o: PickOption[] = VEHICLE_COLORS.map(([name, hex]) => ({ value: name, label: name, swatch: hex }));
    if (value && !VEHICLE_COLORS.some((c) => c[0] === value)) o.push({ value, label: `ค่าเดิม: ${value}`, wide: true });
    o.push({ value: '', label: 'ไม่ระบุสี', wide: true });
    return o;
  }, [value]);
  return <Picker value={value} onChange={onChange} options={options} title="เลือกสีรถ" layout="grid" searchable={false} autoFocus={autoFocus} />;
}
