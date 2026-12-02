'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMe } from '@/components/shell';
import { PageSkeleton, Skeleton, Tabs, useShowMore } from '@/components/motion';
import { Empty, Notice, PageHeader, useLoad, useReady } from '@/components/ui';
import { api, type Asset, type AssetState } from '@/lib/api';
import type { DueAsset, DueItem, MaintenanceKind, MaintenanceRecord, Urgency } from '@/lib/api-p2';
import { baht, dateText, parseBaht, timeText } from '@/lib/format';
import { MonthlyCost, prefetchMonthly } from './monthly-cost';
import { messageFor } from '@/lib/messages';
import { Fold } from '@/components/fold';
import styles from './maintenance.module.css';
import { Busy } from '@/components/busy';
import { DateInput } from '@/components/date-input';
import { TEXT_MAX, moneyInput } from '@rental/core';
import { TextArea } from '@/components/fields';

type NoticeT = { kind: 'ok' | 'danger'; text: string } | null;

const URGENCY_LABEL: Record<Urgency, string> = { overdue: 'ต้องทำเลย', soon: 'ใกล้ถึง', ok: 'ปกติ' };
const URGENCY_BADGE: Record<Urgency, string> = { overdue: 'badge-danger', soon: 'badge-warn', ok: 'badge-ok' };
const KIND_LABEL: Record<MaintenanceKind, string> = {
  oil: 'เปลี่ยนน้ำมันเครื่อง',
  tire: 'ยาง',
  brake: 'เบรก',
  repair: 'ซ่อม',
  insurance: 'ต่อ พ.ร.บ./ประกัน',
  tax: 'ต่อภาษี',
  other: 'อื่นๆ',
};
/** สภาพ/สถานะซ่อมที่เก็บไว้ (ไม่ใช่ “ว่างให้เช่า”) · UX-B01 */
const STATUS_LABEL = { available: 'สภาพพร้อมใช้', maintenance: 'ส่งซ่อมอยู่', retired: 'ปลดระวาง' } as const;
/** สถานะเช่าจริง (คำนวณจากสัญญา เหมือนหน้ารถ) · แสดงเมื่อสภาพพร้อมใช้เท่านั้น */
const RENT_LABEL: Partial<Record<AssetState, string>> = { available: 'ว่าง', rented: 'เช่าอยู่ ยังไม่คืน', overdue: 'เช่าอยู่ เลยกำหนดคืน' };

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** ข้อความของสิ่งที่ถึงกำหนด เช่น "น้ำมันเครื่อง · เลยรอบมา 120 กม." */
function dueText(i: DueItem): string {
  if (i.kind === 'oil') {
    return i.remaining <= 0 ? `น้ำมันเครื่อง · เลยรอบมา ${Math.abs(i.remaining).toLocaleString()} กม.` : `น้ำมันเครื่อง · อีก ${i.remaining.toLocaleString()} กม.`;
  }
  const name = i.kind === 'insurance' ? 'พ.ร.บ./ประกัน' : 'ภาษี';
  const on = dateText(String(i.dueAt));
  if (i.remaining < 0) return `${name} · หมดแล้ว ${Math.abs(i.remaining)} วัน (${on})`;
  if (i.remaining === 0) return `${name} · หมดวันนี้`;
  return `${name} · หมดใน ${i.remaining} วัน (${on})`;
}

export default function MaintenancePageWrap() {
  return (
    <Suspense fallback={null}>
      <MaintenancePage />
    </Suspense>
  );
}

/**
 * ซ่อมบำรุง แบบ 1 (mock maint · เลือก 25 พ.ย. 2569)
 * - แท็บ "คิวงาน": ซ้าย = คิวเรียงตามความด่วน (ต้องทำเลย → กำลังซ่อม → ใกล้ถึง · ปกติพับไว้) · ขวา = กำหนดของคันที่เลือก + ฟอร์มบันทึก + ประวัติ
 * - แท็บ "ค่าซ่อมรายเดือน": รายการเดือนซ้าย · สรุปเดือนขวา (4 ตัวเลข · แยกประเภท · 5 คันแรก · 6 เดือน · รายการทั้งหมด + CSV)
 */
function MaintenancePage() {
  const { me } = useMe();
  const params = useSearchParams();
  const router = useRouter();
  const canAdmin = me.role === 'owner' || me.role === 'manager';
  // ฟอร์มบันทึกงานซ่อมอิงเลขไมล์/สถานะรถ = ไม่ใช้ข้อมูลที่จำไว้
  const due = useLoad(() => api.get<{ today: string; assets: DueAsset[] }>('/v1/maintenance/due').then((r) => r.data));
  const records = useLoad(() => api.get<MaintenanceRecord[]>('/v1/maintenance').then((r) => r.data));
  const pageReady = useReady(due.data !== null || due.error !== null);
  const [tab, setTab] = useState<'queue' | 'monthly'>('queue');
  const [selected, setSelected] = useState<string | null>(null);
  const [formAsset, setFormAsset] = useState<string>('');
  const [historyAsset, setHistoryAsset] = useState<string>('');
  const [notice, setNotice] = useState<NoticeT>(null);
  // สถานะเช่าจริงจากหน้ารถ · ระหว่างโหลด/โหลดไม่ได้ = ไม่แสดง (ไม่เดา ไม่ค้างของเก่า)
  // เลขรุ่นคำขอ: คำตอบเก่าที่มาทีหลังจะไม่ทับคำตอบใหม่
  const [fleetData, setFleetData] = useState<Asset[] | null>(null);
  const fleetGen = useRef(0);
  const reloadFleet = useCallback(async () => {
    const gen = ++fleetGen.current;
    setFleetData(null);
    try {
      const { data } = await api.get<Asset[]>('/v1/assets');
      if (gen === fleetGen.current) setFleetData(data);
    } catch {
      if (gen === fleetGen.current) setFleetData(null);
    }
  }, []);
  useEffect(() => {
    void reloadFleet();
    return () => {
      fleetGen.current++;
    };
  }, [reloadFleet]);
  const rentState = useMemo(() => new Map((fleetData ?? []).map((a) => [a.id, a.state])), [fleetData]);
  // F06 · ลิงก์ “ส่งซ่อม” จากหน้ารถ (?asset=<id>) → เลือกรถในฟอร์มให้ · ไม่บันทึก/ไม่ส่งซ่อมเอง
  const [linkNote, setLinkNote] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const linkAsset = params.get('asset');
  const dueReady = !!due.data;
  useEffect(() => {
    if (!linkAsset || !due.data) return;
    const a = due.data.assets.find((x) => x.id === linkAsset);
    if (a) {
      setFormAsset(a.id);
      setLinkNote({ kind: 'ok', text: `เลือก ${a.code} จากหน้ารถให้แล้วในฟอร์มบันทึกงานซ่อม · ยังไม่ได้บันทึกหรือเปลี่ยนสถานะเป็นส่งซ่อม · ประวัติด้านล่างยังแสดงทุกคัน` });
    } else {
      setFormAsset('');
      setLinkNote({ kind: 'warn', text: 'ไม่พบรถจากลิงก์ (อาจถูกลบ ปลดระวาง หรือไม่ใช่ของร้านนี้) · เลือกรถเองในฟอร์ม' });
    }
    router.replace('/maintenance', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkAsset, dueReady]);

  const assets = due.data?.assets ?? [];
  // คิวงาน: ต้องทำเลย → กำลังซ่อม → ใกล้ถึง · ปกติพับไว้
  const inRepair = assets.filter((a) => a.status === 'maintenance');
  const groups = [
    { key: 'overdue', title: 'ต้องทำเลย', tone: 'danger', list: assets.filter((a) => a.status !== 'maintenance' && a.urgency === 'overdue') },
    { key: 'repair', title: 'กำลังซ่อม', tone: 'neutral', list: inRepair },
    { key: 'soon', title: 'ใกล้ถึง', tone: 'warn', list: assets.filter((a) => a.status !== 'maintenance' && a.urgency === 'soon') },
  ];
  const normal = assets.filter((a) => a.status !== 'maintenance' && a.urgency === 'ok');
  const pick = assets.find((a) => a.id === selected) ?? null;
  const fleetById = useMemo(() => new Map((fleetData ?? []).map((a) => [a.id, a])), [fleetData]);

  /** คืน true เมื่อบันทึกสำเร็จ (ฟอร์มล้างช่องเฉพาะตอนสำเร็จ) */
  async function run(action: () => Promise<unknown>, ok: string): Promise<boolean> {
    setNotice(null);
    try {
      await action();
      setNotice({ kind: 'ok', text: ok });
      await Promise.all([due.reload(), records.reload(), reloadFleet()]);
      return true;
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      return false;
    }
  }

  const month = (due.data?.today ?? localToday()).slice(0, 7);
  const monthCost = useMemo(() => {
    const m = new Map<string, { code: string; cost: number; n: number }>();
    for (const r of records.data ?? []) {
      if (!r.performedOn.startsWith(month)) continue;
      const x = m.get(r.assetId) ?? { code: r.code, cost: 0, n: 0 };
      x.cost += r.cost;
      x.n += 1;
      m.set(r.assetId, x);
    }
    return [...m.values()].sort((a, b) => b.cost - a.cost);
  }, [records.data, month]);

  const history = (records.data ?? []).filter((r) => !historyAsset || r.assetId === historyAsset);
  const histMore = useShowMore(history, 5);
  const monthTotal = monthCost.reduce((s, x) => s + x.cost, 0);

  /** เลือกงานในคิว: รายละเอียดคันนั้นขวา · ฟอร์มเลือกรถให้ · ประวัติของคันนั้น */
  function choose(a: DueAsset) {
    setSelected(a.id);
    setFormAsset(a.id);
    setHistoryAsset(a.id);
  }
  const row = (a: DueAsset) => {
    const top = a.items.find((i) => i.urgency !== 'ok') ?? a.items[0];
    const rent = rentState.get(a.id);
    const f = fleetById.get(a.id);
    const busy = a.status === 'available' && (rent === 'rented' || rent === 'overdue');
    return (
      <li key={a.id}>
        <button type="button" className={styles.qRow} aria-current={selected === a.id || undefined} onClick={() => choose(a)}>
          <b className={styles.qCode} data-urgency={a.status === 'maintenance' ? 'repair' : a.urgency}>
            {a.code}
          </b>
          <span className={styles.qText}>
            <span>{a.status === 'maintenance' ? 'ส่งซ่อมอยู่ · ยังไม่ให้เช่า' : top ? dueText(top) : 'ยังไม่ได้ตั้งกำหนด'}</span>
            <small>
              {a.typeName}
              {a.model ? ` · ${a.model}` : ''}
              {a.status === 'available' && rent && RENT_LABEL[rent] ? ` · ${RENT_LABEL[rent]}` : ''}
              {busy && f?.dueAt ? ` · คืน ${timeText(f.dueAt)} · ทำได้หลังรับคืน` : ''}
            </small>
          </span>
        </button>
      </li>
    );
  };

  // รอคิวงานและรายการซ่อมครบก่อนแสดงทั้งหน้า (แผงรายละเอียดไม่กระโดดตามความสูงของคิว)
  if (!pageReady) return <PageSkeleton />;

  // ร้านที่ยังไม่มีรถ: ไม่มีคิว/ฟอร์ม/ประวัติให้ใช้ → เหลือบรรทัดเดียว
  if (due.data && assets.length === 0)
    return (
      <div className={styles.page}>
        <PageHeader kicker="เตือนก่อนถึงกำหนด · ค่าซ่อมเข้ารายงานกำไรต่อคัน" title="ซ่อมบำรุง" />
        <div className="card card-body">
          <Empty>
            ยังไม่มีรถในร้าน · เพิ่มรถก่อนที่ <Link href="/fleet">รถและของ</Link> แล้วงานซ่อมจะขึ้นที่นี่
          </Empty>
        </div>
      </div>
    );

  return (
    <div className={styles.page}>
      <PageHeader
        kicker="เตือนก่อนถึงกำหนด · ค่าซ่อมเข้ารายงานกำไรต่อคัน"
        title="ซ่อมบำรุง"
        actions={
          <a
            className="btn btn-primary"
            href="#record"
            onClick={(e) => {
              e.preventDefault();
              setTab('queue');
              setSelected(null);
              setFormAsset('');
              // แท็บค่าซ่อมรายเดือนยังไม่มีฟอร์ม · รอวาดแท็บคิวงานก่อนแล้วค่อยเลื่อนลง
              setTimeout(() => document.getElementById('record')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
            }}
          >
            + บันทึกงานซ่อม
          </a>
        }
      />
      <Notice notice={notice ?? (due.error ? { kind: 'danger', text: due.error } : null)} />
      {linkNote && (
        <div className={`alert alert-${linkNote.kind}`} role="status" style={{ display: 'flex', gap: 8, alignItems: 'start' }}>
          <span style={{ flex: 1 }}>{linkNote.text}</span>
          <button type="button" className="btn btn-sm" aria-label="ปิดข้อความ" onClick={() => setLinkNote(null)}>
            ✕
          </button>
        </div>
      )}

      {/* แตะ/ชี้แท็บ = เริ่มโหลดค่าซ่อมรายเดือนไว้ก่อน (กดแล้วขึ้นพร้อมข้อมูล ไม่มี skeleton แวบ) */}
      <div onPointerOver={prefetchMonthly} onPointerDown={prefetchMonthly} onFocusCapture={prefetchMonthly} style={{ display: 'contents' }}>
      <Tabs
        label="มุมมองงานซ่อม"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'queue', label: 'คิวงาน' },
          { value: 'monthly', label: 'ค่าซ่อมรายเดือน' },
        ]}
      />
      </div>

      {tab === 'monthly' ? (
        <MonthlyCost />
      ) : (
        <>
          <div className={styles.strip}>
            <span>
              งานค้าง <b>{groups.reduce((s, g) => s + g.list.length, 0)}</b>
            </span>
            <span>
              ค่าซ่อม {monthLabel(month)} <b>{baht(monthTotal)}</b>
            </span>
            <span>
              ส่งซ่อมอยู่ <b>{inRepair.length} คัน</b>
            </span>
          </div>

          <div className={styles.md} data-sel={pick ? '' : undefined}>
            <section className={`card ${styles.queue}`} aria-label="คิวงานซ่อม">
              {!due.data && !due.error && (
                <div className={styles.skel}>
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} h={52} />
                  ))}
                </div>
              )}
              {due.data && groups.every((g) => g.list.length === 0) && <Empty>ไม่มีงานค้าง · รถทุกคันอยู่ในกำหนด</Empty>}
              {groups
                .filter((g) => g.list.length > 0)
                .map((g) => (
                  <div key={g.key} className={styles.qGroup}>
                    <h3>
                      <span className={`badge badge-${g.tone}`}>{g.title}</span> <span className="muted">{g.list.length} คัน</span>
                    </h3>
                    <ul>{g.list.map(row)}</ul>
                  </div>
                ))}
              {normal.length > 0 && (
                // เจ้าของ 27 พ.ย.: กดดูรายละเอียด = popup · เลือกคันแล้วปิด popup ให้เห็นรายละเอียดคันนั้น
                <Fold plain className={styles.qNormalRow} title={`ปกติ ${normal.length} คัน`} summary="ยังไม่ถึงกำหนด · กดเพื่อดูรายคัน">
                  {(close) => (
                    <ul className={styles.qNormalList} onClick={close}>
                      {normal.map(row)}
                    </ul>
                  )}
                </Fold>
              )}
            </section>

            <div className={styles.detail}>
              {pick && (
                <>
                  <button type="button" className={`btn btn-sm ${styles.backBtn}`} onClick={() => setSelected(null)}>
                    ← คิวงาน
                  </button>
                  <DueCard
                    key={pick.id}
                    asset={pick}
                    canAdmin={canAdmin}
                    rent={rentState.get(pick.id)}
                    onRecord={() => document.getElementById('record')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    run={run}
                  />
                </>
              )}
              <RecordForm
                key={pick?.id ?? 'none'}
                assets={assets}
                assetId={formAsset}
                setAssetId={setFormAsset}
                initialKind={pick ? suggestKind(pick) : undefined}
                today={due.data?.today ?? localToday()}
                run={run}
              />

              {/* ยังไม่เคยบันทึกงานซ่อมเลย = ไม่ต้องมีการ์ดประวัติว่าง ๆ */}
              {(records.data?.length ?? 0) > 0 && (
              <section className="card">
                <div className="card-head">
                  <h2>ประวัติงานซ่อม</h2>
                  <label className={styles.inlineField}>
                    <span className="muted">รถ</span>
                    <select className="input" aria-label="ประวัติของรถ" value={historyAsset} onChange={(e) => setHistoryAsset(e.target.value)}>
                      <option value="">ทุกคัน</option>
                      {assets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {history.length === 0 ? (
                  <Empty>ยังไม่มีประวัติ</Empty>
                ) : (
                  <ul className={styles.hist}>
                    {histMore.visible.map((r) => (
                      <li key={r.id}>
                        <span>
                          <b>{r.code}</b> <span className="badge badge-neutral">{KIND_LABEL[r.kind]}</span> {r.description}
                          <small className="muted">
                            {dateText(r.performedOn)}
                            {r.odometer ? ` · ${r.odometer.toLocaleString()} กม.` : ''} · {r.by}
                          </small>
                        </span>
                        <b>{baht(r.cost)}</b>
                      </li>
                    ))}
                  </ul>
                )}
                {histMore.more}
              </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** งานที่ควรเลือกให้ในฟอร์มจากเรื่องที่ด่วนที่สุดของคันนั้น */
function suggestKind(a: DueAsset): MaintenanceKind | undefined {
  const top = a.items.find((i) => i.urgency !== 'ok');
  if (!top) return a.status === 'maintenance' ? 'repair' : undefined;
  return top.kind;
}

function monthLabel(m: string) {
  return new Date(`${m}-01T00:00:00`).toLocaleDateString('th-TH', { month: 'short', year: 'numeric' });
}

function DueCard({ asset: a, canAdmin, rent, onRecord, run }: { asset: DueAsset; canAdmin: boolean; rent?: AssetState; onRecord: () => void; run: (f: () => Promise<unknown>, ok: string) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false);
  const [ins, setIns] = useState(a.insuranceExpiresOn ?? '');
  const [tax, setTax] = useState(a.taxExpiresOn ?? '');
  const [next, setNext] = useState(a.nextServiceOdometer?.toString() ?? '');
  const items = a.items.filter((i) => i.urgency !== 'ok');

  return (
    <article className={styles.dueCard} data-urgency={a.urgency}>
      <div className={styles.dueHead}>
        <span className={styles.code} data-urgency={a.urgency}>
          {a.code}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>{a.typeName}</b> {a.model && <span className="muted">· {a.model}</span>}
          <div className="muted" style={{ fontSize: 13 }}>
            ไมล์ {a.odometer?.toLocaleString() ?? '—'} · {STATUS_LABEL[a.status]}
            {a.status === 'available' && rent && RENT_LABEL[rent] ? ` · ${RENT_LABEL[rent]}` : ''}
          </div>
        </div>
        <span className={`badge ${URGENCY_BADGE[a.urgency]}`}>{URGENCY_LABEL[a.urgency]}</span>
      </div>

      {items.length > 0 ? (
        <ul className={styles.dueItems}>
          {items.map((i) => (
            <li key={i.kind}>
              <span className={`badge ${URGENCY_BADGE[i.urgency]}`}>{URGENCY_LABEL[i.urgency]}</span> {dueText(i)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted" style={{ fontSize: 13 }}>
          {a.items.length ? a.items.map(dueText).join(' · ') : 'ยังไม่ได้ตั้งรอบน้ำมันเครื่องหรือวันหมดเอกสาร'}
        </p>
      )}

      <div className={styles.dueActions}>
        <button type="button" className="btn btn-sm" onClick={onRecord}>
          บันทึกงานซ่อม
        </button>
        {canAdmin && a.status !== 'retired' && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              run(
                () => api.patch(`/v1/assets/${a.id}`, { status: a.status === 'maintenance' ? 'available' : 'maintenance' }),
                a.status === 'maintenance' ? `${a.code} กลับมาพร้อมใช้แล้ว` : `ส่ง ${a.code} ซ่อมแล้ว · หายจากรายการให้เช่า`,
              )
            }
          >
            {a.status === 'maintenance' ? 'ซ่อมเสร็จ พร้อมใช้' : 'ส่งซ่อม'}
          </button>
        )}
        {canAdmin && (
          <button type="button" className="btn btn-sm" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
            แก้กำหนด
          </button>
        )}
      </div>

      {editing && (
        <form
          className={styles.editGrid}
          onSubmit={(e) => {
            e.preventDefault();
            const n = next.trim() === '' ? null : Number(next);
            if (n !== null && (!Number.isInteger(n) || n < 0)) return;
            void run(() => api.patch(`/v1/assets/${a.id}/service-info`, { insuranceExpiresOn: ins || null, taxExpiresOn: tax || null, nextServiceOdometer: n }), `บันทึกกำหนดของ ${a.code} แล้ว`).then(() => setEditing(false));
          }}
        >
          <label className="field">
            พ.ร.บ./ประกัน หมด
            <DateInput className="input" value={ins} onChange={(e) => setIns(e.target.value)} />
          </label>
          <label className="field">
            ภาษี หมด
            <DateInput className="input" value={tax} onChange={(e) => setTax(e.target.value)} />
          </label>
          <label className="field">
            เปลี่ยนน้ำมันเครื่องครั้งถัดไปที่ (กม.)
            <input className="input" inputMode="numeric" value={next} onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button className="btn btn-primary">บันทึกกำหนด</button>
        </form>
      )}
    </article>
  );
}

function RecordForm({ assets, assetId, setAssetId, initialKind, today, run }: { assets: DueAsset[]; assetId: string; setAssetId: (v: string) => void; initialKind?: MaintenanceKind; today: string; run: (f: () => Promise<unknown>, ok: string) => Promise<boolean> }) {
  const [kind, setKind] = useState<MaintenanceKind>(initialKind ?? 'oil');
  const [description, setDescription] = useState('');
  const [cost, setCost] = useState('');
  const [odometer, setOdometer] = useState('');
  const [performedOn, setPerformedOn] = useState(today);
  const [newExpiry, setNewExpiry] = useState('');
  const [error, setError] = useState<string | null>(null);
  // กำลังส่ง = ปุ่มกดซ้ำไม่ได้ (เดิมกดสองครั้งได้สองรายการ · FIX-DAY-13)
  const [busy, setBusy] = useState(false);
  const asset = assets.find((a) => a.id === assetId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const c = cost.trim() === '' ? 0 : parseBaht(cost);
    if (c === null) return setError('ค่าใช้จ่ายไม่ถูกต้อง');
    if (!assetId) return setError('เลือกรถก่อน');
    const body: Record<string, unknown> = { assetId, kind, description: description.trim() || KIND_LABEL[kind], cost: c, performedOn };
    if (odometer.trim()) body.odometer = Number(odometer);
    if ((kind === 'insurance' || kind === 'tax') && newExpiry) body.newExpiry = newExpiry;
    setBusy(true);
    const ok = await run(() => api.post('/v1/maintenance', body), `บันทึก${KIND_LABEL[kind]} ${asset?.code ?? ''} แล้ว`);
    setBusy(false);
    if (!ok) return;
    setDescription('');
    setCost('');
    setOdometer('');
    setNewExpiry('');
  }

  return (
    <form id="record" className={`card ${styles.form}`} onSubmit={submit}>
      <h2>บันทึกงานซ่อม</h2>
      <label className="field">
        รถ
        <select id="record-asset" className="input" value={assetId} onChange={(e) => setAssetId(e.target.value)} required>
          <option value="">เลือกรถ</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} · {a.typeName}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        งาน
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as MaintenanceKind)}>
          {(Object.keys(KIND_LABEL) as MaintenanceKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        รายละเอียด
        <TextArea max={TEXT_MAX.maintenanceDescription} placeholder={KIND_LABEL[kind]} value={description} onChange={(v) => setDescription(v)} />
      </label>
      <div className={styles.twoCol}>
        <label className="field">
          ค่าใช้จ่าย (บาท)
          <input className="input" inputMode="decimal" placeholder="0" value={cost} onChange={(e) => setCost(moneyInput(e.target.value))} />
        </label>
        <label className="field">
          ไมล์ตอนทำ
          <input className="input" inputMode="numeric" placeholder={asset?.odometer?.toString() ?? ''} value={odometer} onChange={(e) => setOdometer(e.target.value.replace(/\D/g, ''))} />
        </label>
      </div>
      <label className="field">
        วันที่ทำ
        <DateInput className="input" value={performedOn} onChange={(e) => setPerformedOn(e.target.value)} required />
      </label>
      {(kind === 'insurance' || kind === 'tax') && (
        <label className="field">
          วันหมดอายุใหม่
          <DateInput className="input" value={newExpiry} onChange={(e) => setNewExpiry(e.target.value)} />
        </label>
      )}
      {kind === 'oil' && asset && (
        <p className="muted" style={{ fontSize: 13 }}>
          {asset.serviceIntervalKm ? `รอบถัดไปตั้งให้เองที่ไมล์ตอนทำ + ${asset.serviceIntervalKm.toLocaleString()} กม.` : 'ประเภทนี้ยังไม่ได้ตั้งรอบเปลี่ยนน้ำมัน (ตั้งที่ ประเภทของให้เช่า)'}
        </p>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
      </button>
    </form>
  );
}
