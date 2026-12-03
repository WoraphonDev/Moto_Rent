'use client';

import { BULK_ADD_MAX, dropPlateIssues, nextCodes, parsePlateLines, type PlateItem } from '@rental/core';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Busy } from '@/components/busy';
import { Segmented } from '@/components/motion';
import { ColorPicker, Picker } from '@/components/picker';
import { useMe } from '@/components/shell';
import { useLoad } from '@/components/ui';
import { api, type Asset, type AssetType } from '@/lib/api';
import { typeOptions } from '@/lib/choices';
import { messageFor } from '@/lib/messages';
import { setupSteps, type SetupFacts } from '@/lib/shop-setup';
import { colorSwatch } from '@/lib/vehicle';
import { initialChoice, ModelPicker, modelPayload, NEW_MODEL, OTHER_BRAND, useCatalog, type ModelChoice } from './model-picker';
import styles from './bulk-add.module.css';

type Mode = 'plates' | 'count';

// ข้อความปัญหา · "ซ้ำบรรทัด N" นับตามบรรทัดที่พิมพ์ (ตรงกับเลขข้างกล่อง) ไม่ใช่ลำดับคัน
const ISSUE: Record<NonNullable<PlateItem['issue']>, (p: PlateItem, lineOf: Map<number, number>) => string> = {
  too_long: () => 'ยาวเกิน 20 ตัว · ข้าม',
  dup_line: (p, lineOf) => `ซ้ำบรรทัด ${lineOf.get(p.dupOf ?? 0) ?? p.dupOf} · ข้าม`,
  dup_existing: () => 'มีรถทะเบียนนี้ในร้านแล้ว · ข้าม',
};
const QUICK_COUNTS = [5, 10, 20];

export interface BulkResult {
  created: Array<{ id: string; code: string; plate: string | null }>;
  skipped: Array<{ plate: string; issue: string }>;
}

/**
 * เพิ่มรถหลายคันในครั้งเดียว (mock "ร้านเปิดใช้เอง" ส่วนที่ 2 · ปรับตาม mock ช–ฌ "เพิ่มรถหลายคัน" อนุมัติ 3 ธ.ค. 2569)
 * - วางทะเบียนทีละบรรทัด: ทุกบรรทัดบอกผลทันที (รหัสที่จะได้ / ซ้ำ / มีในร้านแล้ว) · ปุ่มลบบรรทัดที่ข้าม
 * - ยังไม่มีทะเบียน: − / + หรือปุ่มลัด · เห็นรหัสที่จะได้ครบ
 * - เพิ่มแล้วขึ้นหน้าสำเร็จ: เพิ่มประเภทที่ยังไม่มีรถต่อได้ · พิมพ์สติกเกอร์ทีเดียวทุกคันที่เพิ่มรอบนี้
 * ตรวจซ้ำก่อนส่ง (API ตรวจซ้ำอีกรอบตอนบันทึก)
 */
export function BulkAdd({
  types,
  assets,
  onDone,
  onCancel,
  onStickers,
}: {
  types: AssetType[];
  assets: Asset[];
  /** หลังบันทึกแต่ละรอบ (โหลดรถ/ประเภทใหม่) · หน้าต่างยังเปิดอยู่ที่หน้าสำเร็จ */
  onDone: (r: BulkResult) => Promise<void>;
  /** ปิดหน้าต่าง · added = จำนวนคันที่เพิ่มรอบนี้ทั้งหมด */
  onCancel: (added: number) => void;
  /** ไปพิมพ์สติกเกอร์ของทุกคันที่เพิ่มรอบนี้ */
  onStickers?: (ids: string[], added: number, skipped: number) => void;
}) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const [batch, setBatch] = useState<Array<BulkResult & { typeId: string }>>([]);
  const [phase, setPhase] = useState<'form' | 'done'>('form');
  const [round, setRound] = useState(0);
  const last = batch[batch.length - 1];

  if (phase === 'done' && last) {
    const all = batch.flatMap((b) => b.created);
    const doneTypes = new Set(batch.map((b) => b.typeId));
    const skipped = batch.reduce((s, b) => s + b.skipped.length, 0);
    return (
      <Done
        last={last}
        total={all.length}
        types={types.filter((t) => !doneTypes.has(t.id) || t.id === last.typeId)}
        onMore={(id) => {
          setTypeId(id);
          setRound((r) => r + 1);
          setPhase('form');
        }}
        onStickers={() => onStickers?.(all.map((c) => c.id), all.length, skipped)}
        onClose={() => onCancel(all.length)}
      />
    );
  }
  return (
    <BulkForm
      key={round}
      types={types}
      assets={assets}
      // ทะเบียนที่เพิ่งเพิ่มรอบก่อน (กันกรณีโหลดรถใหม่ไม่สำเร็จแล้วตรวจซ้ำด้วยข้อมูลเก่า)
      addedPlates={batch.flatMap((b) => b.created.map((c) => c.plate))}
      refocus={round > 0}
      typeId={typeId}
      setTypeId={setTypeId}
      onCancel={() => onCancel(batch.reduce((s, b) => s + b.created.length, 0))}
      onSaved={async (r) => {
        setBatch((b) => [...b, { ...r, typeId }]);
        await onDone(r);
        setPhase('done');
      }}
    />
  );
}

function BulkForm({
  types,
  assets,
  typeId,
  setTypeId,
  onCancel,
  onSaved,
  addedPlates,
  refocus,
}: {
  types: AssetType[];
  assets: Asset[];
  addedPlates: Array<string | null>;
  refocus: boolean;
  typeId: string;
  setTypeId: (id: string) => void;
  onCancel: () => void;
  onSaved: (r: BulkResult) => Promise<void>;
}) {
  const catalog = useCatalog();
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice());
  const typeOf = types.find((t) => t.id === typeId);
  // รุ่นตามประเภท (ยังไม่แตะ = ไม่ส่ง · API ใช้รุ่นของประเภทเอง)
  useEffect(() => {
    setChoice((c) => (c.modelTouched ? c : { ...initialChoice({ modelId: typeOf?.modelId }, catalog.data), year: c.year, yearTouched: c.yearTouched }));
  }, [typeOf?.modelId, catalog.data]);
  const typeRequest = !choice.modelTouched && typeOf?.modelRequestStatus === 'pending' ? typeOf.modelRequestName : null;
  const [color, setColor] = useState('');
  const [more, setMore] = useState(false);
  const [mode, setMode] = useState<Mode>('plates');
  const [text, setText] = useState('');
  const [count, setCount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // "เพิ่มรถต่อ": ฟอร์มใหม่ใน popup เดิม (Modal โฟกัสเองแค่ตอนเปิด) → โฟกัสช่องประเภทเอง
  useEffect(() => {
    if (!refocus) return;
    const id = requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus());
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const existing = useMemo(() => [...assets.map((a) => a.plate), ...addedPlates], [assets, addedPlates]);
  // รหัสที่ใช้ไปแล้วทั้งร้าน (รวมรถที่ปลดระวาง) · ตัวอย่างจะได้ตรงกับรหัสที่ระบบตั้งจริง
  const taken = useLoad(() => (typeId ? api.get<{ prefix: string; codes: string[] }>(`/v1/asset-types/${typeId}/codes`).then((r) => r.data) : Promise.resolve(null)), [typeId]);

  const lines = useMemo(
    () =>
      mode === 'plates'
        ? parsePlateLines(text, existing)
        : [],
    [mode, text, existing],
  );
  const items = useMemo(() => lines.flat(), [lines]);
  const n = mode === 'plates' ? items.filter((i) => !i.issue).length : Math.min(Number(count) || 0, BULK_ADD_MAX + 1);
  const problems = items.filter((i) => i.issue);
  const tooMany = n > BULK_ADD_MAX;
  const codes = useMemo(() => (taken.data ? nextCodes(taken.data.codes, taken.data.prefix, Math.min(n, BULK_ADD_MAX)) : []), [taken.data, n]);
  // รหัสของแต่ละคัน (ตามลำดับ no) · คันที่มีปัญหาไม่ได้รหัส
  const codeOf = useMemo(() => {
    const m = new Map<number, string | null>();
    let k = 0;
    for (const i of items) m.set(i.no, i.issue ? null : (codes[k++] ?? null));
    return m;
  }, [items, codes]);
  // บรรทัดที่พิมพ์ของแต่ละคัน (บอก "ซ้ำบรรทัด 2" ตามบรรทัดที่เห็น ไม่ใช่ลำดับคัน)
  const lineOf = useMemo(() => {
    const m = new Map<number, number>();
    lines.forEach((l, i) => l.forEach((it) => m.set(it.no, i + 1)));
    return m;
  }, [lines]);
  const rows = useMemo(
    () => (mode === 'plates' ? items.map((i) => ({ ...i, code: codeOf.get(i.no) ?? null, line: lineOf.get(i.no) ?? i.no })) : codes.map((code, i) => ({ no: i + 1, line: i + 1, plate: '', issue: null, code }))),
    [mode, items, codes, codeOf, lineOf],
  );

  const model = choice.modelId && choice.modelId !== NEW_MODEL ? catalog.data?.models.find((x) => x.id === choice.modelId) : undefined;
  const brand = model ? catalog.data?.brands.find((b) => b.id === model.brandId)?.name : undefined;
  const asking = choice.modelId === NEW_MODEL || choice.brandId === OTHER_BRAND;
  const modelName = model ? model.name : choice.newName.trim() || typeRequest || '–';
  const modelLine = model
    ? `${brand ?? ''} · ${model.name}`
    : asking
      ? `ขอเพิ่ม: ${choice.newName.trim() || '…'}`
      : typeRequest
        ? `${typeRequest} (รอทีมงานตรวจ)`
        : typeOf?.modelId && !catalog.data
          ? 'กำลังโหลดรุ่น…'
          : 'ยังไม่ระบุรุ่น';
  const modelSub = choice.modelTouched ? 'ใช้กับทุกคันรอบนี้' : typeOf?.modelId ? 'รุ่นตามประเภท · ทุกคัน' : 'ประเภทนี้ไม่ได้ระบุรุ่น · ใส่ได้ ไม่บังคับ';
  // ขอเพิ่มรุ่นยังกรอกไม่ครบ = เปิดช่องรุ่นค้างไว้ให้เห็น
  const open = more || (choice.modelTouched && !modelPayload(choice, false));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!n || tooMany || busy) return;
    setBusy(true);
    setError(null);
    try {
      const m = modelPayload(choice, false);
      if (!m) throw new Error('model');
      const { data } = await api.post<BulkResult>('/v1/assets/bulk', {
        assetTypeId: typeId,
        ...m,
        ...(color ? { color } : {}),
        ...(mode === 'plates' ? { plates: items.filter((i) => !i.issue).map((i) => i.plate) } : { count: n }),
      });
      await onSaved(data);
    } catch (err) {
      if (err instanceof Error && err.message === 'model') setMore(true);
      setError(err instanceof Error && err.message === 'model' ? 'เลือกรุ่นจากรายการ หรือกรอกชื่อรุ่นที่ขอเพิ่มให้ครบ' : messageFor(err));
      setBusy(false);
    }
  }

  const allDup = problems.length > 0 && problems.every((p) => p.issue !== 'too_long');
  const status = tooMany ? `เพิ่มได้ครั้งละไม่เกิน ${BULK_ADD_MAX} คัน` : `พร้อมเพิ่ม ${n} คัน${problems.length ? ` · มีปัญหา ${problems.length} บรรทัด` : ''}`;
  const swatch = color ? colorSwatch(color) : null;

  return (
    <form ref={formRef} className={`dialog-body ${styles.wrap}`} onSubmit={submit}>
      <div className={styles.grid}>
        <div className={styles.form}>
          <label className="field">
            ประเภท
            <Picker value={typeId} onChange={setTypeId} options={typeOptions(types)} title="เลือกประเภท" autoFocus />
          </label>

          {open ? (
            <div className={styles.more}>
              <ModelPicker value={choice} onChange={setChoice} catalog={catalog.data} fromType={!!typeOf?.modelId} legacy={typeRequest} requestStatus={typeRequest ? 'pending' : null} shopModels={types.map((t) => t.modelId)} />
              <label className="field">
                สี (ใช้กับทุกคัน ไม่บังคับ)
                <ColorPicker value={color} onChange={setColor} />
              </label>
              {modelPayload(choice, false) && (
                <button type="button" className={`btn btn-ghost btn-sm ${styles.fold}`} onClick={() => setMore(false)}>
                  ย่อ
                </button>
              )}
            </div>
          ) : (
            <button type="button" className={styles.summary} onClick={() => setMore(true)} aria-label={`รุ่นและสี: ${modelLine} · ${color ? `สี${color}` : 'ไม่ระบุสี'} · แตะเพื่อเปลี่ยน`}>
              <span className={styles.sumIcon} data-empty={!model && !asking && !typeRequest ? true : undefined} aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="5.5" cy="17" r="2.5" />
                  <circle cx="18.5" cy="17" r="2.5" />
                  <path d="M8 17h7.5l2-5H14l-1.5-4H10M15.5 12l1-4h2" />
                </svg>
              </span>
              <span className={styles.sumText}>
                <b>{modelLine}</b>
                <small>
                  {modelSub} · {color ? <i className={styles.dot} style={swatch ? { background: swatch } : undefined} data-none={!swatch || undefined} /> : null}
                  {color ? `สี${color}` : 'ไม่ระบุสี'}
                </small>
              </span>
              <span className={styles.sumAction}>{model || asking || typeRequest ? 'เปลี่ยน' : 'เลือกรุ่น'}</span>
            </button>
          )}

          <Segmented
            label="วิธีเพิ่ม"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'plates', label: 'วางทะเบียน' },
              { value: 'count', label: 'ยังไม่มีทะเบียน' },
            ]}
          />

          {mode === 'plates' ? (
            <>
              <PlateBox text={text} setText={setText} lines={lines} codeOf={codeOf} lineOf={lineOf} />
              {items.length > 0 && (
                <div className={styles.chips} aria-live="polite">
                  <span className="badge badge-ok">{n} คันพร้อม</span>
                  {problems.length > 0 && (
                    <span className="badge badge-warn">
                      {problems.length} {allDup ? 'ซ้ำ' : 'มีปัญหา'} · ข้าม
                    </span>
                  )}
                  {problems.length > 0 && (
                    <ul className="sr-only">
                      {problems.map((p) => (
                        <li key={p.no}>
                          บรรทัด {lineOf.get(p.no)} {p.plate}: {p.issue ? ISSUE[p.issue](p, lineOf) : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                  {problems.length > 0 && (
                    <button type="button" className={styles.link} onClick={() => setText(dropPlateIssues(text, existing))}>
                      {allDup ? 'ลบบรรทัดที่ซ้ำ' : 'ลบบรรทัดที่ข้าม'}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="field">
              <span id="bulk-count-l">จำนวนคัน</span>
              <div className={styles.count}>
                <button type="button" className={styles.step} aria-label="ลดจำนวนคัน" disabled={(Number(count) || 0) <= 1} onClick={() => setCount(String(Math.max(1, (Number(count) || 0) - 1)))}>
                  −
                </button>
                <input
                  className={styles.countInput}
                  inputMode="numeric"
                  aria-labelledby="bulk-count-l"
                  aria-describedby="bulk-count-max"
                  value={count}
                  placeholder="0"
                  onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 3))}
                />
                <button type="button" className={styles.step} aria-label="เพิ่มจำนวนคัน" disabled={(Number(count) || 0) >= BULK_ADD_MAX} onClick={() => setCount(String(Math.min(BULK_ADD_MAX, (Number(count) || 0) + 1)))}>
                  +
                </button>
              </div>
              <div className={styles.quick}>
                {QUICK_COUNTS.map((q) => (
                  <button key={q} type="button" className={styles.q} aria-pressed={Number(count) === q} onClick={() => setCount(String(q))}>
                    {q}
                  </button>
                ))}
                <span id="bulk-count-max" className="muted">
                  สูงสุด {BULK_ADD_MAX}
                </span>
              </div>
              {codes.length > 0 && !tooMany && (
                <>
                  <span className={styles.codesHead}>
                    รหัสที่จะได้ <span className="muted">· ทะเบียนเติมภายหลังในหน้ารถ</span>
                  </span>
                  <div className={styles.codes}>
                    {codes.map((c, i) => (
                      <span key={c} className={styles.code} style={{ '--i': Math.min(i, 12) } as CSSProperties}>
                        {c}
                      </span>
                    ))}
                  </div>
                  <p className={styles.tip}>
                    สติกเกอร์ QR ใช้รหัสรถ <b>พิมพ์ได้เลยไม่ต้องรอทะเบียน</b> · ได้ทะเบียนแล้วแตะรถในหน้ารถเพื่อเติม
                  </p>
                </>
              )}
            </div>
          )}
          <p className={`muted ${styles.note}`}>
            {taken.data && taken.data.codes.some((c) => c.toUpperCase().startsWith(taken.data!.prefix.toUpperCase())) ? 'รหัสรันต่อจากรถที่มีอยู่ · ' : ''}รูปรถถ่ายตอนปล่อยครั้งแรกได้ ไม่ต้องถ่ายตอนนี้
          </p>
        </div>

        <div className={styles.preview}>
          <div className={styles.previewHead}>
            <h3>ตรวจก่อนเพิ่ม</h3>
            <span className="muted">{status}</span>
          </div>
          {rows.length === 0 ? (
            <p className={`muted ${styles.empty}`}>{mode === 'plates' ? 'วางทะเบียนทางซ้าย แล้วรายการรถจะขึ้นที่นี่' : 'ใส่จำนวนคันทางซ้าย'}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>บรรทัด</th>
                    <th>รหัส</th>
                    <th>ทะเบียน</th>
                    <th>รุ่น</th>
                    <th>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, BULK_ADD_MAX + 20).map((r) => (
                    <tr key={r.no} data-issue={r.issue ? '' : undefined}>
                      <td className="muted">{r.line}</td>
                      <td>{r.code ?? (r.issue ? '–' : '…')}</td>
                      <td>{r.plate || <span className="muted">เติมภายหลัง</span>}</td>
                      <td>{r.issue ? '–' : modelName}</td>
                      <td>{r.issue ? ISSUE[r.issue](r, lineOf) : <span className="badge badge-ok">พร้อม</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={`muted ${styles.note}`}>แก้ทะเบียนทีละคันได้ภายหลังในหน้ารถ</p>
        </div>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <div className={styles.foot}>
        {tooMany && <span className={styles.over}>{status}</span>}
        <button type="button" className={`btn ${styles.cancel}`} onClick={onCancel}>
          ยกเลิก
        </button>
        <button className="btn btn-primary" disabled={busy || !typeId || !n || tooMany}>
          {busy ? (
            <Busy>กำลังเพิ่ม…</Busy>
          ) : n ? (
            <>
              เพิ่ม{' '}
              <span key={n} className={styles.num}>
                {n}
              </span>{' '}
              คัน
            </>
          ) : (
            'เพิ่มรถ'
          )}
        </button>
      </div>
    </form>
  );
}

/** ช่องทะเบียนทีละบรรทัด + ผลข้างแต่ละบรรทัด (เลขบรรทัด · ✓ รหัสที่จะได้ · ⚠ ซ้ำ) · ไม่ตัดบรรทัด ให้บรรทัดตรงกับผล */
function PlateBox({
  text,
  setText,
  lines,
  codeOf,
  lineOf,
}: {
  text: string;
  setText: (v: string) => void;
  lines: PlateItem[][];
  codeOf: Map<number, string | null>;
  lineOf: Map<number, number>;
}) {
  const gutter = useRef<HTMLSpanElement>(null);
  const tint = useRef<HTMLSpanElement>(null);
  const shown = text ? lines : [];
  const mark = (l: PlateItem[]): { kind: 'ok' | 'warn'; text: string } | null => {
    if (!l.length) return null;
    const bad = l.find((i) => i.issue);
    if (bad) {
      const t = bad.issue === 'dup_line' ? `ซ้ำบรรทัด ${lineOf.get(bad.dupOf ?? 0) ?? bad.dupOf}` : bad.issue === 'dup_existing' ? 'มีในร้านแล้ว' : 'ยาวเกิน 20';
      return { kind: 'warn', text: `⚠ ${t}` };
    }
    if (l.length > 1) return { kind: 'ok', text: `✓ ${l.length} คัน` };
    return { kind: 'ok', text: `✓ ${codeOf.get(l[0]!.no) ?? ''}`.trim() };
  };
  return (
    <label className="field">
      <span className={styles.labelRow}>
        <span>ทะเบียน ทีละบรรทัด</span>
        <span className="muted">วางจาก LINE ได้</span>
      </span>
      <span className={styles.box}>
        {/* ชั้นล่าง: พื้นของบรรทัดที่ข้าม · ชั้นบน (เหนือข้อความ): เลขบรรทัด + ผล มีพื้นทึบ ข้อความยาวไม่ทับ */}
        <span ref={tint} className={styles.gutter} aria-hidden="true">
          {(shown.length ? shown : [[]]).map((l, i) => (
            <span key={i} className={styles.gl} data-kind={mark(l)?.kind} />
          ))}
        </span>
        <span ref={gutter} className={`${styles.gutter} ${styles.front}`} aria-hidden="true">
          {(shown.length ? shown : [[]]).map((l, i) => {
            const m = mark(l);
            return (
              <span key={i} className={styles.gl} data-kind={m?.kind}>
                <span className={styles.no}>{i + 1}</span>
                {m && (
                  <span key={m.text} className={styles.mark}>
                    {m.text}
                  </span>
                )}
              </span>
            );
          })}
        </span>
        <textarea
          className={styles.plates}
          rows={7}
          wrap="off"
          spellCheck={false}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onScroll={(e) => {
            for (const g of [gutter.current, tint.current]) if (g) g.style.translate = `0 ${-e.currentTarget.scrollTop}px`;
          }}
          placeholder={'1กข 1234\n1กข 1235\n1กค 5501'}
        />
      </span>
    </label>
  );
}

/** หน้าสำเร็จ (mock ฌ): รหัสที่ได้ · ความคืบหน้าตั้งร้าน · ประเภทที่ยังไม่มีรถ → เพิ่มต่อ · พิมพ์สติกเกอร์ทุกคันรอบนี้ */
function Done({
  last,
  total,
  types,
  onMore,
  onStickers,
  onClose,
}: {
  last: BulkResult & { typeId: string };
  total: number;
  types: AssetType[];
  onMore: (typeId: string) => void;
  onStickers: () => void;
  onClose: () => void;
}) {
  const { me } = useMe();
  const owner = me?.role === 'owner';
  const setup = useLoad(() => (owner ? api.get<SetupFacts & { released: boolean }>('/v1/owner/setup').then((r) => r.data).catch(() => null) : Promise.resolve(null)), [owner]);
  const steps = setup.data && !setup.data.released ? setupSteps(setup.data) : null;
  const doneCount = steps?.filter((s) => s.done).length ?? 0;
  const next = steps?.find((s) => !s.done);
  const type = types.find((t) => t.id === last.typeId);
  const created = last.created;
  const empty = types.filter((t) => t.id !== last.typeId && t.tracking === 'unit' && t.unitCount === 0);
  const first = created[0]?.code;
  const end = created[created.length - 1]?.code;
  // ฟอร์มถูกถอดออก (ปุ่มที่กดหายไป) → ย้ายโฟกัสมาที่หัวข้อ ผู้ใช้โปรแกรมอ่านจอได้ยินผล · Tab ยังวนใน popup
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.focus();
  }, []);
  return (
    <div className={`dialog-body ${styles.done}`}>
      <div className={styles.doneHead}>
        <span className={styles.tick} aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5 9-10" />
          </svg>
        </span>
        <h3 ref={head} tabIndex={-1} className={styles.doneTitle}>
          เพิ่มแล้ว {created.length} คัน
        </h3>
        <span className="muted">
          {type?.name ?? ''}
          {first ? ` · ${first}${end && end !== first ? ` ถึง ${end}` : ''}` : ''}
          {last.skipped.length ? ` · ข้าม ${last.skipped.length} คัน (ทะเบียนซ้ำหรือยาวเกิน)` : ''}
        </span>
        {total > created.length && <span className="muted">รอบนี้เพิ่มแล้วทั้งหมด {total} คัน</span>}
      </div>

      {created.length > 0 && (
        <div className={styles.codes}>
          {created.map((c, i) => (
            <span key={c.id} className={`${styles.code} ${styles.codeOk}`} style={{ '--i': Math.min(i, 12) } as CSSProperties}>
              {c.code}
            </span>
          ))}
        </div>
      )}

      {steps && (
        <div className={styles.progress}>
          <div className={styles.progressHead}>
            <b>
              ตั้งร้าน {doneCount} จาก {steps.length}
            </b>
            {next && <span className="muted">ต่อไป: {next.title}</span>}
          </div>
          <div className={styles.bar} role="progressbar" aria-label="ความคืบหน้าการตั้งร้าน" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
            <span style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }} />
          </div>
        </div>
      )}

      {empty.length > 0 && (
        <section className={styles.emptyTypes} aria-labelledby="bulk-empty-types">
          <h4 id="bulk-empty-types">ประเภทที่ยังไม่มีรถ</h4>
          {empty.map((t) => (
            <div key={t.id} className={styles.emptyRow}>
              <span>
                <b>{t.name}</b>
                <small className="muted">{typeOptions([t])[0]!.hint ?? ''}</small>
              </span>
              <button type="button" className="btn btn-sm" onClick={() => onMore(t.id)} aria-label={`เพิ่มรถ ${t.name} ต่อ`}>
                เพิ่มรถต่อ
              </button>
            </div>
          ))}
        </section>
      )}

      <div className={styles.doneFoot}>
        {total > 0 && (
          <button type="button" className="btn btn-primary" onClick={onStickers}>
            พิมพ์สติกเกอร์ QR {total} ใบ
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          เสร็จ · กลับหน้ารถ
        </button>
      </div>
    </div>
  );
}
