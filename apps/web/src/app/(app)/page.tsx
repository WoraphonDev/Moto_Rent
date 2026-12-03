'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '@/components/shell';
import { AssetPopup } from '@/components/asset-popup';
import { ShopSetupCard } from '@/components/shop-setup';
import { PracticeCard } from '@/components/practice-card';
import { Skeleton } from '@/components/motion';
import { VehicleRow, VehicleTile } from '@/components/vehicle-chip';
import { Empty, Notice, useLoad } from '@/components/ui';
import { SendToCustomer } from '@/components/contact';
import { api, type Asset, type AssetState, type PaymentMethod, type RentalSummary, type Today } from '@/lib/api';
import { baht, dueText, METHOD_LABEL, overdueText, STATE_LABEL } from '@/lib/format';
import { rentalProgress } from '@/lib/rental-progress';
import { vehicleModel, type VehicleRef } from '@/lib/vehicle';
import styles from './home.module.css';

type Focus = 'overdue' | 'unpaid' | 'due' | 'active';

function greeting(hour: number) {
  if (hour < 12) return 'สวัสดีตอนเช้า';
  if (hour < 17) return 'สวัสดีตอนบ่าย';
  return 'สวัสดีตอนเย็น';
}


const CHANNEL_ORDER: PaymentMethod[] = ['cash', 'promptpay', 'transfer', 'card'];
const CHANNEL_COLOR: Record<PaymentMethod, string> = { cash: 'var(--ch-cash)', promptpay: 'var(--ch-promptpay)', transfer: 'var(--ch-transfer)', card: 'var(--ch-card)' };

const STATS = ['overdue', 'due', 'active', 'available'] as const;

const TAB: Record<Focus, { label: string; empty: string }> = {
  overdue: { label: 'เลยกำหนด', empty: 'ไม่มีรถเลยกำหนด' },
  unpaid: { label: 'ค้างจ่าย', empty: 'ไม่มีบิลเช็คเอาท์ค้างจ่าย' },
  due: { label: 'คืนวันนี้', empty: 'ไม่มีรถครบคืนที่เหลือวันนี้' },
  active: { label: 'เช่าอยู่', empty: 'ไม่มีสัญญาที่เช่าอยู่' },
};

/**
 * หน้าหลัก (mock home-layout แบบ 2 + 3 · ธีม Booking · ชั้นแบบนุ่ม mock home-soft 26 พ.ย. 2569)
 * นุ่ม v2 (เจ้าของเลือก 2 ธ.ค. 2569 · mocks/soft-v2-mock.html): การ์ดกรมท่าเป็นจุดทึบจุดเดียว · แถวคิวพื้นขาว · ไทล์รถพื้นขาว จุดสี + คำ
 * การ์ดทักทายกรมท่า + ตัวเลขวันนี้ 4 ช่อง · ซ้าย: คิวงานแท็บ (เลยกำหนด / ค้างจ่าย / คืนวันนี้ / เช่าอยู่) + เงินเข้าวันนี้แยกช่องทาง
 * ขวา: กระดานรถแยกรุ่น (ช่องที่เช่าอยู่มีแถบเวลาเช่าที่ใช้ไป)
 */
export default function HomePage() {
  const { me } = useMe();
  const [focus, setFocus] = useState<Focus>('overdue');
  // ผู้ใช้กดเลือกแท็บเองแล้ว = ไม่สลับแท็บให้อัตโนมัติอีก
  const [picked, setPicked] = useState(false);
  const today = useLoad(() => api.get<Today>('/v1/today').then((r) => r.data), [], 'today');
  const fleet = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data), [], 'assets');
  const active = useLoad(() => api.get<RentalSummary[]>('/v1/rentals?status=active').then((r) => r.data), [], 'rentals:active');
  const [now, setNow] = useState(() => Date.now());
  const [openAsset, setOpenAsset] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      void today.reload();
      void fleet.reload();
      void active.reload();
    }, 30_000);
    return () => clearInterval(t);
  }, [today.reload, fleet.reload, active.reload]);

  const t = today.data;
  const assets = useMemo(() => fleet.data ?? [], [fleet.data]);
  const byCode = useMemo(() => new Map(assets.map((a) => [a.code, a])), [assets]);
  const dateLabel = new Date().toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const available = assets.filter((a) => a.state === 'available').length;
  // เจ้าของ 27 พ.ย.: แท็บคิวงานที่ไม่มีงาน (0) ไม่ต้องแสดง · ยกเว้นแท็บที่เปิดอยู่
  const tabHas = (k: Focus) => (t ? (k === 'overdue' ? t.overdue.length : k === 'unpaid' ? t.unpaidCheckouts.length : k === 'due' ? t.dueToday.length : t.activeCount) > 0 : true);
  const allKeys = Object.keys(TAB) as Focus[];
  const shownTabs = allKeys.filter((k) => tabHas(k) || k === focus);
  const noWork = !!t && !allKeys.some(tabHas);
  const counts: Record<Focus, string | null> = {
    overdue: t ? String(t.overdue.length) : null,
    unpaid: t ? baht(t.unpaidCheckouts.reduce((s, u) => s + u.balance, 0)) : null,
    due: t ? String(t.dueToday.length) : null,
    active: t ? String(t.activeCount) : null,
  };

  const firstWithWork = allKeys.find(tabHas);
  useEffect(() => {
    if (t && !picked && !tabHas(focus) && firstWithWork && firstWithWork !== focus) setFocus(firstWithWork);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, picked, firstWithWork]);

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroText}>
          <p className={styles.date}>{dateLabel}</p>
          <h1 className={styles.title}>
            {greeting(new Date().getHours())} {me.user.displayName}
          </h1>
          {/* บรรทัดสรุปจองที่ไว้ตั้งแต่แรก (ข้อมูลยังไม่มา = ช่องว่างสูงเท่าเดิม) · ไม่ให้ตัวเลขและคิวงานกระโดดลงตอนข้อมูลมา */}
          {!t && <p className={styles.summary} aria-hidden="true">&nbsp;</p>}
          {t && (
            <p className={styles.summary}>
              {t.dueToday.length > 0 ? (
                <>
                  วันนี้มีสัญญาต้องรับคืน <b>{t.dueToday.length}</b>
                </>
              ) : (
                'วันนี้ไม่มีสัญญาที่ต้องรับคืนเพิ่ม'
              )}
              {t.overdue.length > 0 && (
                <>
                  {' '}
                  · เลยกำหนดอยู่ <b>{t.overdue.length} สัญญา</b>
                </>
              )}
              {fleet.data && <> · ว่างพร้อมปล่อย {available} คัน</>}
            </p>
          )}
        </div>
        <div className={styles.heroActions}>
          <Link className={`btn ${styles.cta}`} href="/checkout">
            + ปล่อยเช่า
          </Link>
          <Link className={`btn ${styles.ghost}`} href="/rentals">
            รับคืน
          </Link>
        </div>
        {/* ตัวเลขวันนี้ในการ์ดทักทาย (mock home-soft) · ช่องที่ต้องรีบดู (เลยกำหนด > 0) เป็นสีเหลือง · แตะแล้วเปิดแท็บคิวงานนั้น */}
        <div className={styles.stats}>
          {STATS.map((k) => {
            const n = k === 'available' ? (fleet.data ? available : null) : t ? (k === 'overdue' ? t.overdue.length : k === 'due' ? t.dueToday.length : t.activeCount) : null;
            // ตัวเลขบนการ์ดนับคนละหน่วย (QA U6): 3 ช่องแรกนับสัญญา · ช่องว่างนับคัน → บอกหน่วยในป้าย ไม่ให้ชนกับ "เช่าอยู่ X คัน" บนกระดานรถ
            const label = k === 'available' ? 'คันว่าง' : k === 'active' ? 'สัญญาเช่าอยู่' : TAB[k].label;
            const body = (
              <>
                <b>{n ?? '–'}</b>
                <span>{label}</span>
              </>
            );
            return k === 'available' ? (
              <Link key={k} href="/fleet" className={styles.stat}>
                {body}
              </Link>
            ) : (
              <button
                key={k}
                type="button"
                className={styles.stat}
                data-hot={k === 'overdue' && (n ?? 0) > 0 ? '' : undefined}
                aria-controls="queue-panel"
                onClick={() => {
                  setFocus(k);
                  setPicked(true);
                  // แท็บที่เพิ่งโผล่ (เคยซ่อนเพราะเป็น 0) ต้องรอวาดก่อนค่อยย้ายโฟกัส
                  requestAnimationFrame(() => document.getElementById(`queue-tab-${k}`)?.focus());
                }}
              >
                {body}
              </button>
            );
          })}
        </div>
      </section>

      <Notice notice={today.error ? { kind: 'danger', text: today.error } : null} />
      {(fleet.error || active.error) && (
        <div className="alert alert-warn" role="alert" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 200 }}>
            โหลด{fleet.error && active.error ? 'รายการรถและสัญญาที่ใช้อยู่' : fleet.error ? 'รายการรถ' : 'สัญญาที่ใช้อยู่'}ไม่สำเร็จ · ข้อมูลด้านล่างอาจไม่ครบหรือไม่ล่าสุด
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              void fleet.reload();
              void active.reload();
            }}
          >
            ลองใหม่
          </button>
        </div>
      )}

      {me.role === 'owner' && <ShopSetupCard orgId={me.org.id} />}
      {me.role !== 'owner' && <PracticeCard userId={me.user.id} />}

      <div className={styles.cols}>
        <div className={styles.left}>
          <section className="card" aria-label="งานที่ต้องทำ">
            <div className={styles.queueHead}>
              <h2>คิวงาน</h2>
            </div>
            {noWork ? (
              <p className="muted" style={{ margin: 0, padding: '4px 16px 16px' }}>
                ยังไม่มีงานค้าง · ไม่มีรถเลยกำหนด บิลค้างจ่าย หรือรถครบคืนวันนี้
              </p>
            ) : (
            <>
            <div
              className={styles.tabs}
              role="tablist"
              aria-label="คิวงาน"
              onKeyDown={(e) => {
                if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
                e.preventDefault();
                const keys = shownTabs;
                const i = keys.indexOf(focus);
                const nextKey =
                  e.key === 'Home' ? keys[0]! : e.key === 'End' ? keys[keys.length - 1]! : keys[(i + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length]!;
                setFocus(nextKey);
                setPicked(true);
                (e.currentTarget.querySelector(`#queue-tab-${nextKey}`) as HTMLElement | null)?.focus();
              }}
            >
              {shownTabs.map((k) => (
                <button
                  key={k}
                  id={`queue-tab-${k}`}
                  type="button"
                  role="tab"
                  aria-selected={focus === k}
                  aria-controls="queue-panel"
                  tabIndex={focus === k ? 0 : -1}
                  className={styles.tab}
                  onClick={() => {
                    setFocus(k);
                    setPicked(true);
                  }}
                >
                  {TAB[k].label}
                  <span className={styles.count} data-tone={k}>
                    {counts[k] ?? '–'}
                  </span>
                </button>
              ))}
            </div>
            <div id="queue-panel" role="tabpanel" aria-labelledby={`queue-tab-${focus}`} aria-live="polite">
              <QueueList focus={focus} today={t} active={active.data} now={now} byCode={byCode} onOpen={setOpenAsset} />
            </div>
            </>
            )}
          </section>
          <MoneyCard today={t} />
        </div>

        <FleetBoard assets={assets} onOpen={setOpenAsset} now={now} />
      </div>
      <AssetPopup assetId={openAsset} ids={assets.map((a) => a.id)} onNavigate={setOpenAsset} onClose={() => setOpenAsset(null)} />
    </div>
  );
}

function toRef(a: Asset): VehicleRef {
  return { id: a.id, code: a.code, typeName: a.typeName, model: a.model, color: a.color, plate: a.plate, coverMediaId: a.coverMediaId ?? null };
}

/** คิวงาน: แถวมีรถใช้ป้ายรถแบบแถว (รูปซ้าย · ลูกค้า/ที่พัก · ตัวตนรถ) */
function QueueList({
  focus,
  today,
  active,
  now,
  byCode,
  onOpen,
}: {
  focus: Focus;
  today: Today | null;
  active: RentalSummary[] | null;
  now: number;
  byCode: Map<string, Asset>;
  onOpen: (id: string) => void;
}) {
  // ADR 0004 ขั้น 3: เตือนคืนรถทาง LINE / WhatsApp (เดิมปุ่ม "ทัก" เปิด WhatsApp อย่างเดียว)
  const [remind, setRemind] = useState<{ id: string; name: string } | null>(null);
  if (!today)
    return (
      <div className="card-body" style={{ gap: 10, display: 'flex', flexDirection: 'column' }}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} h={52} />
        ))}
      </div>
    );
  if (focus === 'unpaid') {
    if (!today.unpaidCheckouts.length) return <Empty>{TAB.unpaid.empty}</Empty>;
    return (
      <ul className={`${styles.rows} motion-list`}>
        {today.unpaidCheckouts.slice(0, LIMIT).map((u) => (
          <li key={u.billId}>
            <div className={styles.plain}>
              <span className={styles.plainMain}>
                <Link href={`/bills/${u.billId}`} className={styles.titleLink}>
                  <b>{u.customerName}</b>
                </Link>
                <span className="muted">{u.hotelRoom ? `ห้อง ${u.hotelRoom} · เช็คเอาท์วันนี้` : 'เช็คเอาท์วันนี้'}</span>
              </span>
              <span className={styles.end}>
                <span className="badge badge-warn">ค้าง {baht(u.balance)}</span>
                <Link className="btn btn-sm btn-primary" href={`/bills/${u.billId}`}>
                  รับเงิน
                </Link>
              </span>
            </div>
          </li>
        ))}
        {today.unpaidCheckouts.length > LIMIT && <MoreLink href="/bills" n={today.unpaidCheckouts.length} />}
      </ul>
    );
  }
  const list =
    focus === 'overdue'
      ? today.overdue
      : focus === 'due'
        ? today.dueToday
        : (active ?? []).map((r) => ({ id: r.id, dueAt: r.dueAt, releasedAt: r.releasedAt, customerId: r.customerId, customerName: r.customerName, hotelRoom: r.hotelRoom, phone: r.phone, items: r.items }));
  if (!list.length) return <Empty>{TAB[focus].empty}</Empty>;
  return (
    <>
    <ul className={`${styles.rows} motion-list`}>
      {list.slice(0, LIMIT).map((r) => {
        const late = new Date(r.dueAt).getTime() < now;
        // /v1/today ส่งป้ายเป็นข้อความ · /v1/rentals ส่งเป็นรายการของ
        const labels = (r.items as Array<string | RentalSummary['items'][number]>).map((i) => (typeof i === 'string' ? i : (i.code ?? i.label)));
        const vehicle = labels.map((l) => byCode.get(l)).find((x): x is Asset => !!x);
        const others = labels.filter((l) => l !== vehicle?.code);
        const title = (
          <Link href={`/rentals/${r.id}`} className={styles.titleLink}>
            {r.customerName}
            {r.hotelRoom ? ` · ห้อง ${r.hotelRoom}` : ''}
          </Link>
        );
        // QA U4: สัญญาที่รถยังไม่ออกจากร้าน = ไปถ่ายรูป/ปล่อยรถ ไม่ใช่รับคืน
        const notReleased = r.releasedAt === null;
        // แถบแดงซ้ายเฉพาะที่เลยกำหนดนาน (≥ 6 ชม.) ให้เห็นว่าอันไหนด่วนก่อน (นุ่ม v2)
        const urgent = !notReleased && now - new Date(r.dueAt).getTime() >= 6 * 3600_000;
        const badge = notReleased ? (
          <span className="badge badge-warn">ยังไม่ปล่อยรถ</span>
        ) : (
          <span className={`badge ${late ? 'badge-danger' : 'badge-info'}`}>{late ? overdueText(r.dueAt, now) : dueText(r.dueAt)}</span>
        );
        const actions = notReleased ? (
          <span className={styles.acts}>
            <Link className="btn btn-sm btn-primary" href={`/rentals/${r.id}/release`}>
              ไปปล่อยรถ
            </Link>
          </span>
        ) :
          focus === 'overdue' || focus === 'due' ? (
            <span className={styles.acts}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRemind({ id: r.id, name: r.customerName })} aria-label={`ส่งเตือนคืนรถ ${r.customerName}`}>
                เตือน
              </button>
              {focus === 'overdue' && (
                <Link className="btn btn-sm btn-primary" href={`/rentals/${r.id}#return`}>
                  รับคืน
                </Link>
              )}
            </span>
          ) : null;
        const end = (
          <span className={styles.end}>
            {badge}
            {actions}
          </span>
        );
        return (
          <li key={r.id}>
            {vehicle ? (
              <VehicleRow
                v={toRef(vehicle)}
                title={title}
                idExtra={others.length ? <span>+ {others.join(', ')}</span> : undefined}
                right={end}
                flag={urgent ? 'late' : undefined}
                onOpen={onOpen}
              />
            ) : (
              <div className={styles.plain} data-flag={urgent ? 'late' : undefined}>
                <span className={styles.plainMain}>
                  <b>{title}</b>
                  <span className="muted">{labels.join(', ') || '—'}</span>
                </span>
                {end}
              </div>
            )}
          </li>
        );
      })}
      {list.length > LIMIT && <MoreLink href="/rentals" n={list.length} />}
    </ul>
    {remind && (
      <SendToCustomer open onClose={() => setRemind(null)} templateKey="return_reminder" target={{ rentalId: remind.id }} title={`เตือนคืนรถ · ${remind.name}`} />
    )}
    </>
  );
}

/** เงินเข้าวันนี้: แถบสัดส่วนสีตามช่องทาง + รายการ (ยอดสุทธิหลังคืนเงิน) */
function MoneyCard({ today }: { today: Today | null }) {
  const rows = CHANNEL_ORDER.map((m) => ({ method: m, total: today?.moneyToday.find((x) => x.method === m)?.total ?? 0 })).filter((r) => r.total !== 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const positive = rows.filter((r) => r.total > 0);
  const posSum = positive.reduce((s, r) => s + r.total, 0);
  return (
    <section className="card">
      <div className="card-head">
        <h2>เงินเข้าวันนี้</h2>
        <b className={styles.money}>{baht(total)}</b>
      </div>
      <div className="card-body">
        {rows.length === 0 ? (
          <p className="muted">ยังไม่มีการรับเงินวันนี้</p>
        ) : (
          <>
            {posSum > 0 && (
              <div className={styles.seg} role="img" aria-label={positive.map((r) => `${METHOD_LABEL[r.method]} ${baht(r.total)}`).join(' · ')}>
                {positive.map((r) => (
                  <i key={r.method} style={{ flex: `${r.total} 0 0`, background: CHANNEL_COLOR[r.method] }} />
                ))}
              </div>
            )}
            <ul className={styles.moneyList}>
              {rows.map((m) => (
                <li key={m.method}>
                  <span>
                    <i className={styles.dot} style={{ background: CHANNEL_COLOR[m.method] }} aria-hidden="true" />
                    {METHOD_LABEL[m.method]}
                  </span>
                  <b>{baht(m.total)}</b>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

const STATE_ORDER: AssetState[] = ['available', 'rented', 'overdue', 'maintenance'];

/** กระดานรถแยกรุ่น: ว่างกี่คันจากทั้งหมด · แตะไทล์เปิด popup รถ */
function FleetBoard({ assets, onOpen, now }: { assets: Asset[]; onOpen: (id: string) => void; now: number }) {
  const groups = useMemo(() => {
    const m = new Map<string, Asset[]>();
    for (const a of assets) {
      const k = vehicleModel(a);
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return [...m.entries()].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]));
  }, [assets]);
  return (
    <section className={`card ${styles.board}`}>
      <div className="card-head">
        <h2>กระดานรถ · {assets.length} คัน</h2>
        <Link href="/fleet" className="tap" style={{ fontSize: 13.5, fontWeight: 'var(--w-name)' }}>
          รถทั้งหมด →
        </Link>
      </div>
      <div className="card-body">
        {assets.length === 0 ? (
          <Empty>ยังไม่มีรถ · เพิ่มได้ที่ “รถและของ”</Empty>
        ) : (
          groups.map(([name, list]) => (
            <div key={name} className={styles.group}>
              <h3>
                {name}
                <span>
                  ว่าง {list.filter((a) => a.state === 'available').length} จาก {list.length}
                </span>
              </h3>
              <div className={`${styles.tiles} motion-list`}>
                {list.map((a) => (
                  <VehicleTile
                    key={a.id}
                    v={toRef(a)}
                    state={a.state}
                    label={a.rentalId && a.dueAt ? (a.state === 'overdue' ? 'เลยกำหนด' : dueText(a.dueAt).replace('คืน ', '')) : STATE_LABEL[a.state]}
                    progress={rentalProgress(a, now)}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </div>
          ))
        )}
        <div className={styles.legend}>
          {STATE_ORDER.map((s) => (
            <span key={s}>
              <span className={styles.swatch} data-state={s} />
              {STATE_LABEL[s]} <b>{assets.filter((a) => a.state === s).length}</b>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/** หน้าหลักแสดงไม่เกิน 6 แถว · ที่เหลือไปดูหน้ารายการ */
const LIMIT = 6;
function MoreLink({ href, n }: { href: string; n: number }) {
  return (
    <li>
      <Link href={href} className={styles.moreLink}>
        ดูทั้งหมด {n} รายการ →
      </Link>
    </li>
  );
}
