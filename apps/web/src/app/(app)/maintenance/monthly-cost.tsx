'use client';

import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/motion';
import { Empty, getCached, Notice, pageCacheOwner, putCached, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { MaintenanceKind, MaintenanceRecord } from '@/lib/api-p2';
import { baht, dateText } from '@/lib/format';
import styles from './maintenance.module.css';

type Month = { month: string; total: number; jobs: number; vehicles: number; byKind: Partial<Record<MaintenanceKind, number>>; damage: number };
export type Monthly = { today: string; fleet: number; months: Month[] };

const KIND_LABEL: Record<MaintenanceKind, string> = {
  oil: 'น้ำมันเครื่อง',
  tire: 'ยาง',
  brake: 'เบรก',
  repair: 'ซ่อม',
  insurance: 'พ.ร.บ./ประกัน',
  tax: 'ภาษี',
  other: 'อื่นๆ',
};
/** สีแยกประเภทงาน (สีเรียบ ไม่ไล่เฉด) */
const KIND_COLOR: Record<MaintenanceKind, string> = {
  oil: 'var(--ch-cash)',
  tire: 'var(--ch-promptpay)',
  brake: 'var(--ch-card)',
  repair: 'var(--ch-transfer)',
  insurance: 'var(--accent)',
  tax: 'var(--navy)',
  other: 'var(--muted)',
};

const monthName = (m: string, opts: Intl.DateTimeFormatOptions = { month: 'short', year: 'numeric' }) => new Date(`${m}-01T00:00:00`).toLocaleDateString('th-TH', opts);
const lastDay = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
};
/** ช่อง CSV: ใส่ "" · กันสูตร Excel (ขึ้นต้น = + - @) */
const cell = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** แท็บค่าซ่อมรายเดือน (mock maint แบบ 1) */
export const MONTHLY_KEY = 'maint:monthly';
export const monthKey = (m: string) => `maint:month:${m}`;
export const fetchMonth = (month: string) => api.get<MaintenanceRecord[]>(`/v1/maintenance?from=${month}-01&to=${lastDay(month)}`).then((r) => ({ month, rows: r.data }));

let prefetching = false;
let failedAt = 0;
/** โหลดสรุปรายเดือน + รายการเดือนล่าสุดเข้าที่จำไว้ (เรียกซ้ำได้ ทำครั้งเดียว · ล้มแล้วพัก 10 วินาที) */
export function prefetchMonthly() {
  if (prefetching || Date.now() - failedAt < 10_000 || getCached(MONTHLY_KEY) !== null) return;
  prefetching = true;
  const owner = pageCacheOwner();
  Promise.resolve()
    .then(() => api.get<Monthly>('/v1/maintenance/monthly'))
    .then(async (r) => {
      putCached(MONTHLY_KEY, r.data, owner);
      const m = r.data.months?.[0]?.month;
      if (m) putCached(monthKey(m), await fetchMonth(m), owner);
    })
    .catch(() => (failedAt = Date.now()))
    .finally(() => (prefetching = false));
}

export function MonthlyCost() {
  const data = useLoad(() => api.get<Monthly>('/v1/maintenance/monthly').then((r) => r.data), [], MONTHLY_KEY);
  // เดือนแรกพร้อมตั้งแต่แรกเมื่อมีข้อมูลที่โหลดไว้แล้ว (ไม่ต้องรออีกรอบ render)
  const [month, setMonth] = useState<string | null>(() => data.data?.months?.[0]?.month ?? null);
  // โหลดเร็ว (< 200ms) = ไม่ต้องโชว์ skeleton แวบเดียว
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 200);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!month && data.data?.months?.[0]) setMonth(data.data.months[0].month);
  }, [data.data, month]);
  // คำตอบติดเดือนไว้ · กดเปลี่ยนเดือนเร็วๆ แล้วคำตอบเก่ามาทีหลัง = ไม่ใช้ (ไม่ให้รายการเดือนหนึ่งขึ้นใต้หัวอีกเดือน)
  const loaded = useLoad(() => (month ? fetchMonth(month) : Promise.resolve(null)), [month], month ? monthKey(month) : undefined);
  const records = { error: loaded.error, data: loaded.data && loaded.data.month === month ? loaded.data.rows : null };

  if (data.error) return <Notice notice={{ kind: 'danger', text: data.error }} />;
  if (!data.data || !month) return slow ? <Skeleton h={240} /> : <div style={{ minHeight: 240 }} aria-busy="true" />;
  const months = data.data.months;
  const i = months.findIndex((m) => m.month === month);
  const cur = months[i]!;
  const prev = months[i + 1];
  const diff = prev ? cur.total - prev.total : 0;
  const kinds = (Object.keys(KIND_LABEL) as MaintenanceKind[]).map((k) => ({ k, v: cur.byKind[k] ?? 0 })).filter((x) => x.v > 0);
  const six = months.slice(Math.max(0, i - 2), Math.max(0, i - 2) + 6).slice().reverse();
  const sixMax = Math.max(1, ...six.map((m) => m.total));
  const rows = records.data ?? [];
  const perAsset = new Map<string, { code: string; cost: number; n: number }>();
  for (const r of rows) {
    const x = perAsset.get(r.assetId) ?? { code: r.code, cost: 0, n: 0 };
    x.cost += r.cost;
    x.n += 1;
    perAsset.set(r.assetId, x);
  }
  const top = [...perAsset.values()].sort((a, b) => b.cost - a.cost).slice(0, 5);

  function exportCsv() {
    const head = ['วันที่', 'รถ', 'งาน', 'รายละเอียด', 'ไมล์', 'บาท', 'บันทึกโดย'];
    const lines = rows.map((r) => [r.performedOn, r.code, KIND_LABEL[r.kind], r.description, r.odometer ?? '', (r.cost / 100).toFixed(2), r.by].map(cell).join(','));
    const blob = new Blob([`﻿${[head.map(cell).join(','), ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ค่าซ่อม-${month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className={styles.md}>
      <section className={`card ${styles.queue}`} aria-label="รายการเดือน">
        <ul className={styles.months}>
          {months.map((m, j) => {
            const p = months[j + 1];
            const up = p ? m.total - p.total : 0;
            return (
              <li key={m.month}>
                <button type="button" className={styles.qRow} aria-current={m.month === month || undefined} onClick={() => setMonth(m.month)}>
                  <span className={styles.qText}>
                    <span>{monthName(m.month, { month: 'long', year: 'numeric' })}</span>
                    <small>{m.jobs} งาน</small>
                  </span>
                  <b>{baht(m.total)}</b>
                  <span className={styles.trend} data-up={up > 0 || undefined} aria-label={up > 0 ? 'มากกว่าเดือนก่อน' : up < 0 ? 'น้อยกว่าเดือนก่อน' : 'เท่าเดือนก่อน'}>
                    {up > 0 ? '▲' : up < 0 ? '▼' : '–'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className={styles.detail}>
        <div className={styles.kpis}>
          <div>
            <span>รวม {monthName(month)}</span>
            <b>{baht(cur.total)}</b>
            <small>{prev ? `${diff >= 0 ? '+' : '−'}${baht(Math.abs(diff))} จากเดือนก่อน` : '—'}</small>
          </div>
          <div>
            <span>งาน · คัน</span>
            <b>
              {cur.jobs} งาน · {cur.vehicles} คัน
            </b>
          </div>
          <div>
            <span>เฉลี่ยต่อคันทั้งร้าน</span>
            <b>{baht(data.data.fleet ? Math.round(cur.total / data.data.fleet) : 0)}</b>
            <small>รถ {data.data.fleet} คัน</small>
          </div>
          <div>
            <span>ค่าเสียหายที่เรียกเก็บลูกค้า</span>
            <b>{baht(cur.damage)}</b>
          </div>
        </div>

        <section className="card card-body">
          <h3 className={styles.h3}>แยกตามประเภทงาน</h3>
          {kinds.length === 0 ? (
            <Empty>เดือนนี้ยังไม่มีค่าซ่อม</Empty>
          ) : (
            <>
              <div className={styles.seg} aria-hidden="true">
                {kinds.map((x) => (
                  <i key={x.k} style={{ flex: `${x.v} 0 0`, background: KIND_COLOR[x.k] }} />
                ))}
              </div>
              <ul className={styles.kindRows}>
                {kinds.map((x) => (
                  <li key={x.k}>
                    <span>
                      <i style={{ background: KIND_COLOR[x.k] }} aria-hidden="true" /> {KIND_LABEL[x.k]}
                    </span>
                    <b>{baht(x.v)}</b>
                    <small>{Math.round((x.v / cur.total) * 100)}%</small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <div className={styles.twoCards}>
          <section className="card card-body">
            <h3 className={styles.h3}>คันที่ค่าซ่อมสูงสุด</h3>
            {top.length === 0 ? (
              <p className="muted">—</p>
            ) : (
              <ol className={styles.top}>
                {top.map((x) => (
                  <li key={x.code}>
                    <b>{x.code}</b> <span className="muted">{x.n} งาน</span>
                    <b>{baht(x.cost)}</b>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section className="card card-body">
            <h3 className={styles.h3}>6 เดือน</h3>
            <div className={styles.bars}>
              {six.map((m) => (
                <button key={m.month} type="button" aria-pressed={m.month === month} aria-label={`${monthName(m.month, { month: 'long', year: 'numeric' })} ${baht(m.total)}`} onClick={() => setMonth(m.month)}>
                  <i style={{ height: `${Math.max(3, (m.total / sixMax) * 100)}%` }} />
                  <small>{monthName(m.month, { month: 'short' })}</small>
                </button>
              ))}
            </div>
          </section>
        </div>

        <section className="card">
          <div className="card-head">
            <h2>รายการทั้งหมด</h2>
            <button type="button" className="btn btn-sm" disabled={!records.data || !rows.length} onClick={exportCsv}>
              ส่งออก CSV
            </button>
          </div>
          {records.error && <Notice notice={{ kind: 'danger', text: records.error }} />}
          {!records.data && !records.error ? (
            <div style={{ padding: 16, minHeight: 112 }} aria-busy="true">
              {slow && <Skeleton h={80} />}
            </div>
          ) : rows.length === 0 ? (
            <Empty>ไม่มีรายการ</Empty>
          ) : (
            <div className="scroll-x">
              <table className="table table-stack">
                <thead>
                  <tr>
                    <th scope="col">วันที่</th>
                    <th scope="col">รถ</th>
                    <th scope="col">งาน</th>
                    <th scope="col" style={{ textAlign: 'right' }}>
                      บาท
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td data-label="วันที่">{dateText(r.performedOn)}</td>
                      <td data-label="รถ">
                        <b>{r.code}</b>
                      </td>
                      <td data-label="งาน">
                        {KIND_LABEL[r.kind]} · {r.description}
                      </td>
                      <td data-label="บาท" style={{ textAlign: 'right' }}>
                        {baht(r.cost)}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" colSpan={3}>
                      รวม {rows.length} รายการ
                    </th>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{baht(rows.reduce((s, r) => s + r.cost, 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
