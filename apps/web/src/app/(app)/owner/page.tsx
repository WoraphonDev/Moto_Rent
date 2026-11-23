'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, PageSkeleton } from '@/components/motion';
import { ShiftDetail } from '@/components/shift-detail';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { FleetCount, OwnerNow, Shift } from '@/lib/api-owner';
import { baht, dateText, dateTimeText, overdueText, timeText } from '@/lib/format';
import styles from './owner.module.css';

const REFRESH_MS = 60_000;

/** drawer "ที่มาของตัวเลข" (FIX-DAY-14) · ทุกตัวเลขบนหน้ากดดูแถวที่รวมกันเท่าตัวเลขนั้นได้ */
type Evidence =
  | { kind: 'out' | 'passports' | 'deposits' | 'cash' | 'mismatch' | 'cancel' }
  /** กะที่ปิดแล้ว (ยอดไม่ตรง/ประวัติ) · โหลดตาม id */
  | { kind: 'shift'; id: string }
  /** กะที่เปิดอยู่ (จากการ์ดเงินสด) · อ่านจาก openShifts ของคำตอบล่าสุดเสมอ · ปิดไปแล้ว = บอก ไม่ใช้รายการเก่า */
  | { kind: 'openShift'; id: string }
  | { kind: 'fleet'; id: string; label: string };

/**
 * ตาเจ้าของร้าน (ADR 0002 ขั้น 6 · canvas "หน้าจอเจ้าของ" มือถือ + เว็บ)
 * รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต แม้ไม่อยู่ร้าน · รีเฟรชเองทุกนาที
 */
export default function OwnerPage() {
  const { me } = useMe();
  const now = useLoad(() => api.get<OwnerNow>('/v1/owner/now').then((r) => r.data));
  // เตือนเจ้าของที่ยังไม่เปิด 2 ชั้น (canvas "ตาเจ้าของร้าน · เตือนยังไม่เปิด 2 ชั้น") · ผู้จัดการไม่เห็น
  const isOwner = me.role === 'owner';
  const [ev, setEv] = useState<Evidence | null>(null);
  const totp = useLoad(() => (isOwner ? api.get<{ enabled: boolean }>('/v1/auth/2fa').then((r) => r.data) : Promise.resolve(null)), [isOwner]);
  useEffect(() => {
    const t = setInterval(() => void now.reload(), REFRESH_MS);
    return () => clearInterval(t);
  }, [now.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (now.error) return <Notice notice={{ kind: 'danger', text: now.error }} />;
  if (!now.data) return <PageSkeleton />;
  const n = now.data;
  const alerts = [
    ...(isOwner && totp.data && !totp.data.enabled
      ? [{ tone: 'warn', text: 'ยังไม่เปิดยืนยันตัวตน 2 ชั้น · ถ้ารหัสผ่านเจ้าของหลุด คนอื่นเพิ่มเครื่องของตัวเองได้ · เปิดที่ พนักงานและเครื่อง', href: '/settings/staff' }]
      : []),
    ...(n.fleet.morningOverdue ? [{ tone: 'warn', text: 'เลย 9:00 ยังไม่นับรถเช้า', href: '/fleet-count' }] : []),
    ...[n.fleet.morning, n.fleet.evening]
      .filter((f) => f && f.missing.length)
      .map((f) => ({ tone: 'danger', text: `นับรถแล้วไม่เจอ: ${f!.missing.join(', ')}`, href: '/fleet-count', open: { kind: 'fleet', id: f!.id, label: f === n.fleet.morning ? 'นับรถเช้า' : 'นับรถเย็น' } as Evidence })),
    ...n.unreleased.map((u) => ({ tone: 'warn', text: `${u.by} เปิดสัญญา ${u.customer} ตั้งแต่ ${timeText(u.createdAt)} แต่ยังไม่กดปล่อยรถ`, href: `/rentals/${u.rentalId}` })),
    // Q2-A: ปล่อยคนนอกโรงแรมแบบไม่มีหลักประกัน · หายเองเมื่อบิลจ่ายครบ
    ...(n.riskyTerms ?? []).map((r) => ({
      tone: 'warn',
      text: `คนนอก ไม่มัดจำ จ่ายทีหลัง · ${r.customer}${r.codes ? ` · ${r.codes}` : ''} · ${r.by}${r.releasedAt ? ` ปล่อย ${timeText(r.releasedAt)}` : ''} · ค้าง ${baht(r.balance)}${r.reason ? ` · "${r.reason}"` : ''}`,
      href: `/rentals/${r.rentalId}`,
    })),
    ...n.mismatches.map((m) => ({ tone: 'danger', text: `ปิดยอด ${m.userName} ${m.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(m.difference))}${m.note ? ` · ${m.note}` : ''}`, href: '/shift', open: { kind: 'shift', id: m.id } as Evidence })),
    ...n.cancellationsToday
      .filter((c) => c.usage !== 'not_released')
      .map((c) => ({ tone: 'warn', text: `${c.by ?? ''} ยกเลิกหลังปล่อยรถ ${timeText(c.at)}${c.reason ? ` · ${c.reason}` : ''}`, href: `/rentals/${c.rentalId}` })),
  ];

  return (
    <div className={styles.page}>
      <PageHeader kicker={`ตาเจ้าของร้าน · อัปเดต ${timeText(new Date().toISOString())}`} title="ตอนนี้ในร้าน" actions={<button type="button" className="btn" onClick={() => void now.reload()}>รีเฟรช</button>} />

      <div className={styles.kpis}>
        <Kpi main label="รถออกตอนนี้" value={`${n.out.length} คัน`} sub={n.overdueCount ? `เลยกำหนด ${n.overdueCount}` : 'กดดูรายคัน'} onClick={() => setEv({ kind: 'out' })} />
        <Kpi label="พาสปอร์ตในลิ้นชัก" value={`${n.passports.length} เล่ม`} sub="ตรงกับสัญญาที่ยังไม่คืน" onClick={() => setEv({ kind: 'passports' })} />
        <Kpi label="มัดจำเงินสดที่ถืออยู่" value={baht(n.cashDepositsHeld.total)} sub={`${n.cashDepositsHeld.count} สัญญา`} onClick={() => setEv({ kind: 'deposits' })} />
        <Kpi
          label="เงินสดที่ควรมี (กะที่เปิด)"
          value={baht(n.expectedCashNow)}
          sub={n.openShifts.length === 1 ? `กะของ${n.openShifts[0]!.userName} · เปิด ${timeText(n.openShifts[0]!.openedAt)}` : `${n.openShifts.length} กะเปิดอยู่`}
          onClick={() => setEv(n.openShifts.length === 1 ? { kind: 'openShift', id: n.openShifts[0]!.id } : { kind: 'cash' })}
        />
        <Kpi label="ยอดไม่ตรง 7 วัน" value={`${n.mismatches.length} กะ`} sub={n.mismatches.length ? `รวม ${baht(n.mismatches.reduce((t, m) => t + m.difference, 0))}` : 'ตรงทุกกะ'} onClick={() => setEv({ kind: 'mismatch' })} />
        <Kpi label="ยกเลิกวันนี้" value={String(n.cancellationsToday.length)} sub={n.cancellationsToday.length ? 'กดดูเหตุผล' : 'ไม่มี'} onClick={() => setEv({ kind: 'cancel' })} />
        {(() => {
          const k = n.fleet.evening ? 'evening' : 'morning';
          const f = n.fleet[k];
          const label = k === 'evening' ? 'นับรถเย็น' : 'นับรถเช้า';
          if (!f) return <Kpi label={label} value="ยังไม่นับ" sub={n.fleet.morningOverdue ? 'เลย 9:00 แล้ว' : 'ไปที่ นับรถเช้า/เย็น'} href="/fleet-count" />;
          return <Kpi label={label} value={!f.done ? 'กำลังนับ' : f.missing.length ? `หาย ${f.missing.length}` : 'ครบ'} sub={f.missing.join(', ') || 'กดดูผลรายคัน'} onClick={() => setEv({ kind: 'fleet', id: f.id, label })} />;
        })()}
        <Link href="/settings/billing" className={styles.kpi}>
          <span>ปล่อยรถวันนี้</span>
          <b>{n.releasedToday} คัน</b>
          <span>ดูค่าบริการระบบ</span>
        </Link>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>ต้องดู</h2>
          <span className={alerts.length ? 'badge badge-danger' : 'badge badge-ok'}>{alerts.length ? `${alerts.length} เรื่อง` : 'ไม่มี'}</span>
        </div>
        {alerts.length === 0 ? (
          <div className="card-body">
            <Empty>ทุกอย่างตรง · นับรถแล้ว ยอดเงินตรง ไม่มีรถออกโดยไม่บันทึก</Empty>
          </div>
        ) : (
          <ul className={styles.alerts}>
            {alerts.map((a, i) => (
              <li key={i} data-tone={a.tone}>
                {'open' in a && a.open ? (
                  <button type="button" className={styles.alertBtn} onClick={() => setEv(a.open!)}>
                    {a.text} → ดูที่มา
                  </button>
                ) : (
                  <Link href={a.href}>{a.text} →</Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className={styles.cols}>
        <section className="card" id="passports">
          <div className="card-head">
            <h2>พาสปอร์ตในลิ้นชัก</h2>
            <span className="muted" style={{ fontSize: 12 }}>เลขแสดง 4 ตัวท้าย</span>
          </div>
          {n.passports.length === 0 ? (
            <div className="card-body">
              <Empty>ไม่มีพาสปอร์ตค้าง</Empty>
            </div>
          ) : (
            <ul className={styles.rows}>
              {n.passports.map((p) => (
                <li key={p.rentalId}>
                  <span className={styles.slot}>{p.drawerSlot}</span>
                  <Link href={`/rentals/${p.rentalId}`} style={{ flex: 1, minWidth: 0 }}>
                    <b>{p.passportName}</b> <span className="muted">··{p.passportLast4}</span>
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {p.codes ?? ''} · คืน {dateTimeText(p.dueAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>รถออกอยู่</h2>
            <span className="muted" style={{ fontSize: 12 }}>{n.out.length} สัญญา</span>
          </div>
          {n.out.length === 0 ? (
            <div className="card-body">
              <Empty>ไม่มีรถออก</Empty>
            </div>
          ) : (
            <ul className={styles.rows}>
              {n.out.map((o) => (
                <li key={o.id}>
                  <b className={styles.codes}>{o.codes}</b>
                  <Link href={`/rentals/${o.id}`} style={{ flex: 1, minWidth: 0 }}>
                    {o.customer}
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      ออก {timeText(o.releasedAt)} · คืน {dateTimeText(o.dueAt)}
                      {o.depositMethod === 'passport' ? ` · พาสปอร์ต ${o.drawerSlot ?? ''}` : o.depositMethod === 'cash' ? ' · มัดจำเงินสด' : ''}
                    </span>
                  </Link>
                  {o.overdue && <span className="badge badge-danger">{overdueText(o.dueAt)}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>กะเงินสดที่เปิดอยู่</h2>
          </div>
          {n.openShifts.length === 0 ? (
            <div className="card-body">
              <Empty>ไม่มีกะเปิด</Empty>
            </div>
          ) : (
            <ul className={styles.rows}>
              {n.openShifts.map((s) => (
                <li key={s.id}>
                  <button type="button" className={styles.rowBtn} onClick={() => setEv({ kind: 'openShift', id: s.id })}>
                    <span style={{ flex: 1 }}>
                      <b>{s.userName}</b>
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        เปิด {timeText(s.openedAt)} · {s.lineCount} รายการ
                      </span>
                    </span>
                    <b>{baht(s.expectedCash)}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>นับรถวันนี้</h2>
            <Link href="/fleet-count" className="btn btn-sm">
              ไปนับ
            </Link>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(['morning', 'evening'] as const).map((k) => {
              const f = n.fleet[k];
              return (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>{k === 'morning' ? 'เช้า' : 'เย็น'}</span>
                  {!f ? (
                    <span className={k === 'morning' && n.fleet.morningOverdue ? 'badge badge-warn' : 'badge badge-neutral'}>ยังไม่นับ</span>
                  ) : !f.done ? (
                    <span className="badge badge-info">กำลังนับ</span>
                  ) : f.missing.length ? (
                    <span className="badge badge-danger">ไม่เจอ {f.missing.join(', ')}</span>
                  ) : (
                    <span className="badge badge-ok">ครบ</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <Modal open={!!ev} onClose={() => setEv(null)} title={ev ? `ที่มาของตัวเลข · ${evTitle(ev)}` : ''} width={680} labelledBy="evidence-title">
        {ev && (
          <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <EvidenceBody ev={ev} n={n} canReopen={isOwner} open={setEv} onChanged={() => void now.reload()} />
          </div>
        )}
      </Modal>
    </div>
  );
}

function evTitle(ev: Evidence): string {
  switch (ev.kind) {
    case 'out':
      return 'รถออกตอนนี้';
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

function Kpi({ label, value, sub, main, onClick, href }: { label: string; value: string; sub: string; main?: boolean; onClick?: () => void; href?: string }) {
  const body = (
    <>
      <span>{label}</span>
      <b>{value}</b>
      <span>{sub}</span>
    </>
  );
  if (href) {
    return (
      <Link href={href} className={styles.kpi} data-main={main || undefined}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={styles.kpi} data-main={main || undefined} onClick={onClick} aria-haspopup="dialog">
      {body}
    </button>
  );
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
    if (!n.out.length) return <Empty>ไม่มีรถออก</Empty>;
    return (
      <Rows
        head={['รถ', 'ลูกค้า', 'คืน']}
        rows={n.out.map((o) => [<b key="c">{o.codes}</b>, <Link key="l" href={`/rentals/${o.id}`}>{o.customer}</Link>, <span key="d">{dateTimeText(o.dueAt)}{o.overdue ? ` · ${overdueText(o.dueAt)}` : ''}</span>])}
        total={{ label: 'รวม', value: `${n.out.length} สัญญา` }}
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
