'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AssetPanel, AssetPopup, GearPopup } from '@/components/asset-popup';
import { visualKind } from '@/components/asset-visual';
import { CoverUpload } from '@/components/cover-upload';
import { Modal, PageSkeleton, Segmented } from '@/components/motion';
import { QrScanner } from '@/components/qr-scanner';
import { useMe } from '@/components/shell';
import { ConfirmButton, Empty, LoadFailed, Notice, PageHeader, useLoad } from '@/components/ui';
import { useScanResolver } from '@/components/use-scan';
import { VehicleTile } from '@/components/vehicle-chip';
import { api, type Asset, type AssetState, type AssetType } from '@/lib/api';
import { baht, dueText, overdueText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { vehicleModel } from '@/lib/vehicle';
import styles from './fleet.module.css';
import { useFleetQuery } from './use-fleet-query';
import { Busy } from '@/components/busy';
import { onlyDigits } from '@rental/core';
import { TextArea } from '@/components/fields';
import { typeOptions } from '@/lib/choices';
import { ColorPicker, Picker } from '@/components/picker';
import { initialChoice, ModelPicker, modelPayload, useCatalog, type ModelChoice } from './model-picker';
import { BulkAdd } from './bulk-add';

type Filter = 'all' | AssetState;
const FILTERS: Array<[Filter, string]> = [
  ['all', 'ทั้งหมด'],
  ['available', 'ว่าง'],
  ['rented', 'เช่าอยู่'],
  ['overdue', 'เลยกำหนด'],
  ['maintenance', 'ซ่อม'],
];

export default function FleetPageWrap() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <FleetPage />
    </Suspense>
  );
}

/** รถและของ (mock 8.W7 · 9.W2 · 10.W1) · กระเบื้องรูปตามประเภท + popup รายละเอียด */
function FleetPage() {
  const { me } = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const canEdit = me.role === 'owner' || me.role === 'manager';
  const assets = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data));
  const types = useLoad(() => api.get<AssetType[]>('/v1/asset-types').then((r) => r.data));
  const [filter, setFilter] = useState<Filter>('all');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  // ประเภทที่เลือกไว้ให้ตอนเปิดเพิ่มรถ (หน้าประเภทลิงก์มาที่ /fleet?add=one&type=… หลังเพิ่มประเภท)
  const [addType, setAddType] = useState<string | null>(null);
  // เพิ่มหลายคัน (การ์ดเตรียมร้านลิงก์มาที่ /fleet?add=bulk)
  const [bulk, setBulk] = useState(params.get('add') === 'bulk');
  // คันที่เพิ่มใน popup เพิ่มหลายคันรอบนี้ · ปิดด้วย × / Esc / พื้นหลัง ก็ยังบอกผล
  const bulkAdded = useRef(0);
  const closeBulk = (added: number) => {
    setBulk(false);
    bulkAdded.current = 0;
    if (added) setNotice({ kind: 'ok', text: `เพิ่มรถแล้ว ${added} คัน` });
  };
  const [openId, setOpenId] = useState<string | null>(params.get('asset'));
  const [fromScan, setFromScan] = useState(params.get('scan') === '1');
  const [gearId, setGearId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(params.get('edit'));
  const [scanning, setScanning] = useState(false);
  const [q, setQ] = useState('');
  const wide = useWide();

  const list = useMemo(() => assets.data ?? [], [assets.data]);
  const resolve = useScanResolver(list);
  const unitTypes = (types.data ?? []).filter((t) => t.tracking === 'unit');
  const qtyTypes = (types.data ?? []).filter((t) => t.tracking === 'quantity');
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: list.length, available: 0, rented: 0, overdue: 0, maintenance: 0 };
    for (const a of list) c[a.state]++;
    return c;
  }, [list]);
  const needle = q.trim().toLowerCase().replace(/[-\s]/g, '');
  const match = (a: Asset) => !needle || [a.code, a.plate, a.color, a.model, a.typeName].some((x) => x && x.toLowerCase().replace(/[-\s]/g, '').includes(needle));
  const shown = (filter === 'all' ? list : list.filter((a) => a.state === filter)).filter(match);
  // กระดานจัดตามรุ่น (ในแต่ละประเภท) แบบเดียวกับหน้าหลัก
  const groups = unitTypes.flatMap((t) => {
    const byModel = new Map<string, Asset[]>();
    for (const a of shown.filter((x) => x.assetTypeId === t.id)) {
      const m = vehicleModel(a);
      byModel.set(m, [...(byModel.get(m) ?? []), a]);
    }
    return [...byModel].map(([model, items]) => ({ key: `${t.id}:${model}`, type: t, model, items }));
  });
  const shownIds = groups.flatMap((g) => g.items.map((a) => a.id));

  // ลิงก์จาก popup (?edit / ?asset) · ทั้งเปิดหน้าใหม่และกดจากหน้าเดิม · ล้าง query หลังเปิด
  useFleetQuery(
    params,
    (i) => {
      if ('edit' in i) {
        setOpenId(null);
        setEditId(i.edit);
      } else {
        setEditId(null);
        setOpenId(i.asset);
        setFromScan(i.scan);
      }
    },
    () => router.replace('/fleet', { scroll: false }),
  );

  // ?add=bulk เปิดหน้าต่างเพิ่มหลายคัน (กดจากหน้าเดิมก็เปิด) แล้วล้าง query
  const addParam = params.get('add');
  // ?add=one&type=… เปิดหน้าต่างเพิ่มรถทีละคัน เลือกประเภท (และรุ่นตามประเภท) ไว้ให้
  const typeParam = params.get('type');
  useEffect(() => {
    if (addParam === 'bulk') setBulk(true);
    else if (addParam === 'one') {
      setAddType(typeParam);
      setAdding(true);
    } else return;
    router.replace('/fleet', { scroll: false });
  }, [addParam, typeParam, router]);

  // โหลดรายการรถหรือประเภทไม่ได้ → บอก + ลองใหม่ (เดิมประเภทล้มแล้ว skeleton ค้างตลอด · FIX-SET-04a)
  if (!assets.data || !types.data) {
    const err = assets.error ?? types.error;
    if (!err) return <PageSkeleton />;
    return (
      <LoadFailed
        what={assets.error ? 'รายการรถและของ' : 'ประเภทของให้เช่า'}
        error={err}
        onRetry={() => {
          void assets.reload();
          void types.reload();
        }}
      />
    );
  }
  const editing = list.find((a) => a.id === editId) ?? null;

  return (
    <>
      <PageHeader
        kicker={`${list.length} ชิ้น · ว่าง ${counts.available}`}
        title="รถและของ"
        actions={
          <>
            <button type="button" className="btn" onClick={() => setScanning(true)}>
              ⌗ สแกน QR
            </button>
            {canEdit && list.length > 0 && (
              <Link className="btn" href="/fleet/stickers">
                พิมพ์สติกเกอร์ QR
              </Link>
            )}
            {canEdit && unitTypes.length > 0 && (
              <>
                <button type="button" className="btn" onClick={() => {
                  setAddType(null);
                  setAdding(true);
                }}>
                  + เพิ่มรายชิ้น
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setBulk(true)}>
                  + เพิ่มหลายคัน
                </button>
              </>
            )}
          </>
        }
      />

      <Notice notice={notice ?? (assets.error ? { kind: 'danger', text: assets.error } : null)} />

      <div className={styles.tools}>
        {/* สถานะที่ไม่มีรถเลย (เช่น เลยกำหนด 0 · ซ่อม 0) ไม่ต้องมีแท็บ */}
        <Segmented label="กรองตามสถานะ" value={filter} onChange={setFilter} options={FILTERS.filter(([value]) => value === 'all' || value === filter || counts[value] > 0).map(([value, label]) => ({ value, label, count: counts[value] }))} />
        <input className={`input ${styles.search}`} type="search" aria-label="ค้นรหัส ทะเบียน หรือสี" placeholder="ค้นรหัส ทะเบียน สี" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className={styles.layout} data-panel={(wide && !!openId) || undefined}>
        <div className={styles.main}>
          {groups.length === 0 && (
            <section className="card">
              <Empty>
                {list.length === 0 ? (
                  <>
                    ยังไม่มีรถ/ของรายชิ้น{canEdit ? <> · ตั้งประเภทก่อนที่ <Link href="/settings/assets">ประเภทของให้เช่า</Link></> : ''}
                  </>
                ) : q.trim() ? (
                  'ไม่พบรถที่ค้น'
                ) : (
                  'ไม่มีรายการในสถานะนี้'
                )}
              </Empty>
            </section>
          )}

          {groups.length > 0 && (
            <section className="card card-body motion-swap">
              {groups.map(({ key, type, model, items }) => (
                <div key={key} className={styles.group}>
                  <h3>
                    {model}
                    <span>
                      {items.length} คัน · ว่าง {items.filter((a) => a.state === 'available').length} · {baht(type.pricePerDay)}/วัน
                    </span>
                  </h3>
                  <div className={styles.tiles}>
                    {items.map((a) => (
                      <VehicleTile
                        key={a.id}
                        v={a}
                        state={a.state}
                        pressed={openId === a.id}
                        label={tileLabel(a)}
                        onOpen={(id) => {
                          setFromScan(false);
                          setOpenId(id);
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
              <div className={styles.legend} aria-hidden="true">
                <span><i data-s="available" />ว่าง</span>
                <span><i data-s="rented" />เช่าอยู่</span>
                <span><i data-s="overdue" />เลยกำหนด</span>
                <span><i data-s="maintenance" />ซ่อม</span>
              </div>
            </section>
          )}

          {qtyTypes.length > 0 && (
            <section className="card">
              <div className="card-head">
                <h2>อุปกรณ์นับจำนวน</h2>
                <span className="muted" style={{ fontSize: 13 }}>
                  ปล่อยเช่าแล้วตัดสต็อกเอง · รับคืนแล้วคืนสต็อกเอง
                </span>
              </div>
              <ul className={styles.gearRows}>
                {qtyTypes.map((t) => (
                  <li key={t.id}>
                    <button type="button" className={styles.gearRow} onClick={() => setGearId(t.id)} aria-label={`ดูรายละเอียด ${t.name}`}>
                      <b>{t.name}</b>
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        {baht(t.pricePerDay)}/วัน
                      </span>
                      <span className={styles.chips}>
                        {t.variants.map((v) => (
                          <span key={v.id} className={`badge ${v.available > 0 ? 'badge-neutral' : 'badge-danger'}`}>
                            {v.label} {v.available}/{v.quantity}
                          </span>
                        ))}
                        {t.variants.length === 0 && <span className="muted">ยังไม่มีไซส์</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* จอกว้าง: รายละเอียดอยู่แผงขวา (ไม่ต้องเปิดหน้าต่างซ้อน) · จอแคบ: popup */}
        {wide === true && (
          <AssetPanel assetId={openId} ids={shownIds.includes(openId ?? '') ? shownIds : undefined} onNavigate={setOpenId} onClose={() => setOpenId(null)} fromScan={fromScan} />
        )}
      </div>

      {wide === false && (
        <AssetPopup assetId={openId} ids={shownIds.includes(openId ?? '') ? shownIds : undefined} onNavigate={setOpenId} onClose={() => setOpenId(null)} fromScan={fromScan} />
      )}
      <GearPopup typeId={gearId} onClose={() => setGearId(null)} />

      <Modal open={adding && canEdit && unitTypes.length > 0} onClose={() => setAdding(false)} title="เพิ่มรถ/ของรายชิ้น" width={640} labelledBy="add-asset-title">
        <AddAsset
          key={addType ?? ''}
          types={unitTypes}
          initialTypeId={addType}
          onDone={async (text, id) => {
            setNotice({ kind: 'ok', text });
            setAdding(false);
            await Promise.all([assets.reload(), types.reload()]);
            if (id) setEditId(id);
          }}
        />
      </Modal>

      <Modal open={bulk && canEdit && unitTypes.length > 0} onClose={() => closeBulk(bulkAdded.current)} title="เพิ่มรถหลายคัน" width={900} labelledBy="bulk-add-title">
        <BulkAdd
          types={unitTypes}
          assets={list}
          onCancel={closeBulk}
          // แต่ละรอบ: โหลดรถ/ประเภทใหม่ (ทะเบียนซ้ำ · ประเภทที่ยังไม่มีรถ ตรงกับของจริง) · หน้าต่างยังเปิดที่หน้าสำเร็จ
          onDone={async (r) => {
            bulkAdded.current += r.created.length;
            await Promise.all([assets.reload(), types.reload()]);
          }}
          onStickers={(ids, added, skipped) => {
            bulkAdded.current = 0;
            setBulk(false);
            // id ยาวคันละ ~37 ตัว: เกิน 100 คัน URL ยาวเกินที่ server รับ → ไม่ส่ง id หน้าสติกเกอร์เลือก "ยังไม่เคยพิมพ์" ให้เอง (คันใหม่ทั้งหมดอยู่ในนั้น)
            const q = new URLSearchParams(ids.length <= 100 ? { ids: ids.join(','), added: String(added) } : { added: String(added) });
            if (skipped) q.set('skipped', String(skipped));
            router.push(`/fleet/stickers?${q}`);
          }}
        />
      </Modal>

      <Modal open={!!editing} onClose={() => setEditId(null)} title={editing ? `แก้ไข ${editing.code}` : ''} width={760} labelledBy="edit-asset-title">
        {editing && (
          <EditAsset
            limited={!canEdit}
            asset={editing}
            type={unitTypes.find((t) => t.id === editing.assetTypeId)}
            onSaved={async (text) => {
              setNotice({ kind: 'ok', text });
              await assets.reload();
            }}
            onClose={() => setEditId(null)}
          />
        )}
      </Modal>

      <QrScanner
        open={scanning}
        onClose={() => setScanning(false)}
        onResult={async (text) => {
          const r = await resolve(text);
          if ('error' in r) return setNotice({ kind: 'danger', text: r.error });
          setScanning(false);
          setFromScan(true);
          setOpenId(r.asset.id);
        }}
      />
    </>
  );
}

/** บรรทัดเล็กใต้รหัสบนไทล์: เช่าอยู่ = ชื่อลูกค้า · เวลาคืน */
function tileLabel(a: Asset) {
  if (a.state === 'maintenance') return 'ซ่อม';
  if (!a.rentalId) return 'ว่าง';
  const who = a.customerName?.split(' ')[0] ?? '';
  if (a.state === 'overdue' && a.dueAt) return `${who} · ${overdueText(a.dueAt)}`;
  return `${who}${a.dueAt ? ` · ${dueText(a.dueAt)}` : ''}`;
}

/**
 * จอกว้างพอวางแผงขวา (เกิน 1100px) · null = ยังไม่รู้ (ยังไม่เปิดทั้ง popup และแผง กันเปิด popup แล้วสลับเป็นแผง)
 * ไม่มี matchMedia (เทสต์) = จอแคบ
 */
function useWide() {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return setWide(false);
    const m = window.matchMedia('(min-width: 1101px)');
    const on = () => setWide(m.matches);
    on();
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return wide;
}

function AddAsset({ types, initialTypeId, onDone }: { types: AssetType[]; initialTypeId?: string | null; onDone: (text: string, id?: string) => Promise<void> }) {
  const [typeId, setTypeId] = useState((types.find((t) => t.id === initialTypeId) ?? types[0])?.id ?? '');
  const catalog = useCatalog();
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice());
  const typeOf = types.find((t) => t.id === typeId);
  // รุ่นตามประเภท: เลือกไว้ให้ (ยังไม่แตะ = ไม่ส่ง · API ใช้รุ่นของประเภทเอง) · เปลี่ยนประเภทแล้วตามประเภทใหม่
  useEffect(() => {
    setChoice((c) => (c.modelTouched ? c : { ...initialChoice({ modelId: typeOf?.modelId }, catalog.data), year: c.year, yearTouched: c.yearTouched }));
  }, [typeOf?.modelId, catalog.data]);
  const typeRequest = !choice.modelTouched && typeOf?.modelRequestStatus === 'pending' ? typeOf.modelRequestName : null;
  const [plate, setPlate] = useState('');
  const [color, setColor] = useState('');
  const [odometer, setOdometer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const type = types.find((t) => t.id === typeId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const odo = odometer.trim() ? Number(odometer.replace(/[,\s]/g, '')) : undefined;
      if (odo !== undefined && (!Number.isInteger(odo) || odo < 0)) throw new Error('odometer');
      const m = modelPayload(choice, false);
      if (!m) throw new Error('model');
      const { data } = await api.post<{ id: string; code: string }>('/v1/assets', {
        assetTypeId: typeId,
        ...m,
        ...(plate.trim() ? { plate: plate.trim() } : {}),
        ...(color.trim() ? { color: color.trim() } : {}),
        ...(odo !== undefined ? { odometer: odo } : {}),
      });
      await onDone(`เพิ่มแล้ว · รหัส ${data.code} · ถ่ายรูปและพิมพ์สติกเกอร์ QR ได้เลย`, data.id);
    } catch (err) {
      setError(err instanceof Error && err.message === 'odometer' ? 'เลขไมล์ต้องเป็นตัวเลข' : err instanceof Error && err.message === 'model' ? 'เลือกรุ่นจากรายการ หรือกรอกชื่อรุ่นที่ขอเพิ่มให้ครบ' : messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="dialog-body" onSubmit={submit}>
      <div className={styles.formGrid}>
        <label className="field" style={{ gridColumn: '1 / -1' }}>
          ประเภท
          <Picker value={typeId} onChange={setTypeId} options={typeOptions(types)} title="เลือกประเภท" autoFocus />
        </label>
        <ModelPicker value={choice} onChange={setChoice} catalog={catalog.data} fromType={!!typeOf?.modelId} legacy={typeRequest} requestStatus={typeRequest ? 'pending' : null} shopModels={types.map((t) => t.modelId)} />
        <label className="field">
          ทะเบียน
          <input className="input" maxLength={20} value={plate} onChange={(e) => setPlate(e.target.value)} />
        </label>
        <label className="field">
          สี
          <ColorPicker value={color} onChange={setColor} />
        </label>
        <label className="field">
          เลขไมล์เริ่มต้น
          <input className="input" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(onlyDigits(e.target.value))} />
        </label>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        ระบบตั้งรหัสถัดไปให้เอง ({type?.codePrefix ?? ''}…) · ราคาใช้ตามประเภท {type ? baht(type.pricePerDay) : ''}/วัน · บันทึกแล้วตั้งรูปและพิมพ์ QR ต่อได้ทันที
      </p>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <button className="btn btn-primary btn-block" disabled={busy || !typeId}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
      </button>
    </form>
  );
}

/** แก้ไขรถ: ข้อมูล · รูปเฉพาะคัน · สติกเกอร์ QR (mock 9.W4 / 10.W1) */
/**
 * แก้ข้อมูลรถ · พนักงาน (limited) แก้ได้แค่เลขไมล์/หมายเหตุ ตามกฎฐานข้อมูล assets_staff_guard
 * เดิมพนักงานเห็นฟอร์มเต็มแล้วไปโดน forbidden_field ตอนบันทึก (FIX-SET-04b)
 */
function EditAsset({ asset, type, limited, onSaved, onClose }: { asset: Asset; type?: AssetType; limited?: boolean; onSaved: (text: string) => Promise<void>; onClose: () => void }) {
  const catalog = useCatalog();
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice(asset, catalog.data));
  // รายการรุ่นโหลดเสร็จทีหลัง: เติมแบรนด์/รุ่นเดิมของคันนี้ (ถ้ายังไม่ได้แตะ)
  useEffect(() => {
    if (catalog.data) setChoice((c) => (c.modelTouched ? c : { ...initialChoice(asset, catalog.data), year: c.year, yearTouched: c.yearTouched }));
  }, [catalog.data, asset]);
  const inCatalog = !!catalog.data?.models?.some((m) => m.id === asset.modelId);
  const [plate, setPlate] = useState(asset.plate ?? '');
  const [color, setColor] = useState(asset.color ?? '');
  const [odometer, setOdometer] = useState(asset.odometer === null ? '' : String(asset.odometer));
  const [notes, setNotes] = useState(asset.notes ?? '');
  const [marks, setMarks] = useState(asset.marks ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const odo = odometer.trim() ? Number(odometer.replace(/[,\s]/g, '')) : undefined;
      if (odo !== undefined && (!Number.isInteger(odo) || odo < 0)) throw new Error('odometer');
      const m = limited ? {} : modelPayload(choice, true);
      if (!m) throw new Error('model');
      await api.patch(`/v1/assets/${asset.id}`, {
        ...(limited ? {} : { ...m, plate: plate.trim(), color: color.trim(), marks: marks.trim() }),
        notes: notes.trim(),
        ...(odo !== undefined ? { odometer: odo } : {}),
      });
      await onSaved(`บันทึก ${asset.code} แล้ว`);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message === 'odometer' ? 'เลขไมล์ต้องเป็นตัวเลข' : err instanceof Error && err.message === 'model' ? 'เลือกรุ่นจากรายการ หรือกรอกชื่อรุ่นที่ขอเพิ่มให้ครบ' : messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    try {
      await api.post(`/v1/assets/${asset.id}/qr-token/rotate`);
      await onSaved(`ออก QR ใหม่ให้ ${asset.code} แล้ว · สติกเกอร์เดิมใช้ไม่ได้ทันที พิมพ์ใหม่แล้วติดแทน`);
    } catch (e) {
      setError(messageFor(e));
    }
  }

  return (
    <div className={`dialog-body ${limited ? '' : styles.editGrid}`}>
      {limited ? (
        <p className="muted" style={{ fontSize: 13 }}>
          พนักงานแก้ได้เฉพาะเลขไมล์และหมายเหตุ · รุ่น สี ทะเบียน รูป และ QR ให้เจ้าของหรือผู้จัดการแก้
        </p>
      ) : (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <b>รูปคันนี้</b>
        <CoverUpload
          target={{ assetId: asset.id }}
          mediaId={asset.coverMediaId}
          inherited={!asset.ownCover}
          kind={visualKind(asset.typeName)}
          color={asset.color}
          alt={`${asset.code} ${asset.typeName}`}
          onChanged={() => void onSaved(`อัปเดตรูป ${asset.code} แล้ว`)}
        />
        <span className="muted" style={{ fontSize: 12 }}>
          ไม่ตั้ง = ใช้รูปหน้าปกของ {type?.name ?? 'ประเภท'} (ตั้งที่ ตั้งค่า › ประเภทของให้เช่า) · ตั้งเฉพาะคันเมื่อสีต่างจากรูปหน้าปก
        </span>
        <div className={styles.qrBox}>
          <b>สติกเกอร์ QR</b>
          <span className="muted" style={{ fontSize: 12 }}>
            สติกเกอร์หาย/ถูกแกะ → ออก QR ใหม่ อันเดิมใช้ไม่ได้ทันที
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Link className="btn btn-sm" href={`/fleet/stickers?ids=${encodeURIComponent(asset.id)}`}>
              พิมพ์สติกเกอร์คันนี้
            </Link>
            <ConfirmButton label="ออก QR ใหม่" onConfirm={() => void rotate()} />
          </div>
        </div>
      </div>
      )}
      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className={styles.formGrid}>
          {!limited && (
            <>
          <ModelPicker value={choice} onChange={setChoice} catalog={catalog.data} legacy={!asset.modelId || (catalog.data && !inCatalog) ? asset.model : null}
            requestStatus={asset.modelRequestStatus}
            retired={!!asset.modelId && !!catalog.data && !inCatalog}
            typedBefore={asset.legacyModel}
          />
          <label className="field">
            สี
            <ColorPicker value={color} onChange={setColor} />
          </label>
          <label className="field">
            ทะเบียน
            <input className="input" maxLength={20} value={plate} onChange={(e) => setPlate(e.target.value)} />
          </label>
            </>
          )}
          <label className="field">
            เลขไมล์
            <input className="input" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(onlyDigits(e.target.value))} />
          </label>
        </div>
        {!limited && (
          <label className="field">
            จุดสังเกต (ไว้แยกคันที่หน้าตาเหมือนกัน)
            <TextArea max={200} value={marks} onChange={(v) => setMarks(v)} placeholder="เช่น สติกเกอร์ฉลามที่บังโคลนหลัง" />
          </label>
        )}
        <label className="field">
          หมายเหตุ (พนักงานเห็นใน popup)
          <textarea className="input" rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="เช่น หมวกกันน็อก 2 ใบอยู่ใต้เบาะ" />
        </label>
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-block card-foot" disabled={busy}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
        </button>
      </form>
    </div>
  );
}
