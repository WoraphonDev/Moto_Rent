'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { AssetPopup } from '@/components/asset-popup';
import { Modal, PageSkeleton } from '@/components/motion';
import { ShiftDetail } from '@/components/shift-detail';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { VehicleTile } from '@/components/vehicle-chip';
import { api, type Asset, type PaymentMethod } from '@/lib/api';
import type { FleetCount, OwnerNow, Shift } from '@/lib/api-owner';
import { baht, dateText, dateTimeText, METHOD_LABEL, overdueText, timeText } from '@/lib/format';
import styles from './owner.module.css';
import { BankPaymentsCard } from './bank-payments';

const REFRESH_MS = 60_000;

/** popup "ที่มาของตัวเลข" (FIX-DAY-14) · ทุกตัวเลขบนหน้ากดดูแถวที่รวมกันเท่าตัวเลขนั้นได้ */
type Evidence =
  | { kind: 'passports' | 'deposits' | 'cash' | 'mismatch' | 'cancel' }
  /** รถอยู่กับลูกค้า · only = เฉพาะปกติ / เฉพาะเลยกำหนด */
  | { kind: 'out'; only?: 'normal' | 'overdue' }
  /** เงินเข้าวันนี้ · method = ช่องทางเดียว (ไม่ใส่ = ทุกช่องทาง) */
  | { kind: 'income'; method?: PaymentMethod }
  /** กะที่ปิดแล้ว (ยอดไม่ตรง/ประวัติ) · โหลดตาม id */
  | { kind: 'shift'; id: string }
  /** กะที่เปิดอยู่ (จากการ์ดเงินสด) · อ่านจาก openShifts ของคำตอบล่าสุดเสมอ · ปิดไปแล้ว = บอก ไม่ใช้รายการเก่า */
  | { kind: 'openShift'; id: string }
  | { kind: 'fleet'; id: string; label: string };

const CHANNELS: PaymentMethod[] = ['cash', 'promptpay', 'transfer', 'card'];
const CH_COLOR: Record<PaymentMethod, string> = { cash: 'var(--ch-cash)', promptpay: 'var(--ch-promptpay)', transfer: 'var(--ch-transfer)', card: 'var(--ch-card)' };
const sameEv = (a: Evidence, b: Evidence) => JSON.stringify(a) === JSON.stringify(b);
/** จำนวนคันจากรหัสรถของสัญญา ("C-01, C-02") */
const unitCount = (codes: string | null | undefined) => (codes ? codes.split(',').filter((x) => x.trim()).length : 0);

/**
 * ภาพรวมร้าน รอบ 3 (mock owner · สี่คำถาม สี่การ์ด · เลือก 25 พ.ย. 2569)
 * - "ต้องดูวันนี้" ที่เดียวที่เขียนเรื่องผิดปกติ · [ด่วน] ก่อน [ควรรู้]
 * - การ์ด 4 ใบ: รถอยู่ไหน · เงินเข้าทางไหน · เงินสดในลิ้นชัก · พาสปอร์ต · ตัวเลขใหญ่ = ผลรวมของแถวในการ์ด
 * - กดตัวเลข/แถว/สีบนแถบ = popup ที่มาของตัวเลข · ‹ › ไล่เรื่องถัดไปได้ไม่ต้องปิด
 * รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต แม้ไม่อยู่ร้าน · รีเฟรชเองทุกนาที
 */
export default function OwnerPage() {
  const { me } = useMe();
  const now = useLoad(() => api.get<OwnerNow>('/v1/owner/now').then((r) => r.data));
  const fleet = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data));
  // เตือนเจ้าของที่ยังไม่เปิด 2 ชั้น (canvas "ภาพรวมร้าน · เตือนยังไม่เปิด 2 ชั้น") · ผู้จัดการไม่เห็น
  const isOwner = me.role === 'owner';
  const [ev, setEv] = useState<Evidence | null>(null);
  const [hl, setHl] = useState<string[]>([]);
  const [asset, setAsset] = useState<string | null>(null);
  const totp = useLoad(() => (isOwner ? api.get<{ enabled: boolean }>('/v1/auth/2fa').then((r) => r.data) : Promise.resolve(null)), [isOwner]);
  useEffect(() => {
    const t = setInterval(() => {
      void now.reload();
      void fleet.reload();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [now.reload, fleet.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (now.error) return <Notice notice={{ kind: 'danger', text: now.error }} />;
  if (!now.data) return <PageSkeleton />;
  const n = now.data;
  const income = n.incomeToday ?? { total: 0, channels: CHANNELS.map((method) => ({ method, total: 0, count: 0 })), rows: [] };
  // แสดงเฉพาะช่องทางรับเงินที่มีรายการวันนี้ · ร้านที่ไม่รับบัตร/โอน ไม่ต้องเห็นแถว ฿0
  const usedMethods = CHANNELS.filter((m) => (income.channels.find((x) => x.method === m)?.count ?? 0) > 0);
  const hasFleet = fleet.data ? fleet.data.length > 0 : true;

  type Alert = { tone: 'danger' | 'warn'; text: string; href: string; open?: Evidence; codes?: string[] };
  const alerts: Alert[] = [
    ...(isOwner && totp.data && !totp.data.enabled
      ? [{ tone: 'warn' as const, text: 'ยังไม่เปิดยืนยันตัวตน 2 ชั้น · ถ้ารหัสผ่านเจ้าของหลุด คนอื่นเพิ่มเครื่องของตัวเองได้ · เปิดที่ พนักงานและเครื่อง', href: '/settings/staff' }]
      : []),
    // ร้านที่ยังไม่มีรถ = ยังไม่มีอะไรให้นับ ไม่ต้องเตือน
    ...(n.fleet.morningOverdue && hasFleet ? [{ tone: 'warn' as const, text: 'เลย 9:00 ยังไม่นับรถเช้า', href: '/fleet-count' }] : []),
    ...[n.fleet.morning, n.fleet.evening]
      .filter((f) => f && f.missing.length)
      .map((f) => {
        const label = f === n.fleet.morning ? 'นับรถเช้า' : 'นับรถเย็น';
        return { tone: 'danger' as const, text: `${label}ไม่เจอ ${f!.missing.length} คัน · ${f!.missing.join(', ')}`, href: '/fleet-count', open: { kind: 'fleet', id: f!.id, label } as Evidence, codes: f!.missing };
      }),
    ...n.unreleased.map((u) => ({ tone: 'warn' as const, text: `${u.by} เปิดสัญญา ${u.customer} ตั้งแต่ ${timeText(u.createdAt)} แต่ยังไม่กดปล่อยรถ`, href: `/rentals/${u.rentalId}` })),
    // Q2-A: ปล่อยคนนอกโรงแรมแบบไม่มีหลักประกัน · หายเองเมื่อบิลจ่ายครบ
    ...(n.riskyTerms ?? []).map((r) => ({
      tone: 'warn' as const,
      text: `คนนอก ไม่มัดจำ จ่ายทีหลัง · ${r.customer}${r.codes ? ` · ${r.codes}` : ''} · ${r.by}${r.releasedAt ? ` ปล่อย ${timeText(r.releasedAt)}` : ''} · ค้าง ${baht(r.balance)}${r.reason ? ` · "${r.reason}"` : ''}`,
      href: `/rentals/${r.rentalId}`,
    })),
    ...n.mismatches.map((m) => ({ tone: 'danger' as const, text: `ปิดยอด ${m.userName} ${m.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(m.difference))}${m.note ? ` · ${m.note}` : ''}`, href: '/shift', open: { kind: 'shift', id: m.id } as Evidence })),
    ...n.cancellationsToday
      .filter((c) => c.usage !== 'not_released')
      .map((c) => ({ tone: 'warn' as const, text: `${c.by ?? ''} ยกเลิกหลังปล่อยรถ ${timeText(c.at)}${c.reason ? ` · ${c.reason}` : ''}`, href: `/rentals/${c.rentalId}` })),
  ].sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'danger' ? -1 : 1));

  // การ์ด 1 · รถ
  const outNormal = n.out.filter((o) => !o.overdue);
  const outLate = n.out.filter((o) => o.overdue);
  const outUnits = n.out.reduce((t, o) => t + unitCount(o.codes), 0);
  const lateUnits = outLate.reduce((t, o) => t + unitCount(o.codes), 0);
  const assets = fleet.data ?? [];
  const outCodes = new Set(n.out.flatMap((o) => o.codes.split(',').map((x) => x.trim())));
  const lateCodes = new Set(outLate.flatMap((o) => o.codes.split(',').map((x) => x.trim())));
  const tileState = (a: Asset) => (lateCodes.has(a.code) ? 'overdue' : outCodes.has(a.code) ? 'rented' : a.status === 'maintenance' ? 'maintenance' : 'available');
  const fleetCount = n.fleet.evening ?? n.fleet.morning;
  const fleetLabel = n.fleet.evening ? 'นับรถเย็น' : 'นับรถเช้า';

  // ลำดับใน popup: ‹ › ไล่ภายในการ์ด แล้วข้ามไปการ์ดถัดไป
  const groups: Array<{ title: string; items: Evidence[] }> = [
    { title: 'รถอยู่กับลูกค้า', items: [{ kind: 'out' }, { kind: 'out', only: 'normal' }, { kind: 'out', only: 'overdue' }] },
    { title: 'เงินเข้าวันนี้', items: [{ kind: 'income' }, ...usedMethods.map((m): Evidence => ({ kind: 'income', method: m }))] },
    { title: 'เงินสดในลิ้นชัก', items: [{ kind: 'cash' }, ...n.openShifts.map((s): Evidence => ({ kind: 'openShift', id: s.id }))] },
    { title: 'พาสปอร์ตและมัดจำ', items: [{ kind: 'passports' }, { kind: 'deposits' }] },
  ];
  const flat = groups.flatMap((g, gi) => g.items.map((item, i) => ({ item, gi, i })));
  const pos = ev ? flat.findIndex((x) => sameEv(x.item, ev)) : -1;
  const cur = pos >= 0 ? flat[pos]! : null;
  const next = pos >= 0 ? flat[pos + 1] : undefined;
  const prev = pos > 0 ? flat[pos - 1] : undefined;
  const nav = cur && (
    <span className={styles.nav}>
      <button type="button" className="icon-btn" aria-label="เรื่องก่อนหน้า" disabled={!prev} onClick={() => prev && setEv(prev.item)}>
        ‹
      </button>
      <span className={styles.navPos}>
        {groups[cur.gi]!.title} · {cur.i + 1} จาก {groups[cur.gi]!.items.length}
      </span>
      <button type="button" className={next && next.gi !== cur.gi ? 'btn btn-sm' : 'icon-btn'} aria-label={next ? (next.gi !== cur.gi ? `ถัดไป: ${groups[next.gi]!.title}` : 'เรื่องถัดไป') : 'เรื่องถัดไป'} disabled={!next} onClick={() => next && setEv(next.item)}>
        {next && next.gi !== cur.gi ? `ถัดไป: ${groups[next.gi]!.title} ›` : '›'}
      </button>
    </span>
  );
  // ขอบส้มบนหน้าตามเรื่องที่เปิดอยู่ใน popup
  const on = (e: Evidence) => (ev && sameEv(ev, e)) || undefined;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker={`ภาพรวมร้าน · อัปเดต ${timeText(new Date().toISOString())}`}
        title="ตอนนี้ในร้าน"
        actions={
          <>
            <Link href="/settings/billing" className="btn">
              ปล่อยเช่าวันนี้ {n.releasedToday} คัน
            </Link>
            <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setEv({ kind: 'cancel' })}>
              ยกเลิกวันนี้ {n.cancellationsToday.length}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void now.reload();
                void fleet.reload();
              }}
            >
              รีเฟรช
            </button>
          </>
        }
      />

      <section className="card" aria-labelledby="must-see">
        <div className="card-head">
          <h2 id="must-see">ต้องดูวันนี้</h2>
          <span className={alerts.length ? 'badge badge-danger' : 'badge badge-ok'}>{alerts.length ? `${alerts.length} เรื่อง` : 'ไม่มี'}</span>
        </div>
        {alerts.length === 0 ? (
          <div className="card-body">
            <Empty>ทุกอย่างตรง · นับรถแล้ว ยอดเงินตรง ไม่มีรถออกโดยไม่บันทึก</Empty>
          </div>
        ) : (
          <ul className={styles.alerts}>
            {alerts.map((a, i) => {
              const tag = <span className={`badge ${a.tone === 'danger' ? 'badge-danger' : 'badge-warn'}`}>{a.tone === 'danger' ? 'ด่วน' : 'ควรรู้'}</span>;
              const hover = a.codes ? { onMouseEnter: () => setHl(a.codes!), onMouseLeave: () => setHl([]), onFocus: () => setHl(a.codes!), onBlur: () => setHl([]) } : {};
              return (
                <li key={i} data-tone={a.tone}>
                  {a.open ? (
                    <button type="button" className={styles.alertBtn} aria-haspopup="dialog" onClick={() => setEv(a.open!)} {...hover}>
                      {tag}
                      <span>{a.text}</span>
                    </button>
                  ) : (
                    <Link href={a.href} className={styles.alertBtn}>
                      {tag}
                      <span>{a.text}</span>
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className={styles.cards}>
        {/* 1 · รถอยู่ไหน */}
        <section className={`card ${styles.q}`} aria-labelledby="q-fleet">
          <h2 id="q-fleet" className={styles.question}>
            รถ {assets.length || ''} คันอยู่ไหน
          </h2>
          <span className={styles.lead}>อยู่กับลูกค้าตอนนี้</span>
          <button type="button" className={styles.big} aria-haspopup="dialog" aria-label={`รถออกตอนนี้ ${outUnits} คัน`} onClick={() => setEv({ kind: 'out' })}>
            {outUnits} คัน
          </button>
          {assets.length > 0 && (
            <div className={styles.tiles}>
              {assets.map((a) => (
                <VehicleTile key={a.id} v={a} state={tileState(a)} pressed={hl.includes(a.code)} onOpen={setAsset} />
              ))}
            </div>
          )}
          <ul className={styles.sum}>
            <li>
              <button type="button" aria-haspopup="dialog" data-on={on({ kind: 'out', only: 'normal' })} onClick={() => setEv({ kind: 'out', only: 'normal' })}>
                <span>ยังไม่ถึงกำหนดคืน</span>
                {' '}
                <b>{outUnits - lateUnits} คัน</b>
              </button>
            </li>
            <li>
              <button type="button" aria-haspopup="dialog" data-on={on({ kind: 'out', only: 'overdue' })} data-bad={lateUnits > 0 || undefined} onClick={() => setEv({ kind: 'out', only: 'overdue' })}>
                <span>เลยกำหนดคืน</span>
                {' '}
                <b>{lateUnits} คัน</b>
              </button>
            </li>
          </ul>
          <div className={styles.foot}>
            {!hasFleet ? (
              <span className={styles.none}>ยังไม่มีรถในร้าน</span>
            ) : fleetCount ? (
              <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => setEv({ kind: 'fleet', id: fleetCount.id, label: fleetLabel })}>
                {fleetLabel}: {!fleetCount.done ? 'กำลังนับ' : fleetCount.missing.length ? `ไม่เจอ ${fleetCount.missing.length}` : 'ครบ'}
              </button>
            ) : (
              <Link href="/fleet-count" className="btn btn-sm">
                ยังไม่นับรถวันนี้
              </Link>
            )}
            <Link href="/fleet" className="tap">ดูรถทั้งหมด ›</Link>
          </div>
        </section>

        {/* 2 · เงินเข้าทางไหน */}
        <section className={`card ${styles.q}`} aria-labelledby="q-income">
          <h2 id="q-income" className={styles.question}>
            เงินเข้าวันนี้ ทางไหนบ้าง
          </h2>
          <span className={styles.lead}>รับเงินแล้ววันนี้ (หักคืนเงิน)</span>
          <button type="button" className={styles.big} aria-haspopup="dialog" aria-label={`เงินเข้าวันนี้ ${baht(income.total)}`} onClick={() => setEv({ kind: 'income' })}>
            {baht(income.total)}
          </button>
          {income.total > 0 && (
          <div className={styles.seg} aria-hidden="true">
            {income.channels
              .filter((c) => c.total > 0)
              .map((c) => (
                <i key={c.method} style={{ flex: `${c.total} 0 0`, background: CH_COLOR[c.method as PaymentMethod] }} onClick={() => setEv({ kind: 'income', method: c.method as PaymentMethod })} />
              ))}
          </div>
          )}
          <ul className={styles.sum}>
            {usedMethods.length === 0 && <li className={styles.none}>ยังไม่มีการรับเงินวันนี้</li>}
            {usedMethods.map((m) => {
              const c = income.channels.find((x) => x.method === m) ?? { total: 0, count: 0 };
              return (
                <li key={m}>
                  <button type="button" aria-haspopup="dialog" data-on={on({ kind: 'income', method: m })} onClick={() => setEv({ kind: 'income', method: m })}>
                    <span>
                      <i className={styles.dot} style={{ background: CH_COLOR[m] }} aria-hidden="true" />
                      {METHOD_LABEL[m]} <small>{c.count} รายการ</small>
                    </span>
                    {' '}
                    <b>{baht(c.total)}</b>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className={styles.foot}>
            <Link href="/bills" className="tap">ดูบิลทั้งหมด ›</Link>
          </div>
        </section>

        {/* 3 · เงินสดในลิ้นชัก */}
        <section className={`card ${styles.q}`} aria-labelledby="q-cash">
          <h2 id="q-cash" className={styles.question}>
            เงินสดในลิ้นชัก ควรมีเท่าไร
          </h2>
          <span className={styles.lead}>{n.openShifts.length ? `ควรมีตอนนี้ · ${n.openShifts.length} กะเปิดอยู่` : 'ไม่มีกะเปิดอยู่'}</span>
          <button
            type="button"
            className={styles.big}
            aria-haspopup="dialog"
            aria-label={`เงินสดที่ควรมี ${baht(n.expectedCashNow)}`}
            onClick={() => setEv(n.openShifts.length === 1 ? { kind: 'openShift', id: n.openShifts[0]!.id } : { kind: 'cash' })}
          >
            {baht(n.expectedCashNow)}
          </button>
          <ul className={styles.sum}>
            {n.openShifts.length === 0 && <li className={styles.none}>ยังไม่มีใครเปิดกะ</li>}
            {n.openShifts.map((s) => (
              <li key={s.id}>
                <button type="button" aria-haspopup="dialog" data-on={on({ kind: 'openShift', id: s.id })} onClick={() => setEv({ kind: 'openShift', id: s.id })}>
                  <span>
                    {s.userName} <small>เปิด {timeText(s.openedAt)} · {s.lineCount} รายการ</small>
                  </span>
                  {' '}
                  <b>{baht(s.expectedCash)}</b>
                </button>
              </li>
            ))}
          </ul>
          <div className={styles.foot}>
            <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => setEv({ kind: 'mismatch' })}>
              ยอดไม่ตรง 7 วัน · {n.mismatches.length} กะ
            </button>
            <Link href="/shift" className="tap">ประวัติปิดกะ ›</Link>
          </div>
        </section>

        {/* 4 · พาสปอร์ต */}
        <section className={`card ${styles.q}`} aria-labelledby="q-pass">
          <h2 id="q-pass" className={styles.question}>
            พาสปอร์ตอยู่ไหน
          </h2>
          <span className={styles.lead}>ในลิ้นชัก ตรงกับสัญญาที่ยังไม่คืน</span>
          <button type="button" className={styles.big} aria-haspopup="dialog" aria-label={`พาสปอร์ตในลิ้นชัก ${n.passports.length} เล่ม`} onClick={() => setEv({ kind: 'passports' })}>
            {n.passports.length} เล่ม
          </button>
          <ul className={styles.sum}>
            {n.passports.length === 0 && <li className={styles.none}>ไม่มีพาสปอร์ตค้าง</li>}
            {n.passports.slice(0, 6).map((p) => (
              <li key={p.rentalId}>
                <Link href={`/rentals/${p.rentalId}`}>
                  <span>
                    <b className={styles.slot}>{p.drawerSlot}</b> {p.passportName} <small>··{p.passportLast4}</small>
                  </span>
                  <small>{p.codes ?? ''}</small>
                </Link>
              </li>
            ))}
          </ul>
          <div className={styles.foot}>
            <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => setEv({ kind: 'deposits' })}>
              มัดจำเงินสดที่ถืออยู่ {baht(n.cashDepositsHeld.total)} · {n.cashDepositsHeld.count} สัญญา
            </button>
            {n.passports.length > 6 && (
              <button type="button" className={styles.more} onClick={() => setEv({ kind: 'passports' })}>
                ดูทั้งหมด {n.passports.length} เล่ม ›
              </button>
            )}
          </div>
        </section>
      </div>

      {/* ADR 0004 ขั้น 5: เทียบเงินโอน/PromptPay/บัตรกับแอปธนาคาร */}
      <BankPaymentsCard />

      <Modal open={!!ev} onClose={() => setEv(null)} title={ev ? `ที่มาของตัวเลข · ${evTitle(ev)}` : ''} headExtra={nav} width={680} labelledBy="evidence-title">
        {ev && (
          <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <EvidenceBody ev={ev} n={n} canReopen={isOwner} open={setEv} onChanged={() => void now.reload()} />
          </div>
        )}
      </Modal>
      <AssetPopup assetId={asset} ids={assets.map((a) => a.id)} onNavigate={setAsset} onClose={() => setAsset(null)} />
    </div>
  );
}

function evTitle(ev: Evidence): string {
  switch (ev.kind) {
    case 'out':
      return ev.only === 'overdue' ? 'รถเลยกำหนดคืน' : ev.only === 'normal' ? 'รถยังไม่ถึงกำหนดคืน' : 'รถออกตอนนี้';
    case 'income':
      return ev.method ? `เงินเข้าวันนี้ · ${METHOD_LABEL[ev.method]}` : 'เงินเข้าวันนี้';
    case 'passports':
      return 'พาสปอร์ตในลิ้นชัก';
    case 'deposits':
      return 'มัดจำเงินสดที่ถืออยู่';
    case 'cash':
      return 'เงินสดที่ควรมี';
    case 'mismatch':
      return 'ยอดไม่ตรง 7 วัน';
    case 'cancel':
      return 'ยกเลิกวันนี้';
    case 'shift':
    case 'openShift':
      return 'รายการเงินสดของกะ';
    case 'fleet':
      return ev.label;
  }
}

/** ตารางหลักฐาน + แถวรวม (ผลรวมของแถว = ตัวเลขบนการ์ด) */
function Rows({ head, rows, total }: { head: string[]; rows: ReactNode[][]; total?: { label: string; value: string } }) {
  return (
    <div className="scroll-x">
      <table className="table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" style={i === head.length - 1 ? { textAlign: 'right' } : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} style={j === r.length - 1 ? { textAlign: 'right' } : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {total && (
            <tr>
              <th scope="row" colSpan={head.length - 1}>
                {total.label}
              </th>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{total.value}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function EvidenceBody({ ev, n, canReopen, open, onChanged }: { ev: Evidence; n: OwnerNow; canReopen: boolean; open: (e: Evidence) => void; onChanged: () => void }) {
  if (ev.kind === 'shift') return <ShiftDetail id={ev.id} canReopen={canReopen} onChanged={onChanged} />;
  if (ev.kind === 'openShift') {
    // ใช้รายการจากคำตอบเดียวกับการ์ด (รีเฟรชพร้อมกัน) · Codex B2/B3 ข้อ 6 + รอบ 2
    const cur = n.openShifts.find((s) => s.id === ev.id);
    if (!cur) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="alert alert-warn" role="status">
            กะนี้ปิดไปแล้วหลังเปิดหน้านี้ · ตัวเลขเงินสดที่ควรมีบนการ์ดอัปเดตแล้ว ({baht(n.expectedCashNow)} · {n.openShifts.length} กะเปิดอยู่)
          </div>
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => open({ kind: 'cash' })}>
              ดูกะที่เปิดอยู่ตอนนี้
            </button>
            <button type="button" className="btn btn-sm" onClick={() => open({ kind: 'shift', id: ev.id })}>
              ดูรายการของกะนี้ (ปิดแล้ว)
            </button>
          </span>
        </div>
      );
    }
    const data: Shift = {
      id: cur.id,
      userId: cur.userId,
      userName: cur.userName,
      openedAt: cur.openedAt,
      openingFloat: cur.openingFloat,
      closedAt: null,
      expectedCash: cur.expectedCash,
      countedCash: null,
      difference: null,
      countedDetail: null,
      note: null,
      floatLeft: null,
      reopenedAt: null,
      reopenReason: null,
      lines: cur.lines,
    };
    return <ShiftDetail id={ev.id} data={data} canReopen={canReopen} onChanged={onChanged} />;
  }
  if (ev.kind === 'fleet') return <FleetEvidence id={ev.id} />;
  if (ev.kind === 'out') {
    const list = n.out.filter((o) => (ev.only === 'overdue' ? o.overdue : ev.only === 'normal' ? !o.overdue : true));
    if (!list.length) return <Empty>{ev.only === 'overdue' ? 'ไม่มีรถเลยกำหนดคืน' : 'ไม่มีรถออก'}</Empty>;
    return (
      <Rows
        head={['รถ', 'ลูกค้า', 'คืน']}
        rows={list.map((o) => [<b key="c">{o.codes}</b>, <Link key="l" href={`/rentals/${o.id}`}>{o.customer}</Link>, <span key="d">{dateTimeText(o.dueAt)}{o.overdue ? ` · ${overdueText(o.dueAt)}` : ''}</span>])}
        total={{ label: `รวม · ${list.length} สัญญา`, value: `${list.reduce((t, o) => t + unitCount(o.codes), 0)} คัน` }}
      />
    );
  }
  if (ev.kind === 'income') {
    const inc = n.incomeToday;
    const rows = (inc?.rows ?? []).filter((r) => !ev.method || r.method === ev.method);
    if (!rows.length) return <Empty>{ev.method ? `วันนี้ยังไม่มีเงินเข้าทาง${METHOD_LABEL[ev.method]}` : 'วันนี้ยังไม่มีเงินเข้า'}</Empty>;
    return (
      <Rows
        head={['เวลา', 'บิล', 'ช่องทาง · โดย', 'บาท']}
        rows={rows.map((r) => [
          timeText(r.at),
          <Link key="b" href={`/bills/${r.billId}`}>{`${r.kind === 'refund' ? 'คืนเงิน · ' : ''}${r.customer ?? 'บิล'}`}</Link>,
          `${METHOD_LABEL[r.method as PaymentMethod] ?? r.method}${r.by ? ` · ${r.by}` : ''}`,
          baht(r.amount),
        ])}
        total={{ label: ev.method ? `รวม ${METHOD_LABEL[ev.method]}` : 'รวมทุกช่องทาง', value: baht(rows.reduce((t, r) => t + r.amount, 0)) }}
      />
    );
  }
  if (ev.kind === 'passports') {
    if (!n.passports.length) return <Empty>ไม่มีพาสปอร์ตค้าง</Empty>;
    return (
      <>
        <Rows
          head={['ช่อง', 'ชื่อในพาสปอร์ต', 'เลข', 'สัญญา']}
          rows={n.passports.map((p) => [<b key="s">{p.drawerSlot}</b>, p.passportName, `···${p.passportLast4}`, <Link key="l" href={`/rentals/${p.rentalId}`}>{`${p.codes ?? ''} · คืน ${dateText(p.dueAt)}`}</Link>])}
          total={{ label: 'รวม', value: `${n.passports.length} เล่ม` }}
        />
        <p className="muted" style={{ fontSize: 12 }}>
          แสดงเลข 4 ตัวท้ายเท่านั้น · รูปพาสปอร์ตเปิดได้ที่หน้าลูกค้า (บันทึกทุกครั้งที่เปิด)
        </p>
      </>
    );
  }
  if (ev.kind === 'deposits') {
    const h = n.cashDepositsHeld;
    if (!h.rows.length) return <Empty>ไม่มีมัดจำเงินสดที่ถืออยู่</Empty>;
    return (
      <Rows
        head={['สัญญา', 'รับเมื่อ', 'โดย', 'บาท']}
        rows={h.rows.map((d) => [<Link key="l" href={`/rentals/${d.rentalId}`}>{`${d.codes ?? ''} · ${d.customer}`}</Link>, dateTimeText(d.receivedAt), d.by, baht(d.amount)])}
        total={{ label: 'รวม', value: baht(h.rows.reduce((t, d) => t + d.amount, 0)) }}
      />
    );
  }
  if (ev.kind === 'cash') {
    if (!n.openShifts.length) return <Empty>ไม่มีกะเปิด</Empty>;
    return (
      <Rows
        head={['กะ', 'เปิด', 'ควรมี']}
        rows={n.openShifts.map((s) => [
          <button key="b" type="button" className="btn btn-sm" onClick={() => open({ kind: 'openShift', id: s.id })}>
            {s.userName}
          </button>,
          timeText(s.openedAt),
          baht(s.expectedCash),
        ])}
        total={{ label: 'รวม = เงินที่ควรมี', value: baht(n.openShifts.reduce((t, s) => t + s.expectedCash, 0)) }}
      />
    );
  }
  if (ev.kind === 'mismatch') {
    if (!n.mismatches.length) return <Empty>ไม่มีกะที่ยอดไม่ตรงใน 7 วัน</Empty>;
    return (
      <>
        <Rows
          head={['วัน', 'กะ', 'ควรมี', 'นับได้', 'ต่าง']}
          rows={n.mismatches.map((m) => [
            dateText(m.closedAt),
            <button key="b" type="button" className="btn btn-sm" style={{ textAlign: 'left' }} onClick={() => open({ kind: 'shift', id: m.id })}>
              {m.userName}
              {m.note ? ` “${m.note}”` : ''}
            </button>,
            baht(m.expectedCash),
            baht(m.countedCash),
            baht(m.difference),
          ])}
          total={{ label: 'รวม 7 วัน', value: baht(n.mismatches.reduce((t, m) => t + m.difference, 0)) }}
        />
        <p className="muted" style={{ fontSize: 12 }}>
          ส่งแล้วแก้ไม่ได้ · เจ้าของเปิดกะใหม่ได้พร้อมเหตุผล (ค่าเดิมเก็บในประวัติ) · กดชื่อกะเพื่อดูทุกรายการ
        </p>
      </>
    );
  }
  // cancel
  if (!n.cancellationsToday.length) return <Empty>วันนี้ไม่มีการยกเลิก</Empty>;
  return (
    <>
      <Rows
        head={['เวลา', 'สัญญา', 'โดย', 'ค่าบริการ']}
        rows={n.cancellationsToday.map((c) => [
          timeText(c.at),
          <span key="s">
            <Link href={`/rentals/${c.rentalId}`}>{`${c.codes ?? ''} · ${c.customer ?? ''}`}</Link>
            {c.reason ? <span className="muted"> “{c.reason}”</span> : null}
          </span>,
          c.by ?? '',
          c.usage === 'not_released' ? 'ยังไม่ปล่อย · ไม่คิด' : c.usage === 'within_grace' ? 'คืน (ภายใน 15 นาที)' : 'คิดตามปกติ',
        ])}
        total={{ label: 'รวม', value: `${n.cancellationsToday.length} สัญญา` }}
      />
      <p className="muted" style={{ fontSize: 12 }}>
        ดูย้อนหลังได้ที่ <Link href="/audit">ประวัติการใช้งาน</Link> และแท็บ “ยกเลิก” ใน <Link href="/rentals">รายการสัญญา</Link>
      </p>
    </>
  );
}

const FLEET_LABEL: Record<string, string> = { missing: 'ไม่เจอ', out: 'อยู่กับลูกค้า', seen: 'เจอในลาน', maintenance: 'อยู่ซ่อม (ข้าม)', seen_but_rented: 'เจอในลาน (มีสัญญา)' };

function FleetEvidence({ id }: { id: string }) {
  const c = useLoad(() => api.get<FleetCount>(`/v1/fleet-counts/${id}`).then((r) => r.data), [id]);
  if (c.error) return <div className="alert alert-danger" role="alert">{c.error}</div>;
  if (!c.data) return <p className="muted">กำลังโหลด…</p>;
  const order = ['missing', 'seen_but_rented', 'maintenance', 'out', 'seen'];
  const list = [...c.data.assets].sort((a, b) => order.indexOf(a.result) - order.indexOf(b.result));
  return (
    <>
      <Rows
        head={['รถ', 'ผลนับ', 'สแกน']}
        rows={list.map((x) => [
          <b key="c">{x.code}</b>,
          <span key="r">
            {FLEET_LABEL[x.result] ?? x.result}
            {x.rentalId ? (
              <>
                {' · '}
                <Link href={`/rentals/${x.rentalId}`}>{x.customer ?? 'สัญญา'}</Link>
              </>
            ) : null}
          </span>,
          x.scannedAt ? timeText(x.scannedAt) : '–',
        ])}
        total={{ label: `รวม · โดย ${c.data.by}`, value: `${c.data.counts.total} คัน` }}
      />
      {c.data.snapshot === 'missing_only' && (
        <p className="muted" style={{ fontSize: 12 }}>
          รอบนี้นับก่อนระบบเก็บผลรายคัน · แสดงเฉพาะคันที่ไม่เจอตอนจบรอบ
        </p>
      )}
      <p className="muted" style={{ fontSize: 12 }}>
        {c.data.snapshot === 'live' ? 'กำลังนับ · ผล ณ ตอนนี้' : 'ผลตอนจบรอบ ไม่เปลี่ยนตามสถานะรถภายหลัง'} · สัญญาที่สร้างแต่ยังไม่ปล่อย ไม่นับว่า “อยู่กับลูกค้า” · ระบบไม่สรุปว่ารถถูกขโมย แสดงเฉพาะสิ่งที่บันทึกไว้
      </p>
    </>
  );
}
