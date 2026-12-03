'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { visualKind } from '@/components/asset-visual';
import { CoverUpload } from '@/components/cover-upload';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad, useReady } from '@/components/ui';
import { PageSkeleton } from '@/components/motion';
import { api, ApiError, type AssetType, type AssetVariant } from '@/lib/api';
import type { StockAdjustment } from '@/lib/api-p2';
import { baht, dateTimeText, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './assets.module.css';
import { Busy } from '@/components/busy';
import { moneyInput, onlyDigits, suggestCodePrefix, TYPE_NAME_MAX, typeNameFromModel } from '@rental/core';
import { initialChoice, ModelPicker, modelPayload, NEW_MODEL, OTHER_BRAND, useCatalog, type Catalog, type ModelChoice } from '../../fleet/model-picker';
import { TextArea } from '@/components/fields';
import { emptyReason, ReasonPicker, reasonPayload, reasonReady, useReasons, type ReasonValue } from '@/components/reason-picker';

type NoticeT = { kind: 'ok' | 'danger'; text: string } | null;

/** ชื่อในร้านเป็นภาษาไทย และยังไม่ได้ตั้งชื่อที่ลูกค้าเห็น → ลูกค้าต่างชาติจะเห็นภาษาไทย */
const needsEnglish = (t: AssetType) => !t.publicName && /[\u0E00-\u0E7F]/.test(t.name);

/** ตั้งค่า · ประเภทของให้เช่า (mock 6.W3 / SAssetTypes) */
export default function AssetTypesPage() {
  const { me } = useMe();
  const canEdit = me.role === 'owner' || me.role === 'manager';
  // ฟอร์มแก้ประเภท/ราคา = ไม่ใช้ข้อมูลที่จำไว้ (ราคาเก่าในฟอร์มกดบันทึกแล้วทับราคาใหม่)
  const types = useLoad(() => api.get<AssetType[]>('/v1/asset-types').then((r) => r.data));
  // ประเภทที่เก็บเข้ากรุ (FIX-SET-03b) · ไว้นำกลับมาใช้
  const archived = useLoad(() => (canEdit ? api.get<Array<AssetType & { archivedAt: string | null }>>('/v1/asset-types?archived=1').then((r) => r.data) : Promise.resolve([])), [canEdit]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<NoticeT>(null);
  // ประเภทรถที่เพิ่งเพิ่ม → ปุ่ม "เพิ่มรถรุ่นนี้" (mock ขั้น 3)
  const [created, setCreated] = useState<AssetType | null>(null);
  const catalog = useCatalog();

  const list = types.data ?? [];
  const sel = list.find((t) => t.id === selected) ?? list[0] ?? null;
  const missingEnglish = list.filter(needsEnglish).length;
  // รหัสนำหน้าที่ใช้แล้ว (รวมประเภทที่เก็บเข้ากรุ · รหัสรถไม่ซ้ำทั้งร้าน)
  const usedPrefixes = [...list, ...(archived.data ?? [])].flatMap((t) => (t.codePrefix ? [t.codePrefix] : []));
  const typesReady = useReady(types.data !== null || types.error !== null);

  async function run(action: () => Promise<unknown>, ok: string) {
    setNotice(null);
    setCreated(null);
    try {
      await action();
      setNotice({ kind: 'ok', text: ok });
      await Promise.all([types.reload(), archived.reload()]);
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  if (!canEdit) {
    return (
      <div className={styles.page}>
        <PageHeader title="ประเภทของให้เช่า" />
        <Notice notice={{ kind: 'danger', text: 'เฉพาะเจ้าของร้านและผู้จัดการ' }} />
      </div>
    );
  }

  // รอรายการประเภทก่อนแสดงทั้งหน้า (คำเตือนชื่ออังกฤษและรายการโผล่พร้อมกัน ไม่ดันกันลงมา)
  if (!typesReady) return <PageSkeleton />;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker="ตั้งค่า · แก้ราคาแล้วมีผลกับสัญญาใหม่เท่านั้น · บันทึกในประวัติทุกครั้ง"
        title="ประเภทของให้เช่า"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
            {adding ? 'ปิดฟอร์ม' : '+ เพิ่มประเภท'}
          </button>
        }
      />
      {created ? (
        <div className={`alert alert-ok ${styles.created} ${styles.rise}`} role="status">
          <span>
            <b>เพิ่ม “{created.name}” แล้ว</b> · รหัส {created.codePrefix} · {baht(created.pricePerDay)}/วัน
          </span>
          <span className={styles.createdActions}>
            <Link className="btn btn-primary" href={`/fleet?add=one&type=${created.id}`}>
              {created.modelId || created.modelRequestId ? 'เพิ่มรถรุ่นนี้' : 'เพิ่มรถประเภทนี้'}
            </Link>
            <button type="button" className="btn" onClick={() => setCreated(null)}>
              ไว้ทีหลัง
            </button>
          </span>
        </div>
      ) : (
        <Notice notice={notice ?? (types.error ? { kind: 'danger', text: types.error } : null)} />
      )}
      {missingEnglish > 0 && (
        <div className="alert alert-warn" role="note">
          {missingEnglish} ประเภทยังไม่มีชื่อภาษาอังกฤษ · ลูกค้าต่างชาติบนหน้าจองออนไลน์จะเห็นเป็นภาษาไทย
        </div>
      )}

      {adding && (
        <NewType
          usedPrefixes={usedPrefixes}
          catalog={catalog.data}
          onCreated={async (t) => {
            setAdding(false);
            setSelected(t.id);
            if (t.tracking === 'unit') {
              setNotice(null);
              setCreated(t);
            } else setNotice({ kind: 'ok', text: `เพิ่ม “${t.name}” แล้ว · เพิ่มไซส์ด้านขวา` });
            await types.reload();
          }}
        />
      )}

      <div className={styles.cols}>
        <section className={`card ${styles.listCard}`}>
          <div className="card-head">
            <h2>
              ประเภททั้งหมด <span className="muted" style={{ fontWeight: 'var(--w-body)', fontSize: 13 }}>· {list.length}</span>
            </h2>
            <span className="muted" style={{ fontSize: 12 }}>เลือกเพื่อแก้ไข</span>
          </div>
          {types.data && list.length === 0 ? (
            <Empty>ยังไม่มีประเภท · เริ่มจาก “+ เพิ่มประเภท” เช่น Honda Click 125 (รายชิ้น) หรือ ตีนกบ (นับจำนวน)</Empty>
          ) : (
            <ul className={styles.list}>
              {list.map((t) => (
                <li key={t.id}>
                  <button type="button" className={styles.row} aria-pressed={sel?.id === t.id} onClick={() => setSelected(t.id)}>
                    <span className={styles.rowMain}>
                      <b>{t.name}</b>
                      {t.publicName ? (
                        <span className="muted">ลูกค้าเห็น: {t.publicName}</span>
                      ) : needsEnglish(t) && (
                        <span className="badge badge-warn" style={{ alignSelf: 'flex-start' }}>
                          ยังไม่ตั้งชื่ออังกฤษ · ลูกค้าเห็นภาษาไทย
                        </span>
                      )}
                      <TypeModelBadge type={t} catalog={catalog.data} />
                      <span className="muted">
                        {t.tracking === 'unit' ? `${t.codePrefix ?? ''}… · ${t.unitCount} ชิ้น` : `${t.variants.length} ไซส์ · ${t.variants.reduce((s, v) => s + v.quantity, 0)} ชิ้น`}
                        {t.deposit !== null ? ` · มัดจำ ${baht(t.deposit)}` : ''}
                      </span>
                    </span>
                    <span className={`badge ${t.tracking === 'unit' ? 'badge-info' : 'badge-warn'}`}>{t.tracking === 'unit' ? 'รายชิ้น' : 'นับจำนวน'}</span>
                    <b className={styles.price}>{baht(t.pricePerDay)}/วัน</b>
                    {t.listedOnMarketplace && <span className="badge badge-ok">Marketplace</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(archived.data ?? []).length > 0 && (
            <div className="card-body" style={{ borderTop: '1px solid var(--line-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b style={{ fontSize: 13 }}>เก็บเข้ากรุ ({archived.data!.length})</b>
              <span className="muted" style={{ fontSize: 12 }}>ไม่แสดงตอนปล่อยเช่า · ประวัติเดิมอยู่ครบ</span>
              {archived.data!.map((t) => (
                <span key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{t.name}</span>
                  <button type="button" className="btn btn-sm" aria-label={`นำกลับมาใช้ ${t.name}`} onClick={() => void run(() => api.patch(`/v1/asset-types/${t.id}`, { archived: false }), `นำ “${t.name}” กลับมาใช้แล้ว`)}>
                    นำกลับมาใช้
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {sel && (
          <aside className={styles.side}>
            {/* key รวมรุ่น: บันทึกรุ่นแล้วฟอร์มเริ่มใหม่ (ไม่ส่งรุ่นเดิมซ้ำทุกครั้งที่แก้ราคา) */}
            <EditType key={`${sel.id}:${sel.modelId ?? ''}:${sel.modelRequestId ?? ''}`} type={sel} catalog={catalog.data} run={run} />
            {sel.tracking === 'unit' && <ServiceInterval key={`si-${sel.id}`} type={sel} run={run} />}
            {sel.tracking === 'quantity' && <Variants key={`v-${sel.id}`} type={sel} run={run} />}
            {sel.tracking === 'unit' && (
              <section className="card">
                <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <span>
                    มี <b>{sel.unitCount}</b> ชิ้นในประเภทนี้ (รหัส {sel.codePrefix}01, {sel.codePrefix}02 …)
                  </span>
                  <Link className="btn btn-block" href="/fleet">
                    จัดการรถ/ของรายชิ้น →
                  </Link>
                </div>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** รุ่นของประเภท: แบรนด์ · รุ่น / รอทีมงานตรวจ / ทีมงานไม่เพิ่ม · ประเภทที่ไม่ผูกรุ่นไม่แสดงอะไร */
function modelLabel(id: string | null | undefined, catalog: Catalog | null): string | null {
  const m = id ? catalog?.models.find((x) => x.id === id) : undefined;
  if (!m) return null;
  const b = catalog?.brands.find((x) => x.id === m.brandId);
  return b ? `${b.name} · ${m.name}` : m.name;
}

function TypeModelBadge({ type, catalog }: { type: AssetType; catalog: Catalog | null }) {
  const style = { alignSelf: 'flex-start' as const };
  if (type.modelRequestStatus === 'pending')
    return (
      <span className="badge badge-warn" style={style}>
        {type.modelRequestName} · รุ่นรอทีมงานตรวจ
      </span>
    );
  if (type.modelRequestStatus === 'rejected')
    return (
      <span className="badge badge-danger" style={style}>
        ทีมงานไม่เพิ่มรุ่น · เลือกรุ่นใหม่
      </span>
    );
  const label = modelLabel(type.modelId, catalog);
  // รุ่นที่ทีมงานปิดใช้แล้ว: ระบบหยุดเติมรุ่นให้รถใหม่ของประเภทนี้
  if (type.modelId && catalog && !label)
    return (
      <span className="badge badge-neutral" style={style}>
        รุ่นถูกปิดใช้ · เลือกรุ่นใหม่ได้
      </span>
    );
  return label ? (
    <span className="badge badge-info" style={style}>
      {label}
    </span>
  ) : null;
}

const PREFIX_RE = /^[A-Z0-9]{1,4}-?$/;

/** ของนับจำนวนที่ร้านใช้บ่อย (แตะใส่ชื่อ) */
const QUICK_GEAR = ['ตีนกบ', 'หน้ากาก', 'ชูชีพ', 'หมวกกันน็อก', 'เว็ตสูท', 'เสื้อกันฝน'];

/** ชื่อแบรนด์/รุ่นของตัวเลือก (จากรายการ หรือที่พิมพ์ขอเพิ่ม) */
function choiceNames(c: ModelChoice, catalog: Catalog | null): { brand: string; model: string } | null {
  if (!catalog) return null;
  const brand = c.brandId === OTHER_BRAND ? c.otherBrand.trim() : (catalog.brands.find((b) => b.id === c.brandId)?.name ?? '');
  const model = c.modelId === NEW_MODEL || c.brandId === OTHER_BRAND ? c.newName.trim() : (catalog.models.find((m) => m.id === c.modelId)?.name ?? '');
  return model ? { brand, model } : null;
}

/**
 * เพิ่มประเภท (mock "เพิ่มประเภท: เลือกรุ่นจากรายการ" เจ้าของอนุมัติ 3 ธ.ค. 2569)
 * รถรายคัน: เลือกรุ่นรถ (ระบบเติมชื่อ + รหัสนำหน้าที่ไม่ซ้ำ · แก้ได้ · กรอกแค่ราคา) หรือ ตั้งชื่อเอง (หลายรุ่นราคาเดียว / ไม่ใช่รถ)
 * นับจำนวน: พิมพ์ชื่อ + ปุ่มชื่อที่ใช้บ่อย
 */
function NewType({ usedPrefixes, catalog, onCreated }: { usedPrefixes: string[]; catalog: Catalog | null; onCreated: (t: AssetType) => Promise<void> }) {
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [tracking, setTracking] = useState<'unit' | 'quantity'>('unit');
  const [byModel, setByModel] = useState(true);
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice());
  const [prefix, setPrefix] = useState('');
  const [prefixTouched, setPrefixTouched] = useState(false);
  // เพิ่มทุกครั้งที่ระบบเติมชื่อ/รหัสให้ → เล่นแสง "เพิ่งเติม" ใหม่ (ช่องที่ร้านแก้เองไม่เล่น)
  const [fillTick, setFillTick] = useState(0);
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // รหัสนำหน้า: กฎเดียวกับ server ^[A-Z0-9]{1,4}-?$ (FIX-SET-03a)
  const [prefixErr, setPrefixErr] = useState<string | null>(null);
  const picking = tracking === 'unit' && byModel;
  const names = picking ? choiceNames(choice, catalog) : null;
  const firstPrefix = names ? suggestCodePrefix(names.model, []) : '';

  // เลือกรุ่นแล้วเติมชื่อ/รหัสให้ (เฉพาะช่องที่ยังไม่ได้แก้เอง)
  function pick(c: ModelChoice) {
    setChoice(c);
    const n = choiceNames(c, catalog);
    if (!nameTouched) setName(n ? typeNameFromModel(n.brand, n.model) : '');
    if (!prefixTouched) setPrefix(n ? suggestCodePrefix(n.model, usedPrefixes) : '');
    if (n && (!nameTouched || !prefixTouched)) setFillTick((k) => k + 1);
    setPrefixErr(null);
  }

  // เปลี่ยนวิธีนับ: ล้างชื่อ/รหัสที่ระบบเติมไว้ (รีวิว: เคยติดชื่อรถไปเป็นชื่อของนับจำนวน)
  function switchTracking(t: 'unit' | 'quantity') {
    setTracking(t);
    if (!nameTouched) setName('');
    if (!prefixTouched) setPrefix('');
    if (t === 'unit' && byModel) pick(choice);
  }

  function switchMode(model: boolean) {
    setByModel(model);
    // สลับวิธี: ล้างชื่อ/รหัสที่ระบบเติมไว้ (ที่ร้านพิมพ์เองคงไว้)
    if (!nameTouched) setName('');
    if (!prefixTouched) setPrefix('');
    if (model) pick(choice);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const m = picking ? modelPayload(choice, false) : {};
    if (picking && (!m || !('modelId' in m || 'newModel' in m))) return setError('เลือกรุ่นจากรายการ หรือเลือก “ตั้งชื่อเอง”');
    if (!name.trim()) return setError('ใส่ชื่อประเภท');
    if (tracking === 'unit' && !PREFIX_RE.test(prefix.trim())) {
      setPrefixErr('ใช้ A–Z หรือตัวเลข 1–4 ตัว ตามด้วย - ได้ · ตัวอย่าง C-');
      document.getElementById('new-type-prefix')?.focus();
      return;
    }
    const minor = parseBaht(price);
    if (minor === null) return setError('ราคาต้องเป็นตัวเลข เช่น 250');
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<AssetType>('/v1/asset-types', {
        name: name.trim(),
        tracking,
        pricePerDay: minor,
        ...(tracking === 'unit' ? { codePrefix: prefix.trim() } : {}),
        ...(picking ? m : {}),
      });
      await onCreated(data);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  const auto = <span className={`badge badge-info ${styles.autoBadge}`}>ระบบเติมให้</span>;
  // แสง "เพิ่งเติม" เฉพาะช่องที่ระบบเติม · key เปลี่ยนเฉพาะตอนเลือกรุ่น (ไม่ใช่ตอนพิมพ์) จึงไม่เสียโฟกัส
  const fillName = picking && !nameTouched && fillTick > 0;
  const fillPrefix = picking && !prefixTouched && fillTick > 0;
  return (
    <form className={`card ${styles.form} ${styles.rise}`} onSubmit={submit}>
      <h2 style={{ fontSize: 16 }}>เพิ่มประเภทของให้เช่า</h2>
      <fieldset className={styles.modes}>
        <legend className="field" style={{ marginBottom: 6 }}>
          วิธีนับ
        </legend>
        <label className={styles.mode} data-on={tracking === 'unit'}>
          <input type="radio" name="tracking" checked={tracking === 'unit'} onChange={() => switchTracking('unit')} />
          <span>
            <b>รถรายคัน</b>
            <span className="muted">มีทะเบียน/รหัสทุกคัน เช่น รถ ATV</span>
          </span>
        </label>
        <label className={styles.mode} data-on={tracking === 'quantity'}>
          <input type="radio" name="tracking" checked={tracking === 'quantity'} onChange={() => switchTracking('quantity')} />
          <span>
            <b>นับจำนวน</b>
            <span className="muted">แยกไซส์ ไม่ต้องติดตามทีละชิ้น เช่น ตีนกบ หน้ากาก</span>
          </span>
        </label>
      </fieldset>
      {tracking === 'unit' && (
        <fieldset className={`${styles.modes} ${styles.rise}`}>
          <legend className="field" style={{ marginBottom: 6 }}>
            ประเภทนี้คือรถรุ่นไหน
          </legend>
          <label className={styles.mode} data-on={byModel}>
            <input type="radio" name="by-model" checked={byModel} onChange={() => switchMode(true)} />
            <span>
              <b>เลือกรุ่นรถ</b>
              <span className="muted">รุ่นเดียว ราคาเดียว</span>
            </span>
          </label>
          <label className={styles.mode} data-on={!byModel}>
            <input type="radio" name="by-model" checked={!byModel} onChange={() => switchMode(false)} />
            <span>
              <b>ตั้งชื่อเอง</b>
              <span className="muted">หลายรุ่นราคาเดียว หรือของที่ไม่ใช่รถ</span>
            </span>
          </label>
        </fieldset>
      )}
      {picking && (
        <div className={`${styles.formGrid} ${styles.rise}`}>
          <ModelPicker value={choice} onChange={pick} catalog={catalog} withYear={false} />
        </div>
      )}
      <div className={styles.formGrid}>
        <label className="field">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>ชื่อประเภท {picking && !nameTouched && name && auto}</span>
          <input
            key={`name-${fillTick}`}
            className={`input ${fillName ? styles.filled : ''}`}
            required
            maxLength={TYPE_NAME_MAX}
            placeholder={tracking === 'quantity' ? 'เช่น ตีนกบ' : picking ? 'เลือกรุ่นแล้วระบบเติมให้' : 'เช่น สกู๊ตเตอร์ 125'}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(true);
            }}
          />
          <span className="muted" style={{ fontSize: 12, fontWeight: 'var(--w-body)' }}>
            {tracking === 'quantity' ? 'ชื่อนี้ขึ้นในใบเช่า' : picking ? 'ชื่อนี้ขึ้นในใบเช่าและหน้าจอง · แก้ได้' : 'รุ่นของแต่ละคัน เลือกตอนเพิ่มรถ'}
          </span>
        </label>
        {tracking === 'unit' && (
          <label className="field">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>รหัสนำหน้า {picking && !prefixTouched && prefix && <span className={`badge badge-info ${styles.autoBadge}`}>ไม่ซ้ำ</span>}</span>
            <input
              key={`prefix-${fillTick}`}
              id="new-type-prefix"
              className={`input ${fillPrefix ? styles.filled : ''}`}
              required
              maxLength={5}
              placeholder="เช่น C-"
              value={prefix}
              aria-invalid={prefixErr ? true : undefined}
              aria-describedby={prefixErr ? 'new-type-prefix-err' : 'new-type-prefix-hint'}
              onChange={(e) => {
                setPrefix(e.target.value.toUpperCase());
                setPrefixTouched(true);
                setPrefixErr(null);
              }}
            />
            {prefixErr ? (
              <span id="new-type-prefix-err" className="field-error">
                {prefixErr}
              </span>
            ) : (
              <span id="new-type-prefix-hint" className="muted" style={{ fontSize: 12, fontWeight: 'var(--w-body)' }}>
                {picking && !prefixTouched && prefix && firstPrefix && firstPrefix !== prefix ? `“${firstPrefix}” ใช้กับประเภทอื่นแล้ว` : 'A–Z หรือตัวเลข 1–4 ตัว ตามด้วย - ได้'}
              </span>
            )}
          </label>
        )}
        <label className="field">
          ราคาต่อวัน (บาท)
          <input className="input" required inputMode="decimal" placeholder="250" value={price} onChange={(e) => setPrice(moneyInput(e.target.value))} />
        </label>
      </div>
      {tracking === 'quantity' && (
        <div className={styles.rise} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            แตะเพื่อใส่ชื่อที่ร้านใช้บ่อย
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {QUICK_GEAR.map((g) => (
              <button
                key={g}
                type="button"
                className={styles.chip}
                aria-pressed={name.trim() === g}
                onClick={() => {
                  setName(g);
                  setNameTouched(true);
                }}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกประเภท'}
      </button>
    </form>
  );
}

function EditType({ type, catalog, run }: { type: AssetType; catalog: Catalog | null; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [name, setName] = useState(type.name);
  // รุ่นของประเภท (รถรายคัน) · รายการรุ่นโหลดเสร็จทีหลัง: เติมรุ่นเดิมให้ถ้ายังไม่ได้แตะ
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice({ modelId: type.modelId }, catalog));
  useEffect(() => {
    if (catalog) setChoice((c) => (c.modelTouched ? c : initialChoice({ modelId: type.modelId }, catalog)));
  }, [catalog, type.modelId]);
  const suggested = modelLabel(type.suggestedModelId, catalog);
  const [publicName, setPublicName] = useState(type.publicName ?? '');
  const [price, setPrice] = useState(String(type.pricePerDay / 100));
  const [deposit, setDeposit] = useState(type.deposit === null ? '' : String(type.deposit / 100));
  const [error, setError] = useState<string | null>(null);
  const shown = publicName.trim() || name.trim() || type.name;
  const sample = type.tracking === 'quantity' ? type.variants[0]?.label : null;

  function save(e: FormEvent) {
    e.preventDefault();
    const p = parseBaht(price);
    const d = deposit.trim() ? parseBaht(deposit) : null;
    if (!name.trim()) return setError('ใส่ชื่อในร้าน');
    if (p === null || (deposit.trim() && d === null)) return setError('ราคาและมัดจำต้องเป็นตัวเลข');
    const m = type.tracking === 'unit' ? modelPayload(choice, true) : {};
    if (!m) return setError('เลือกรุ่นจากรายการ หรือกรอกชื่อรุ่นที่ขอเพิ่มให้ครบ');
    setError(null);
    void run(
      () => api.patch(`/v1/asset-types/${type.id}`, { name: name.trim(), publicName: publicName.trim() || null, pricePerDay: p, deposit: d, ...m }),
      `บันทึก “${name.trim()}” แล้ว`,
    );
  }

  return (
    <form className="card" onSubmit={save}>
      <div className="card-head">
        <h2>{type.name}</h2>
        <span className={`badge ${type.tracking === 'unit' ? 'badge-info' : 'badge-warn'}`}>{type.tracking === 'unit' ? 'รายชิ้น' : 'นับจำนวน'}</span>
      </div>
      <div className={`card-body ${styles.form}`}>
        <div className={styles.coverRow}>
          <CoverUpload
            target={{ assetTypeId: type.id }}
            mediaId={type.coverMediaId}
            kind={visualKind(type.name, type.tracking)}
            alt={type.name}
            onChanged={() => void run(async () => undefined, `อัปเดตรูปหน้าปก “${type.name}” แล้ว`)}
          />
          <span className="muted" style={{ fontSize: 12 }}>
            รูปหน้าปกใช้กับทุกคันในประเภทนี้ และบนหน้าจองของลูกค้า · คันที่สีต่างตั้งรูปเฉพาะคันได้ที่หน้า “รถและของ”
          </span>
        </div>
        {type.tracking === 'unit' && (
          <div className={styles.formGrid}>
            <ModelPicker
              value={choice}
              onChange={setChoice}
              catalog={catalog}
              withYear={false}
              legacy={type.modelRequestId ? type.modelRequestName : null}
              requestStatus={type.modelRequestStatus}
            />
            <span className="muted" style={{ gridColumn: '1 / -1', fontSize: 12 }}>
              ใช้เติมรุ่นตอนเพิ่มรถใหม่ · เปลี่ยนรุ่นของประเภทไม่เปลี่ยนรุ่นของรถที่มีอยู่ · ไม่เลือก = ตั้งชื่อเอง (หลายรุ่นราคาเดียว)
            </span>
            {suggested && !choice.modelTouched && (
              <div className="alert alert-info" style={{ gridColumn: '1 / -1', flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ flex: 1, minWidth: 180 }}>
                  รถทั้ง {type.unitCount} คันเป็น <b>{suggested}</b>
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void run(() => api.patch(`/v1/asset-types/${type.id}`, { modelId: type.suggestedModelId }), `“${type.name}” ใช้รุ่น ${suggested} แล้ว`)}
                >
                  ใช้รุ่นนี้
                </button>
              </div>
            )}
          </div>
        )}
        <label className="field">
          ชื่อในร้าน (พนักงานเห็น)
          <input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          ชื่อที่ลูกค้าเห็น (อังกฤษ)
          <input className="input" maxLength={60} placeholder="เช่น Wetsuit" value={publicName} onChange={(e) => setPublicName(e.target.value)} />
          <span className="muted" style={{ fontWeight: 'var(--w-body)', fontSize: 12 }}>
            ใช้บนหน้าจองออนไลน์ หน้าเซ็นสัญญา และ Marketplace · ว่างไว้ = ใช้ชื่อในร้าน
          </span>
        </label>
        <div className={styles.preview} aria-label="ตัวอย่างที่ลูกค้าเห็น">
          <span className="muted" style={{ fontSize: 12, fontWeight: 'var(--w-name)' }}>ตัวอย่างที่ลูกค้าเห็น</span>
          <div className={styles.previewItem} lang="en">
            <b>{shown}</b>
            {sample && <span className="muted"> size {sample}</span>}
            <div className="muted" style={{ fontSize: 13 }}>
              {baht(parseBaht(price) ?? type.pricePerDay)} / day
            </div>
          </div>
        </div>
        <div className={styles.formGrid}>
          <label className="field">
            ราคาต่อวัน (บาท)
            <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(moneyInput(e.target.value))} />
          </label>
          <label className="field">
            มัดจำ (บาท) <span className="muted" style={{ fontWeight: 'var(--w-body)' }}>ว่าง = ไม่เก็บ</span>
            <input className="input" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(moneyInput(e.target.value))} />
          </label>
        </div>
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-block">บันทึก</button>

        {/* Marketplace ยังไม่เปิดให้บริการ (FIX-SET-03d): สวิตช์แสดงเฉพาะประเภทที่เคยตั้งให้แสดงไว้ เพื่อปิดได้ */}
        {type.listedOnMarketplace && (
          <div className={styles.switchRow}>
            <span>
              <b>แสดงบน Marketplace</b>
              <span className="muted">Marketplace ยังไม่เปิดให้บริการ · ปิดไว้ได้</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked
              aria-label={`แสดง ${type.name} บน Marketplace`}
              className={styles.switch}
              onClick={() => void run(() => api.patch(`/v1/asset-types/${type.id}`, { listedOnMarketplace: false }), 'ไม่แสดงบน Marketplace แล้ว')}
            >
              <span className="sr-only">เปิด</span>
            </button>
          </div>
        )}
        <ArchiveType type={type} run={run} />
      </div>
    </form>
  );
}

/** เก็บประเภทเข้ากรุ (FIX-SET-03b) · ประเภทที่ยังมีรถใช้งาน server ไม่ยอม (ต้องปลดระวางก่อน) */
function ArchiveType({ type, run }: { type: AssetType; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function archive() {
    setError(null);
    try {
      await api.patch(`/v1/asset-types/${type.id}`, { archived: true });
      setAsk(false);
      await run(async () => undefined, `เก็บ “${type.name}” เข้ากรุแล้ว · ไม่แสดงตอนปล่อยเช่า`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'type_has_units') {
        setError(`ยังมีรถที่ใช้งาน ${String(e.data.units ?? '')} คันในประเภทนี้ · ปลดระวางทุกคันที่หน้า “รถและของ” ก่อน`);
      } else setError(messageFor(e));
    }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line-subtle)', paddingTop: 10 }}>
      {!ask ? (
        <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAsk(true)}>
          เก็บเข้ากรุ
        </button>
      ) : (
        <div className="alert alert-warn" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <span>เก็บ “{type.name}” เข้ากรุ: ไม่แสดงตอนปล่อยเช่า · ประวัติเดิมอยู่ครบ · นำกลับมาใช้ได้</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setAsk(false)}>
              ยกเลิก
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void archive()}>
              ยืนยันเก็บเข้ากรุ
            </button>
          </span>
        </div>
      )}
      {error && (
        <span role="alert" className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

function Variants({ type, run }: { type: AssetType; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [label, setLabel] = useState('');
  const [qty, setQty] = useState('');
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const adjustingVariant = type.variants.find((v) => v.id === adjusting) ?? null;

  // กรอกไซส์ผิดแจ้งตรงช่อง (FIX-SET-03c · เดิมกดแล้วเงียบ)
  const [fe, setFe] = useState<{ label?: string; qty?: string }>({});
  function add(e: FormEvent) {
    e.preventDefault();
    const n = Number(qty);
    const next = {
      label: !label.trim() || label.trim().length > 20 ? 'ใส่ชื่อไซส์ (ไม่เกิน 20 ตัว)' : undefined,
      qty: qty.trim() === '' || !Number.isInteger(n) || n < 0 ? 'ใส่จำนวนเป็นเลขเต็ม 0 ขึ้นไป' : undefined,
    };
    setFe(next);
    if (next.label || next.qty) return;
    void run(async () => {
      await api.post(`/v1/asset-types/${type.id}/variants`, { label: label.trim(), quantity: n });
      setLabel('');
      setQty('');
    }, `เพิ่มไซส์ ${label.trim()} แล้ว`);
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>ไซส์และจำนวน</h2>
        <span className="muted" style={{ fontSize: 12 }}>เปลี่ยนจำนวนผ่าน “ปรับสต็อก” เท่านั้น (มีเหตุผลและประวัติ)</span>
      </div>
      {type.variants.length === 0 ? (
        <Empty>ยังไม่มีไซส์ · เพิ่มด้านล่าง (ไม่มีไซส์ใช้ “—” ได้)</Empty>
      ) : (
        <ul className={styles.list}>
          {type.variants.map((v) => (
            <VariantRow key={v.id} v={v} active={adjusting === v.id} onAdjust={() => setAdjusting(adjusting === v.id ? null : v.id)} run={run} />
          ))}
        </ul>
      )}
      {adjustingVariant && <StockAdjust key={adjustingVariant.id} v={adjustingVariant} run={run} />}
      <form className={`card-body ${styles.addVariant}`} onSubmit={add}>
        <label className="field">
          ไซส์
          <input
            className="input"
            maxLength={20}
            placeholder="S / M / L / —"
            value={label}
            aria-invalid={fe.label ? true : undefined}
            aria-describedby={fe.label ? `vlabel-${type.id}-err` : undefined}
            onChange={(e) => {
              setLabel(e.target.value);
              setFe((f) => ({ ...f, label: undefined }));
            }}
          />
          {fe.label && (
            <span id={`vlabel-${type.id}-err`} className="field-error">
              {fe.label}
            </span>
          )}
        </label>
        <label className="field">
          จำนวน
          <input
            className="input"
            inputMode="numeric"
            value={qty}
            aria-invalid={fe.qty ? true : undefined}
            aria-describedby={fe.qty ? `vqty-${type.id}-err` : undefined}
            onChange={(e) => {
              setQty(onlyDigits(e.target.value));
              setFe((f) => ({ ...f, qty: undefined }));
            }}
          />
          {fe.qty && (
            <span id={`vqty-${type.id}-err`} className="field-error">
              {fe.qty}
            </span>
          )}
        </label>
        <button className="btn">+ เพิ่มไซส์</button>
      </form>
    </section>
  );
}

function VariantRow({ v, active, onAdjust, run }: { v: AssetVariant; active: boolean; onAdjust: () => void; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  // แก้ชื่อไซส์ (API มีอยู่แล้ว · FIX-SET-03b) · จำนวนเปลี่ยนผ่านปรับสต็อกเท่านั้น
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(v.label);
  const [err, setErr] = useState<string | null>(null);
  if (editing) {
    return (
      <li className={styles.variant}>
        <form
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start', width: '100%' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!label.trim() || label.trim().length > 20) return setErr('ใส่ชื่อไซส์ (ไม่เกิน 20 ตัว)');
            void run(() => api.patch(`/v1/asset-variants/${v.id}`, { label: label.trim() }), `เปลี่ยนชื่อไซส์เป็น ${label.trim()} แล้ว`).then(() => setEditing(false));
          }}
        >
          <label className="sr-only" htmlFor={`vrename-${v.id}`}>
            ชื่อไซส์ใหม่ของ {v.label}
          </label>
          <input
            id={`vrename-${v.id}`}
            className="input"
            style={{ flex: 1, minWidth: 120 }}
            maxLength={20}
            value={label}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? `vrename-${v.id}-err` : undefined}
            onChange={(e) => {
              setLabel(e.target.value);
              setErr(null);
            }}
          />
          <button className="btn btn-sm btn-primary">บันทึก</button>
          <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
            ยกเลิก
          </button>
          {err && (
            <span id={`vrename-${v.id}-err`} className="field-error" style={{ flexBasis: '100%' }}>
              {err}
            </span>
          )}
        </form>
      </li>
    );
  }
  return (
    <li className={styles.variant}>
      <b className={styles.vLabel}>{v.label}</b>
      <span className="muted" style={{ fontSize: 12 }}>
        ทั้งหมด {v.quantity} · ออกไป {v.out} · ว่าง {v.available}
      </span>
      <button type="button" className="btn btn-sm" aria-label={`แก้ชื่อไซส์ ${v.label}`} onClick={() => setEditing(true)}>
        แก้ชื่อ
      </button>
      <button type="button" className="btn btn-sm" aria-pressed={active} onClick={onAdjust}>
        ปรับสต็อก
      </button>
    </li>
  );
}

/** ทิศของการปรับ (เหตุผลเลือกแยกจากรายการของร้าน · ADR 0004 ขั้น 4) */
const MODES = [
  ['add', 'เพิ่ม'],
  ['remove', 'ตัดออก'],
  ['count', 'นับใหม่'],
] as const;
type Mode = (typeof MODES)[number][0];
/** เหตุผลตั้งต้นที่บอกทิศอยู่แล้ว: แตะเหตุผล = ตั้งทิศให้ (แตะครั้งเดียว) · เปลี่ยนทิศจนขัดกัน = ล้างเหตุผล */
const REASON_MODE: Record<string, Mode> = { ซื้อเพิ่ม: 'add', ของหาย: 'remove', ของชำรุด: 'remove', ตรวจนับใหม่: 'count' };

/** ปรับสต็อก (mock 2.01 / 2.W3) · ทุกครั้งต้องมีเหตุผลและเข้าประวัติ · ลดต่ำกว่าของที่ออกไปไม่ได้ */
function StockAdjust({ v, run }: { v: AssetVariant; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [mode, setMode] = useState<Mode>('add');
  const [amount, setAmount] = useState('1');
  const [why, setWhy] = useState<ReasonValue>(emptyReason);
  const reasons = useReasons();
  const labelOf = (id: string) => (Array.isArray(reasons.data) ? reasons.data.find((r) => r.id === id)?.label : undefined);
  const pickWhy = (v: ReasonValue) => {
    setWhy(v);
    const m = REASON_MODE[labelOf(v.reasonId) ?? ''];
    if (m) setMode(m);
  };
  const pickMode = (m: Mode) => {
    setMode(m);
    const want = REASON_MODE[labelOf(why.reasonId) ?? ''];
    if (want && want !== m) setWhy(emptyReason);
  };
  const history = useLoad(() => api.get<StockAdjustment[]>(`/v1/asset-variants/${v.id}/adjustments`).then((r) => r.data), [v.id, v.quantity]);
  const n = Number(amount);
  // นับใหม่ = ใส่จำนวนจริงที่นับได้ · อื่นๆ = ใส่จำนวนที่เพิ่ม/ลด
  const delta = mode === 'count' ? n - v.quantity : mode === 'add' ? n : -n;
  const next = v.quantity + delta;
  const valid = Number.isInteger(n) && n >= 0 && delta !== 0 && next >= v.out && reasonReady(why);

  return (
    <form
      className={`card-body ${styles.adjust}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void run(async () => {
          await api.post(`/v1/asset-variants/${v.id}/adjust`, { delta, ...reasonPayload(why) });
          setAmount(mode === 'count' ? String(next) : '1');
          setWhy(emptyReason);
        }, `ปรับไซส์ ${v.label}: ${v.quantity} → ${next} ชิ้น`);
      }}
    >
      <h3>ปรับสต็อกไซส์ {v.label}</h3>
      <div className={styles.reasons} role="radiogroup" aria-label="ทำอะไร">
        {MODES.map(([m, label]) => (
          <label key={m} className={styles.reason} data-on={mode === m}>
            <input type="radio" name={`mode-${v.id}`} checked={mode === m} onChange={() => pickMode(m)} />
            {label}
          </label>
        ))}
      </div>
      <label className="field">
        {mode === 'count' ? 'จำนวนที่นับได้จริง' : mode === 'add' ? 'เพิ่มกี่ชิ้น' : 'ตัดออกกี่ชิ้น'}
        <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      </label>
      <ReasonPicker kind="stock_adjust" value={why} onChange={pickWhy} max={200} />
      <p className={next < v.out ? 'alert alert-danger' : 'muted'} style={{ fontSize: 13 }} aria-live="polite">
        {Number.isInteger(n) && delta !== 0
          ? next < v.out
            ? `ลดเหลือ ${next} ไม่ได้ · ลูกค้าเช่าออกไปอยู่ ${v.out} ชิ้น`
            : `${v.quantity} → ${next} ชิ้น (${delta > 0 ? '+' : ''}${delta})`
          : 'ยังไม่มีการเปลี่ยนแปลง'}
      </p>
      <button className="btn btn-primary btn-block" disabled={!valid}>
        บันทึกการปรับสต็อก
      </button>
      {(history.data ?? []).length > 0 && (
        <ul className={styles.history} aria-label="ประวัติการปรับสต็อก">
          {history.data!.map((h) => (
            <li key={h.id}>
              <span className={h.delta > 0 ? 'badge badge-ok' : 'badge badge-danger'}>
                {h.delta > 0 ? '+' : ''}
                {h.delta}
              </span>{' '}
              {h.reason} <span className="muted">· {h.by} · {dateTimeText(h.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

/** รอบเปลี่ยนน้ำมันเครื่องของประเภทนี้ (เฟส 2) · บันทึกเปลี่ยนน้ำมันแล้วระบบตั้งรอบถัดไปให้เอง */
function ServiceInterval({ type, run }: { type: AssetType; run: (a: () => Promise<unknown>, ok: string) => Promise<void> }) {
  // API ส่ง serviceIntervalKm มาพร้อมประเภท (ชนิดข้อมูลกลางยังไม่มีช่องนี้)
  const current = (type as AssetType & { serviceIntervalKm?: number | null }).serviceIntervalKm ?? null;
  const [km, setKm] = useState(current?.toString() ?? '');
  const n = km.trim() === '' ? null : Number(km);
  const valid = n === null || (Number.isInteger(n) && n >= 100 && n <= 100_000);
  return (
    <form
      className={`card card-body ${styles.adjust}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void run(() => api.patch(`/v1/asset-types/${type.id}/service-interval`, { serviceIntervalKm: n }), n === null ? 'เลิกติดตามรอบน้ำมันเครื่องแล้ว' : `ตั้งรอบน้ำมันเครื่องทุก ${n.toLocaleString()} กม. แล้ว`);
      }}
    >
      <h3>รอบเปลี่ยนน้ำมันเครื่อง</h3>
      <label className="field">
        ทุกกี่ กม. <span className="muted" style={{ fontWeight: 'var(--w-body)' }}>(ว่าง = ไม่ติดตาม · ใช้แจ้งเตือนในหน้าซ่อมบำรุง)</span>
        <input className="input" inputMode="numeric" placeholder="เช่น 1000" value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} aria-invalid={!valid || undefined} />
      </label>
      <button className="btn" disabled={!valid || n === current}>
        บันทึกรอบ
      </button>
    </form>
  );
}
