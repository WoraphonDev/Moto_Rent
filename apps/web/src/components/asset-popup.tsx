'use client';

import { CloseIcon, getCached, pageCacheOwner, putCached } from './ui';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { AssetImage, visualKind } from '@/components/asset-visual';
import { Modal, Skeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { api } from '@/lib/api';
import type { AssetDetail, GearDetail } from '@/lib/api-assets';
import { baht, dateText, dateTimeText, overdueText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { ColorDot } from '@/components/vehicle-chip';
import styles from './asset-popup.module.css';

const SLOT_LABEL: Record<string, string> = { front: 'หน้า', back: 'หลัง', left: 'ซ้าย', right: 'ขวา', odometer: 'ไมล์', fuel: 'น้ำมัน', damage: 'รอย' };
const STATE: Record<AssetDetail['state'], { label: string; cls: string }> = {
  available: { label: 'ว่าง', cls: 'badge-ok' },
  rented: { label: 'เช่าอยู่', cls: 'badge-info' },
  overdue: { label: 'เลยกำหนด', cls: 'badge-danger' },
  maintenance: { label: 'ซ่อม', cls: 'badge-neutral' },
  retired: { label: 'ปลดระวาง', cls: 'badge-neutral' },
};

/**
 * popup รถ 1 คัน · ชิ้นเดียวใช้ทุกหน้า (mock vehicle-chip) · คอม = กล่องกลางจอ · มือถือ = แผ่นเลื่อนขึ้นจากล่าง
 * - บนสุด: รหัส · จุดสี รุ่น · สี · สถานะ · ทะเบียน/สี/รุ่นเป็นช่องตัวโต (ใช้หารถในลาน)
 * - ids: รายการรถที่เลื่อนดูต่อได้ด้วย ‹ › (เช่น รถว่างทั้งหมดในหน้าปล่อยเช่า)
 * - onPick: ปุ่ม "เลือกคันนี้" (หน้าปล่อยเช่า) · actions: ปุ่มของหน้านั้นเอง (เช่น "เจอแล้ว") · ไม่ใส่ทั้งคู่ = ปุ่มตามสถานะ
 */
type AssetViewProps = {
  assetId: string | null;
  ids?: string[];
  onNavigate?: (id: string) => void;
  onClose: () => void;
  onPick?: (id: string) => void;
  picked?: boolean;
  fromScan?: boolean;
  actions?: (d: AssetDetail) => ReactNode;
};

/** popup รายละเอียดรถ (กลางจอ) */
export function AssetPopup(p: AssetViewProps) {
  const v = useAssetView(p);
  return (
    <Modal open={!!p.assetId} onClose={p.onClose} width={760} labelledBy="asset-popup-title" title={v.title} headExtra={v.headExtra}>
      {v.body}
    </Modal>
  );
}

/** แผงรายละเอียดรถในหน้า (หน้ารถและของบนจอกว้าง · mock แบบ 2 กระดาน + แผงขวา) · ไม่มีรถที่เลือก = ไม่แสดง */
export function AssetPanel(p: AssetViewProps) {
  const v = useAssetView({ ...p, compact: true });
  if (!p.assetId) return null;
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="asset-panel-title">
      <div className={styles.panelHead}>
        <h2 id="asset-panel-title">{v.title}</h2>
        {v.headExtra}
        <button type="button" className="icon-btn" aria-label="ปิดรายละเอียด" onClick={p.onClose}>
          <CloseIcon />
        </button>
      </div>
      {v.body}
    </section>
  );
}

const assetKey = (id: string) => `asset:${id}`;
const inflight = new Map<string, Promise<AssetDetail>>();
function fetchAssetDetail(id: string): Promise<AssetDetail> {
  // แยกตามคนที่เข้าระบบ · คำตอบของคนก่อนไม่ถูกเก็บไว้ใต้ชื่อคนใหม่
  const owner = pageCacheOwner();
  const k = `${owner}|${id}`;
  let p = inflight.get(k);
  if (!p) {
    // เริ่มใน then = ข้อผิดพลาดทุกแบบกลายเป็น promise ที่ล้ม (การโหลดล่วงหน้าต้องไม่ทำให้หน้าพัง)
    p = Promise.resolve()
      .then(() => api.get<AssetDetail>(`/v1/assets/${encodeURIComponent(id)}/detail`))
      .then((r) => {
      putCached(assetKey(id), r.data, owner);
      return r.data;
    });
    p.finally(() => inflight.delete(k)).catch(() => undefined);
    inflight.set(k, p);
  }
  return p;
}
/** แตะ/ชี้ไทล์รถ = เริ่มโหลดรายละเอียดไว้ก่อน (popup เปิดมาพร้อมข้อมูล) */
export function prefetchAsset(id: string) {
  if (getCached(assetKey(id)) === null) void fetchAssetDetail(id).catch(() => undefined);
}

function useAssetView({
  assetId,
  ids,
  onNavigate,
  onPick,
  picked,
  fromScan,
  actions,
  compact,
}: AssetViewProps & { compact?: boolean }) {
  const { me } = useMe();
  const [d, setD] = useState<AssetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  // โหลดเสร็จเร็ว (< 200ms) = ไม่ต้องโชว์ skeleton สีเทาแวบเดียว (ตัวการ "กระพริบ") · ช้ากว่านั้นค่อยโชว์
  // นับเวลาต่อคัน (เดิมนับตอน popup ยังปิด → เปิดคันแรกแล้ว skeleton โผล่ 1 เฟรม)
  const [slowFor, setSlowFor] = useState<string | null>(null);
  const slow = !!assetId && slowFor === assetId;
  useEffect(() => {
    if (!assetId) return;
    const t = setTimeout(() => setSlowFor(assetId), 200);
    return () => clearTimeout(t);
  }, [assetId]);

  useEffect(() => {
    if (!assetId) return;
    let alive = true;
    // เคยเปิด/โหลดล่วงหน้าไว้ = แสดงทันที แล้วค่อยอัปเดตเงียบ ๆ (ไม่มีกล่องว่างกระพริบ)
    setD(getCached<AssetDetail>(assetKey(assetId)));
    setError(null);
    setPhoto(null);
    fetchAssetDetail(assetId)
      .then((v) => alive && setD(v))
      .catch((e) => alive && setError(messageFor(e)));
    return () => {
      alive = false;
    };
  }, [assetId]);

  const idx = assetId && ids ? ids.indexOf(assetId) : -1;
  const go = (step: number) => {
    if (!ids || idx < 0) return;
    const next = ids[idx + step];
    if (next) onNavigate?.(next);
  };
  useEffect(() => {
    if (!assetId) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const a = d?.asset;
  const kind = a ? visualKind(a.typeName, a.tracking) : 'scooter';
  const st = d ? STATE[d.state] : null;
  const canManage = me.role === 'owner' || me.role === 'manager';
  const big = photo ?? a?.coverMediaId ?? null;
  const model = a ? a.model?.trim() || a.typeName : '';
  const multi = !!ids && ids.length > 1;

  let primary: ReactNode = null;
  if (d && a) {
    if (actions) primary = actions(d);
    else if (onPick)
      primary = (
        <button type="button" className="btn btn-primary" disabled={d.state !== 'available'} onClick={() => onPick(a.id)} data-autofocus>
          {picked ? 'เอาคันนี้ออก' : d.state === 'available' ? 'เลือกคันนี้' : 'คันนี้ไม่ว่าง'}
        </button>
      );
    else if (d.currentRental && d.currentRental.released === false)
      primary = (
        <Link className="btn btn-primary" href={`/rentals/${d.currentRental.id}/release`}>
          ไปถ่ายรูป / ปล่อยรถ
        </Link>
      );
    else if (d.currentRental)
      primary = (
        <Link className="btn btn-primary" href={`/rentals/${d.currentRental.id}#return`}>
          รับคืนคันนี้
        </Link>
      );
    else if (d.state === 'available')
      primary = (
        <Link className="btn btn-primary" href={`/checkout?asset=${encodeURIComponent(a.id)}`}>
          ปล่อยเช่าคันนี้
        </Link>
      );
  }

  const title = a ? (
    <span className={styles.title}>
      <span>{a.code}</span>
      <small>
        <ColorDot color={a.color} size={11} />
        {model}
        {a.color ? ` · ${a.color}` : ''}
      </small>
    </span>
  ) : (
    'กำลังโหลด…'
  );
  const headExtra = st && <span className={`badge ${st.cls}`}>{st.label}</span>;
  const body = (
    <>
      {error && <div className="alert alert-danger" style={{ margin: 16 }}>{error}</div>}
      {!d && !error && !slow && <div className={styles.grid} data-compact={compact || undefined} aria-busy="true" style={{ minHeight: 260 }} />}
      {!d && !error && slow && (
        <div className={styles.grid} data-compact={compact || undefined}>
          <Skeleton h={260} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} h={22} />
            ))}
          </div>
        </div>
      )}
      {d && a && (
        <div className={`${styles.grid} motion-swap`} data-compact={compact || undefined} key={a.id}>
          <div className={styles.gallery}>
            {fromScan && <span className="badge badge-info" style={{ alignSelf: 'flex-start' }}>สแกนจาก QR ที่รถ</span>}
            <AssetImage mediaId={big} kind={kind} color={a.color} alt={`${a.code} ${a.typeName}`} ratio={16 / 11} caption={photo ? 'สภาพตอนคืนล่าสุด' : a.coverMediaId ? (a.ownCover ? 'รูปคันนี้' : 'รูปหน้าปกของประเภท') : undefined} />
            {d.lastReturnPhotos.length > 0 && (
              <>
                <div className={styles.thumbs} role="group" aria-label="รูปสภาพตอนคืนล่าสุด">
                  <button type="button" className={styles.thumb} aria-pressed={!photo} onClick={() => setPhoto(null)}>
                    <AssetImage mediaId={a.coverMediaId} kind={kind} color={a.color} alt="หน้าปก" ratio={1} caption="หน้าปก" />
                  </button>
                  {d.lastReturnPhotos.map((p) => (
                    <button key={p.mediaId} type="button" className={styles.thumb} aria-pressed={photo === p.mediaId} onClick={() => setPhoto(p.mediaId)}>
                      <AssetImage mediaId={p.mediaId} kind={kind} alt={`สภาพตอนคืน ${SLOT_LABEL[p.slot] ?? p.slot}`} ratio={1} caption={SLOT_LABEL[p.slot] ?? p.slot} />
                    </button>
                  ))}
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  สภาพตอนคืนล่าสุด{d.lastReturnAt ? ` · ${dateTimeText(d.lastReturnAt)}` : ''}
                  {d.lastReturnByName ? ` · รับคืนโดย ${d.lastReturnByName}` : ''}
                </span>
              </>
            )}
          </div>

          <div className={styles.info}>
            <div className={styles.idf}>
              <div>
                <span>ทะเบียน</span>
                <b>{a.plate || '—'}</b>
              </div>
              <div>
                <span>สี</span>
                <b>
                  <ColorDot color={a.color} size={11} />
                  {a.color || '—'}
                </b>
              </div>
              <div>
                <span>รุ่น</span>
                <b>{model}</b>
              </div>
            </div>

            {a.marks && (
              <div className={styles.marks}>
                จุดสังเกต: <b>{a.marks}</b>
              </div>
            )}

            {d.currentRental && (
              <div className={styles.cur} data-overdue={d.state === 'overdue' || undefined}>
                <span>
                  <b>{d.state === 'overdue' ? overdueText(d.currentRental.dueAt) : 'เช่าอยู่'}</b> · {d.currentRental.customerName}
                  {d.currentRental.room ? ` · ห้อง ${d.currentRental.room}` : ''} · ครบคืน {dateTimeText(d.currentRental.dueAt)}
                </span>
                <Link className="btn btn-sm" href={`/rentals/${d.currentRental.id}`}>
                  เปิดสัญญา
                </Link>
              </div>
            )}

            <dl className={styles.kv}>
              <dt>ราคา</dt>
              <dd>
                <b>{baht(a.pricePerDay)}</b>/วัน
              </dd>
              {a.odometer !== null && (
                <>
                  <dt>ไมล์</dt>
                  <dd>{a.odometer.toLocaleString('en-US')} กม.</dd>
                </>
              )}
              {d.service.remainingKm !== null && d.service.intervalKm && (
                <>
                  <dt>น้ำมันเครื่อง</dt>
                  <dd>
                    <span className={styles.bar}>
                      <span className="motion-bar" style={{ width: `${Math.max(0, Math.min(100, (d.service.remainingKm / d.service.intervalKm) * 100))}%`, background: d.service.remainingKm < 300 ? 'var(--accent)' : 'var(--primary)' }} />
                    </span>
                    <span className="muted" style={{ fontSize: 12, color: d.service.remainingKm < 0 ? 'var(--danger-text)' : undefined }}>
                      {d.service.remainingKm >= 0 ? `อีก ${d.service.remainingKm.toLocaleString('en-US')} กม. ถึงรอบเปลี่ยน` : `เลยรอบมา ${(-d.service.remainingKm).toLocaleString('en-US')} กม.`}
                    </span>
                  </dd>
                </>
              )}
              {d.damage.length > 0 && (
                <>
                  <dt>รอยเดิม</dt>
                  <dd style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {d.damage.map((x, i) => (
                      <span key={i}>
                        <span className="badge badge-warn">{x.description}</span> <span className="muted" style={{ fontSize: 12 }}>{dateText(x.at)}</span>
                      </span>
                    ))}
                  </dd>
                </>
              )}
              {d.nextBooking && (
                <>
                  <dt>จองไว้</dt>
                  <dd>
                    {d.nextBooking.fullName} · รับ {dateTimeText(d.nextBooking.pickupAt)}
                  </dd>
                </>
              )}
              {a.notes && (
                <>
                  <dt>หมายเหตุ</dt>
                  <dd>{a.notes}</dd>
                </>
              )}
            </dl>

            {d.history.length > 0 && (
              <div>
                <b style={{ fontSize: 13 }}>ประวัติล่าสุด</b>
                <ul className={styles.hist}>
                  {d.history.map((h) => (
                    <li key={h.rentalId}>
                      <Link href={`/rentals/${h.rentalId}`}>
                        {dateText(h.startAt)}
                        {h.returnedAt ? `–${dateText(h.returnedAt)}` : ''} · {h.customerName}
                      </Link>
                      <span className="muted">{h.lateFee > 0 ? `คืนช้า ${baht(h.lateFee)}` : h.status === 'active' ? 'เช่าอยู่' : h.status === 'cancelled' ? 'ยกเลิก' : 'คืนปกติ'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
      {(d || multi) && (
        <div className={styles.foot}>
          {multi && (
            <>
              <button type="button" className="icon-btn" aria-label="คันก่อนหน้า" disabled={idx <= 0} onClick={() => go(-1)}>
                ‹
              </button>
              <button type="button" className="icon-btn" aria-label="คันถัดไป" disabled={idx < 0 || idx >= ids!.length - 1} onClick={() => go(1)}>
                ›
              </button>
            </>
          )}
          <span className={styles.pos}>{multi && idx >= 0 ? `${idx + 1} จาก ${ids!.length} ในรายการ` : ''}</span>
          {d && a && canManage && (
            <Link className="btn" href={`/maintenance?asset=${encodeURIComponent(a.id)}`}>
              ส่งซ่อม
            </Link>
          )}
          {d && a && canManage && (
            <Link className="btn" href={`/fleet?edit=${encodeURIComponent(a.id)}`}>
              แก้ไข / รูป / QR
            </Link>
          )}
          {primary && <span className={styles.primary}>{primary}</span>}
        </div>
      )}
    </>
  );
  return { title, headExtra, body };
}

/** popup อุปกรณ์นับจำนวน (mock 9.W3) · onPick(variantId) = ใส่ในรายการปล่อยเช่า */
export function GearPopup({ typeId, onClose, onPick }: { typeId: string | null; onClose: () => void; onPick?: (variantId: string) => void }) {
  const [d, setD] = useState<GearDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!typeId) return;
    setD(null);
    setError(null);
    api
      .get<GearDetail>(`/v1/asset-types/${encodeURIComponent(typeId)}/detail`)
      .then((r) => setD(r.data))
      .catch((e) => setError(messageFor(e)));
  }, [typeId]);
  return (
    <Modal open={!!typeId} onClose={onClose} width={780} labelledBy="gear-popup-title" title={d ? <>{d.type.name}{d.type.publicName && <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> · {d.type.publicName} (ลูกค้าเห็น)</span>}</> : 'กำลังโหลด…'}>
      {error && <div className="alert alert-danger" style={{ margin: 16 }}>{error}</div>}
      {!d && !error && (
        <div className={styles.grid}>
          <Skeleton h={220} />
          <Skeleton h={160} />
        </div>
      )}
      {d && (
        <div className={`${styles.grid} ${styles.gearGrid} motion-swap`}>
          <div className={styles.gallery}>
            <AssetImage mediaId={d.type.coverMediaId} kind="gear" alt={d.type.name} caption={d.type.coverMediaId ? 'หน้าปก' : undefined} />
            <span className="muted" style={{ fontSize: 12 }}>
              {baht(d.type.pricePerDay)}/วัน · ของนับจำนวนใช้รูปหน้าปกต่อประเภท
            </span>
          </div>
          <div className={styles.info}>
            <b style={{ fontSize: 13 }}>ไซส์และจำนวนที่ว่างตอนนี้</b>
            <ul className={`${styles.sizes} motion-list`}>
              {d.variants.map((v) => (
                <li key={v.id}>
                  <b className={styles.sizeLabel}>{v.label}</b>
                  <span className={styles.bar}>
                    <span className="motion-bar" style={{ width: `${v.quantity ? (v.available / v.quantity) * 100 : 0}%` }} />
                  </span>
                  <span className={styles.sizeCount}>
                    ว่าง {v.available} / {v.quantity}
                    {(v.out > 0 || v.booked > 0) && (
                      <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                        {v.out > 0 ? `ออกไป ${v.out}` : ''}
                        {v.out > 0 && v.booked > 0 ? ' · ' : ''}
                        {v.booked > 0 ? `จอง ${v.booked}` : ''}
                      </span>
                    )}
                  </span>
                  {onPick && (
                    <button type="button" className="btn btn-sm" disabled={v.available <= 0} onClick={() => onPick(v.id)}>
                      {v.available > 0 ? '+ เลือก' : 'หมด'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
