'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { OwnerNow } from '@/lib/api-owner';
import { baht, dateTimeText, overdueText, timeText } from '@/lib/format';
import styles from './owner.module.css';

const REFRESH_MS = 60_000;

/**
 * ตาเจ้าของร้าน (ADR 0002 ขั้น 6 · canvas "หน้าจอเจ้าของ" มือถือ + เว็บ)
 * รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต แม้ไม่อยู่ร้าน · รีเฟรชเองทุกนาที
 */
export default function OwnerPage() {
  const { me } = useMe();
  const now = useLoad(() => api.get<OwnerNow>('/v1/owner/now').then((r) => r.data));
  // เตือนเจ้าของที่ยังไม่เปิด 2 ชั้น (canvas "ตาเจ้าของร้าน · เตือนยังไม่เปิด 2 ชั้น") · ผู้จัดการไม่เห็น
  const isOwner = me.role === 'owner';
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
      .map((f) => ({ tone: 'danger', text: `นับรถแล้วไม่เจอ: ${f!.missing.join(', ')}`, href: '/fleet-count' })),
    ...n.unreleased.map((u) => ({ tone: 'warn', text: `${u.by} เปิดสัญญา ${u.customer} ตั้งแต่ ${timeText(u.createdAt)} แต่ยังไม่กดปล่อยรถ`, href: `/rentals/${u.rentalId}` })),
    ...n.mismatches.map((m) => ({ tone: 'danger', text: `ปิดยอด ${m.userName} ${m.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(m.difference))}${m.note ? ` · ${m.note}` : ''}`, href: '/shift' })),
    ...n.cancellationsToday
      .filter((c) => c.usage !== 'not_released')
      .map((c) => ({ tone: 'warn', text: `${c.by ?? ''} ยกเลิกหลังปล่อยรถ ${timeText(c.at)}${c.reason ? ` · ${c.reason}` : ''}`, href: `/rentals/${c.rentalId}` })),
  ];

  return (
    <div className={styles.page}>
      <PageHeader kicker={`ตาเจ้าของร้าน · อัปเดต ${timeText(new Date().toISOString())}`} title="ตอนนี้ในร้าน" actions={<button type="button" className="btn" onClick={() => void now.reload()}>รีเฟรช</button>} />

      <div className={styles.kpis}>
        <Link href="/rentals" className={styles.kpi} data-main>
          <span>รถออกอยู่</span>
          <b>{n.out.length} คัน</b>
          <span>{n.overdueCount ? `เลยกำหนด ${n.overdueCount}` : 'ไม่มีเลยกำหนด'}</span>
        </Link>
        <a href="#passports" className={styles.kpi}>
          <span>พาสปอร์ตในลิ้นชัก</span>
          <b>{n.passports.length} เล่ม</b>
          <span>มัดจำเงินสด {baht(n.cashDepositsHeld.total)}</span>
        </a>
        <Link href="/shift" className={styles.kpi}>
          <span>เงินสดที่ควรมีตอนนี้</span>
          <b>{baht(n.expectedCashNow)}</b>
          <span>{n.openShifts.length} กะเปิดอยู่</span>
        </Link>
        <Link href="/settings/billing" className={styles.kpi}>
          <span>ปล่อยรถวันนี้</span>
          <b>{n.releasedToday} คัน</b>
          <span>ยกเลิก {n.cancellationsToday.length}</span>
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
                <Link href={a.href}>{a.text} →</Link>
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
                  <span style={{ flex: 1 }}>
                    <b>{s.userName}</b>
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      เปิด {timeText(s.openedAt)} · {s.lines} รายการ
                    </span>
                  </span>
                  <b>{baht(s.expectedCash)}</b>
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
    </div>
  );
}
