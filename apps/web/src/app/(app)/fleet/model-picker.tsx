'use client';

/**
 * แบรนด์ → รุ่น → ปีรุ่น จากข้อมูลหลัก (ADR 0004 ขั้น 2 · mock "MasterData" เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * - ไม่มีช่องพิมพ์รุ่นอิสระ · ไม่เจอรุ่น = "ขอเพิ่มรุ่น" → บันทึกรถได้ทันที รุ่นขึ้น "รอทีมงานตรวจ"
 * - ชื่อที่เปลี่ยนตามปีเป็นรุ่นเดียว · ปีรุ่นเลือกที่คันนี้
 * - รถเก่าที่พิมพ์รุ่นไว้ก่อนมีรายการ: แสดง "รุ่นเดิม" · ไม่แตะ = ไม่เปลี่ยน
 * - หน้าตา (mock ก–ง "ตัวเลือกแบรนด์/รุ่นแทน dropdown" อนุมัติ 3 ธ.ค. 2569): ช่องเดียว แตะแล้วเปิดแผ่น แบรนด์ → รุ่น
 *   ค้นได้ทุกแบรนด์ · ไม่เจอ = ขอเพิ่มรุ่น (ชื่อที่พิมพ์ใส่ให้) · ปีรุ่นเป็นปุ่ม
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { api } from '@/lib/api';
import { useLoad } from '@/components/ui';
import { moveFocus, Picker, PopupLayer, SearchIcon, usePopup } from '@/components/picker';
import s from './model-picker.module.css';

export interface Catalog {
  brands: Array<{ id: string; name: string }>;
  models: Array<{ id: string; brandId: string; name: string; category: string; ccClass: number | null; discontinued: boolean }>;
  pendingRequests: Array<{ id: string; brandId: string | null; brandName: string | null; modelName: string; status: string }>;
}

export interface ModelChoice {
  brandId: string;
  /** '' = ยังไม่เลือก · '__new' = ขอเพิ่มรุ่น */
  modelId: string;
  /** แบรนด์ที่ไม่มีในรายการ (พิมพ์) */
  otherBrand: string;
  newName: string;
  note: string;
  year: string;
  /** แตะแบรนด์/รุ่น · แยกจากปี: แก้แค่ปีต้องไม่ล้างรุ่นเดิม (รถที่พิมพ์รุ่นไว้ก่อน/รอทีมงานตรวจ/รุ่นถูกปิดใช้) */
  modelTouched: boolean;
  yearTouched: boolean;
}

export const OTHER_BRAND = '__other';
export const NEW_MODEL = '__new';

export function initialChoice(v?: { modelId?: string | null; modelYear?: number | null }, catalog?: Catalog | null): ModelChoice {
  const m = v?.modelId ? catalog?.models?.find((x) => x.id === v.modelId) : undefined;
  return { brandId: m?.brandId ?? '', modelId: m?.id ?? '', otherBrand: '', newName: '', note: '', year: v?.modelYear ? String(v.modelYear) : '', modelTouched: false, yearTouched: false };
}

/** ค่าที่ส่ง API · ไม่แตะ = {} (ไม่เปลี่ยน) · คืน null = ยังกรอกไม่ครบ
 * แก้รถ: ล้างรุ่น (modelId: null) เฉพาะเมื่อผู้ใช้เลือก "เลือกแบรนด์" (ว่าง) เอง · แก้แค่ปีส่งแค่ปี */
export function modelPayload(c: ModelChoice, forEdit: boolean): Record<string, unknown> | null {
  const year = !c.yearTouched ? {} : c.year ? { modelYear: Number(c.year) } : forEdit ? { modelYear: null } : {};
  if (!c.modelTouched) return year;
  if (c.modelId === NEW_MODEL || c.brandId === OTHER_BRAND) {
    const name = c.newName.trim();
    const brand = c.brandId === OTHER_BRAND ? { brandName: c.otherBrand.trim() } : { brandId: c.brandId };
    if (!name || (c.brandId === OTHER_BRAND && !c.otherBrand.trim())) return null;
    return { newModel: { ...brand, name, ...(c.note.trim() ? { note: c.note.trim() } : {}) }, ...year };
  }
  if (c.modelId) return { modelId: c.modelId, ...year };
  // เลือก "เลือกแบรนด์" เอง = ไม่มีรุ่น (เพิ่มรถ: ไม่ใช้รุ่นตามประเภท · แก้รถ: ล้างรุ่น)
  if (!c.brandId) return { modelId: null, ...year };
  return null;
}


const YEARS = (() => {
  const top = new Date().getFullYear() + 1;
  return Array.from({ length: top - 1989 }, (_, i) => String(top - i));
})();
/** ปุ่มปีที่ใช้บ่อย: ปีนี้ย้อนหลัง 5 ปี · ปีอื่นเลือกจากรายการ */
const QUICK_YEARS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => String(now - i));
})();

const CATEGORY_LABEL: Record<string, string> = { scooter: 'สกู๊ตเตอร์', moped: 'ครอบครัว', big_scooter: 'บิ๊กสกู๊ตเตอร์', motorcycle: 'มอเตอร์ไซค์', atv: 'ATV', electric: 'ไฟฟ้า' };
const CATEGORY_ORDER = Object.keys(CATEGORY_LABEL);
type Model = Catalog['models'][number];
const ccText = (m: Model) => (m.ccClass ? `${m.ccClass} cc` : '');
const subLine = (m: Model) => [CATEGORY_LABEL[m.category] ?? m.category, ccText(m), m.discontinued ? 'เลิกขายแล้ว' : ''].filter(Boolean).join(' · ');
/** ค้นแบบไม่สนช่องว่าง/ขีด/ตัวพิมพ์: "click125" เจอ "Click 125" */
const norm = (t: string) => t.toLowerCase().replace(/[\s\-_.]/g, '');

export function useCatalog() {
  return useLoad(() => api.get<Catalog>('/v1/vehicle-catalog').then((r) => r.data), [], 'vehicle-catalog');
}

export function ModelPicker({
  value,
  onChange,
  catalog,
  legacy,
  requestStatus,
  retired,
  typedBefore,
  withYear = true,
  fromType,
  shopModels,
}: {
  value: ModelChoice;
  onChange: (c: ModelChoice) => void;
  catalog: Catalog | null;
  /** ชื่อรุ่นที่บันทึกไว้แต่ไม่ได้มาจากข้อมูลหลัก (พิมพ์เองก่อนมีรายการ / คำขอที่ยังไม่ตัดสิน) */
  legacy?: string | null;
  requestStatus?: string | null;
  /** รถชี้รุ่นที่ทีมงานปิดใช้แล้ว */
  retired?: boolean;
  /** ข้อความรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (ระบบย้ายแล้ว) */
  typedBefore?: string | null;
  /** ประเภทไม่มีปีรุ่น (ปีเป็นของรถแต่ละคัน) */
  withYear?: boolean;
  /** รุ่นที่เติมให้ตามประเภท (ยังไม่ได้แตะ) → ป้าย "ตามประเภท" */
  fromType?: boolean;
  /** รุ่นที่ร้านใช้อยู่ (จากประเภทของร้าน) → ปุ่มลัดบนแผ่นแบรนด์ */
  shopModels?: Array<string | null | undefined>;
}) {
  const uid = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const popup = usePopup(btn);
  const [step, setStep] = useState<string | null>(null);
  const set = (p: Partial<ModelChoice>) => onChange({ ...value, ...p, modelTouched: true });
  const brands = catalog?.brands ?? [];
  const brandName = (id: string) => brands.find((b) => b.id === id)?.name ?? '';
  const model = value.modelId && value.modelId !== NEW_MODEL ? catalog?.models.find((m) => m.id === value.modelId) : undefined;
  const asking = value.modelId === NEW_MODEL || value.brandId === OTHER_BRAND;

  const openSheet = () => {
    if (popup.state !== 'closed' || !catalog) return;
    setStep(value.brandId && value.brandId !== OTHER_BRAND && brands.some((b) => b.id === value.brandId) ? value.brandId : null);
    popup.open();
  };
  const pick = (m: Model) => {
    set({ brandId: m.brandId, modelId: m.id });
    popup.close();
  };
  const request = (brandId: string, name: string) => {
    set({ brandId, modelId: NEW_MODEL, newName: name || value.newName });
    popup.close();
  };
  const clear = () => {
    set({ brandId: '', modelId: '' });
    popup.close();
  };

  // ช่องที่ปิดอยู่ (mock ก): รุ่นที่เลือก + บรรทัดรอง · ยังไม่เลือก = กรอบประ "แตะเพื่อเลือก…"
  let main: string;
  let sub = '';
  let empty = false;
  if (model) {
    main = `${brandName(model.brandId)} · ${model.name}`;
    sub = subLine(model);
  } else if (asking) {
    main = `ขอเพิ่ม: ${value.brandId === OTHER_BRAND ? value.otherBrand.trim() || 'แบรนด์อื่น' : brandName(value.brandId)} · ${value.newName.trim() || '…'}`;
    sub = 'กรอกชื่อรุ่นด้านล่าง · บันทึกรถได้เลย';
  } else if (legacy && !value.modelTouched) {
    main = legacy;
    sub = 'แตะเพื่อเลือกจากรายการ';
  } else if (value.brandId) {
    main = `${brandName(value.brandId)} · ยังไม่เลือกรุ่น`;
  } else {
    empty = true;
    main = !catalog ? 'กำลังโหลดรายการรุ่น…' : value.modelTouched ? 'ไม่ระบุรุ่น' : 'แตะเพื่อเลือกแบรนด์และรุ่น';
    if (catalog && value.modelTouched) sub = 'แตะเพื่อเลือกแบรนด์และรุ่น';
  }
  const shop = [...new Set(shopModels?.filter((x): x is string => !!x))].map((id) => catalog?.models.find((m) => m.id === id)).filter((m): m is Model => !!m);
  const brandOptions = [...brands.map((b) => ({ value: b.id, label: b.name })), { value: OTHER_BRAND, label: 'แบรนด์อื่น (ไม่มีในรายการ)' }];

  return (
    <>
      {legacy && !value.modelTouched && (
        <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 13 }}>
          รุ่นตอนนี้: <b>{legacy}</b>{' '}
          {retired ? (
            <span className="badge badge-neutral">รุ่นนี้ถูกปิดใช้ · คงไว้ได้ หรือเลือกรุ่นใหม่</span>
          ) : requestStatus === 'pending' ? (
            <span className="badge badge-warn">รอทีมงานตรวจ</span>
          ) : requestStatus === 'rejected' ? (
            <span className="badge badge-danger">ทีมงานไม่เพิ่ม · เลือกรุ่นจากรายการ</span>
          ) : (
            <span className="badge badge-neutral">พิมพ์ไว้ก่อนมีรายการ · เลือกใหม่จากรายการได้</span>
          )}
        </p>
      )}
      {typedBefore && typedBefore !== legacy && (
        <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 12.5 }}>
          เดิมพิมพ์ไว้ว่า “{typedBefore}”
        </p>
      )}
      <div className="field" style={{ gridColumn: '1 / -1' }}>
        <span id={`${uid}-l`} className={s.labelRow}>
          รุ่นรถ
          {fromType && !value.modelTouched && value.modelId && (
            <span className={`badge badge-info ${s.fromType}`} title="คันนี้ต่างจากประเภทก็เปลี่ยนได้">
              ตามประเภท
            </span>
          )}
        </span>
        <button
          ref={btn}
          type="button"
          className={s.field}
          data-empty={empty || undefined}
          aria-haspopup="dialog"
          aria-expanded={popup.isOpen}
          aria-labelledby={`${uid}-l ${uid}-v`}
          disabled={!catalog}
          onClick={openSheet}
        >
          <span className={s.icon} aria-hidden="true">
            {empty ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="5.5" cy="17" r="2.5" />
                <circle cx="18.5" cy="17" r="2.5" />
                <path d="M8 17h7.5l2-5H14l-1.5-4H10M15.5 12l1-4h2" />
              </svg>
            )}
          </span>
          <span id={`${uid}-v`} key={main} className={s.fieldText}>
            <b>{main}</b>
            {sub && <small>{sub}</small>}
          </span>
          {!empty && (
            <span className={s.change} aria-hidden="true">
              เปลี่ยน
            </span>
          )}
        </button>
      </div>
      {withYear && (
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <span id={`${uid}-y`}>
            ปีรุ่น <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
          </span>
          <YearChips uid={uid} value={value.year} onChange={(year) => onChange({ ...value, year, yearTouched: true })} />
        </div>
      )}
      {asking && (
        <div className="alert alert-info" style={{ gridColumn: '1 / -1', flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <label className="field">
            แบรนด์ของรุ่นที่ขอเพิ่ม
            <Picker value={value.brandId} onChange={(brandId) => set({ brandId })} options={brandOptions} title="แบรนด์ของรุ่นที่ขอเพิ่ม" placeholder="เลือกแบรนด์" />
          </label>
          {value.brandId === OTHER_BRAND && (
            <label className="field">
              ชื่อแบรนด์
              <input className="input" maxLength={40} value={value.otherBrand} onChange={(e) => set({ otherBrand: e.target.value })} placeholder="เช่น Linhai" />
            </label>
          )}
          <label className="field">
            ชื่อรุ่นที่ขอเพิ่ม
            <input className="input" maxLength={60} value={value.newName} onChange={(e) => set({ newName: e.target.value })} placeholder="เช่น Click 110i" />
          </label>
          <label className="field">
            <span>
              หมายเหตุถึงทีมงาน <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
            </span>
            <input className="input" maxLength={300} value={value.note} onChange={(e) => set({ note: e.target.value })} placeholder="เช่น รุ่นปี 2015 · ATV 4 ล้อ 300 cc" />
          </label>
          <span style={{ fontSize: 12.5 }}>บันทึกรถได้เลย · รุ่นจะขึ้น “รอทีมงานตรวจ” จนกว่าทีมงานเพิ่มเข้ารายการหรือจับคู่กับรุ่นที่มี</span>
        </div>
      )}
      {catalog && (
        <PopupLayer popup={popup} anchor={btn} title={step ? brandName(step) : 'เลือกแบรนด์'} titleId={`${uid}-t`} minWidth={420} maxHeight={520} tall>
          <ModelSheet
            catalog={catalog}
            step={step}
            setStep={setStep}
            selected={model?.id ?? null}
            shop={shop}
            titleId={`${uid}-t`}
            canClear={!!(value.brandId || value.modelId || legacy)}
            onPick={pick}
            onRequest={request}
            onClear={clear}
          />
        </PopupLayer>
      )}
    </>
  );
}

function YearChips({ uid, value, onChange }: { uid: string; value: string; onChange: (y: string) => void }) {
  const other = value && !QUICK_YEARS.includes(value) ? value : null;
  return (
    <div role="group" aria-labelledby={`${uid}-y`} className={s.years}>
      {['', ...QUICK_YEARS].map((y) => (
        <button key={y || 'none'} type="button" className={s.year} aria-pressed={value === y} onClick={() => onChange(y)}>
          {y || 'ไม่ระบุ'}
        </button>
      ))}
      {other && (
        <button type="button" className={s.year} aria-pressed onClick={() => onChange(other)}>
          {other}
        </button>
      )}
      <Picker
        value={value}
        onChange={onChange}
        options={YEARS.map((y) => ({ value: y, label: y }))}
        title="เลือกปีรุ่น"
        searchable
        renderTrigger={(p) => (
          <button {...p} className={s.year}>
            ปีอื่น…
          </button>
        )}
      />
    </div>
  );
}

/** แผ่นเลือก (mock ข–ง): แบรนด์ (ตาราง + รุ่นที่ร้านใช้) → รุ่น (จัดตามกลุ่ม) · ค้นข้ามแบรนด์ · ไม่เจอ = ขอเพิ่ม */
function ModelSheet({
  catalog,
  step,
  setStep,
  selected,
  shop,
  titleId,
  canClear,
  onPick,
  onRequest,
  onClear,
}: {
  catalog: Catalog;
  step: string | null;
  setStep: (b: string | null) => void;
  selected: string | null;
  shop: Model[];
  titleId: string;
  canClear: boolean;
  onPick: (m: Model) => void;
  onRequest: (brandId: string, name: string) => void;
  onClear: () => void;
}) {
  const [q, setQ] = useState('');
  const [dir, setDir] = useState<'in' | 'back' | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const brandName = (id: string) => catalog.brands.find((b) => b.id === id)?.name ?? '';
  const term = norm(q.trim());
  const pool = step ? catalog.models.filter((m) => m.brandId === step) : catalog.models;
  const hits = term ? pool.filter((m) => norm(`${brandName(m.brandId)}${m.name}${m.ccClass ?? ''}`).includes(term) || norm(`${m.name}${m.ccClass ?? ''}`).includes(term)) : [];

  useEffect(() => {
    // เปิดมา/สลับขั้น: คอมโฟกัสช่องค้น · มือถือโฟกัสตัวที่เลือก (ไม่เด้งแป้นพิมพ์ขึ้นมาบังรายการ)
    const id = requestAnimationFrame(() => {
      const wide = !window.matchMedia?.('(max-width: 760px)').matches;
      const sel = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      sel?.scrollIntoView?.({ block: 'nearest' });
      if (wide) box.current?.focus();
      // มือถือ: ไม่โฟกัสช่องค้น (แป้นพิมพ์เด้งบังแบรนด์) · ไม่มีตัวที่เลือก = โฟกัสปุ่มแรกของแผ่น
      else (sel ?? box.current?.closest<HTMLElement>('[role="dialog"]')?.querySelector<HTMLElement>('button'))?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [step]);

  // ค้นไม่เจอ → ขอเพิ่มรุ่น: คำค้นขึ้นต้นด้วยชื่อแบรนด์ที่มี ("Honda PCX 170") = ใช้แบรนด์นั้น ตัดชื่อแบรนด์ออก · ชื่อรุ่นไม่เกิน 60 ตัว (กติกา API)
  const requestFromSearch = () => {
    const text = q.trim();
    const brand = step ? null : catalog.brands.find((b) => text.toLowerCase().startsWith(`${b.name.toLowerCase()} `));
    const name = (brand ? text.slice(brand.name.length).trim() : text).slice(0, 60);
    onRequest(step ?? brand?.id ?? OTHER_BRAND, name);
  };
  const go = (b: string | null) => {
    setQ('');
    setDir(b ? 'in' : 'back');
    setStep(b);
  };
  const row = (m: Model, i: number, withBrand: boolean) => (
    <button
      key={m.id}
      type="button"
      role="option"
      aria-selected={m.id === selected}
      tabIndex={-1}
      className={s.row}
      style={{ '--i': Math.min(i, 8) } as CSSProperties}
      onClick={() => onPick(m)}
    >
      <b>
        {withBrand && <span className={s.rowBrand}>{brandName(m.brandId)} · </span>}
        {m.name}
      </b>
      <span className={s.cc}>{ccText(m)}</span>
      <svg className={s.check} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12l5 5 9-10" />
      </svg>
    </button>
  );

  // รุ่นของแบรนด์: กลุ่มตามชนิดรถ · เลิกขายแล้วอยู่ท้าย
  const groups: Array<{ name: string; items: Model[] }> = [];
  if (step && !term) {
    const current = pool.filter((m) => !m.discontinued);
    const cats = [...new Set(current.map((m) => m.category))].sort((a, b) => (CATEGORY_ORDER.indexOf(a) + 1 || 99) - (CATEGORY_ORDER.indexOf(b) + 1 || 99));
    for (const c of cats) groups.push({ name: CATEGORY_LABEL[c] ?? c, items: current.filter((m) => m.category === c) });
    const old = pool.filter((m) => m.discontinued);
    if (old.length) groups.push({ name: 'เลิกขายแล้ว', items: old });
  }
  let n = 0;

  return (
    <div key={step ?? 'brands'} className={s.step} data-dir={dir ?? undefined}>
      {step && (
        <button type="button" className={s.back} onClick={() => go(null)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          ทุกแบรนด์
        </button>
      )}
      <label className={s.search}>
        <SearchIcon />
        <input
          ref={box}
          type="search"
          maxLength={80}
          aria-label={step ? `ค้นรุ่น ${brandName(step)}` : 'ค้นรุ่นทุกแบรนด์'}
          placeholder={step ? `ค้นรุ่น ${brandName(step)}` : 'พิมพ์ค้นรุ่น ทุกแบรนด์'}
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              list.current?.querySelector<HTMLElement>('[role="option"]')?.focus();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (hits[0]) onPick(hits[0]);
            }
          }}
        />
      </label>

      {term ? (
        hits.length > 0 ? (
          <div ref={list} role="listbox" aria-labelledby={titleId} className={s.list} onKeyDown={(e) => moveFocus(e, list.current, { onTop: () => box.current?.focus() })}>
            {hits.map((m, i) => row(m, i, !step))}
          </div>
        ) : (
          <div className={s.miss} role="status">
            <span>ไม่มี “{q.trim()}” ในรายการ</span>
            <button type="button" className="btn btn-primary" onClick={() => requestFromSearch()}>
              ขอเพิ่มรุ่น “{q.trim()}”
            </button>
            <small className="muted">บันทึกรถได้เลย รุ่นขึ้น “รอทีมงานตรวจ” จนทีมงานเพิ่มเข้ารายการ</small>
          </div>
        )
      ) : step ? (
        <>
          <div ref={list} role="listbox" aria-labelledby={titleId} className={s.list} onKeyDown={(e) => moveFocus(e, list.current, { onTop: () => box.current?.focus() })}>
            {groups.map((g) => (
              <div key={g.name} role="group" aria-label={g.name} className={s.group}>
                <div className={s.groupName} aria-hidden="true">
                  {g.name}
                </div>
                {g.items.map((m) => row(m, n++, false))}
              </div>
            ))}
            {groups.length === 0 && <p className={s.none}>แบรนด์นี้ยังไม่มีรุ่นในรายการ</p>}
          </div>
          <div className={s.foot}>
            <button type="button" className={s.ask} onClick={() => onRequest(step, '')}>
              ไม่เจอรุ่นนี้ · ขอเพิ่มรุ่น
            </button>
          </div>
        </>
      ) : (
        <div className={s.scroll}>
          {shop.length > 0 && (
            <section className={s.section}>
              <h3 className={s.sub}>รุ่นที่ร้านใช้อยู่</h3>
              <div className={s.chips}>
                {shop.map((m) => (
                  <button key={m.id} type="button" className={s.chip} aria-pressed={m.id === selected} onClick={() => onPick(m)}>
                    {brandName(m.brandId)} {m.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          <section className={s.section}>
            <h3 className={s.sub}>แบรนด์</h3>
            <div className={s.brands}>
              {catalog.brands.map((b, i) => {
                const count = catalog.models.filter((m) => m.brandId === b.id && !m.discontinued).length;
                return (
                  <button key={b.id} type="button" className={s.brand} style={{ '--i': Math.min(i, 8) } as CSSProperties} onClick={() => go(b.id)}>
                    <b>{b.name}</b>
                    <small>{count} รุ่น</small>
                  </button>
                );
              })}
              <button type="button" className={s.brand} data-other onClick={() => onRequest(OTHER_BRAND, '')}>
                <b>แบรนด์อื่น</b>
                <small>ขอเพิ่ม</small>
              </button>
            </div>
          </section>
          {canClear && (
            <button type="button" className={s.clear} onClick={onClear}>
              ไม่ระบุรุ่น
            </button>
          )}
        </div>
      )}
    </div>
  );
}
