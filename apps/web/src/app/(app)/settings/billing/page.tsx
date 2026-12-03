'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HelpButton } from '@/components/help-button';
import { PageSkeleton, Segmented } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { PlatformInvoiceRow, Usage } from '@/lib/api-owner';
import { baht, dateText, dateTimeText } from '@/lib/format';
import styles from './billing.module.css';

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const prevMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const monthText = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${(y ?? 0) + 543}`;
};

/**
 * ค่าบริการระบบ (ADR 0002 ขั้น 7 · canvas "ค่าบริการระบบ" เว็บ + มือถือ)
 * ไม่มีค่ารายเดือน · 6 บาทต่อคันที่ปล่อยออกจริง · ต่อเวลาและยกเลิกใน 15 นาทีไม่คิด
 */
export default function BillingPage() {
  const { me } = useMe();
  const [month, setMonth] = useState<'this' | 'last'>('this');
  // FIX-BIL-01d: เดือนนี้ = เดือนตามเขตเวลาร้านจากระบบ (ไม่ใช้นาฬิกาเครื่อง) · เดือนก่อน = ก่อนหน้าเดือนที่ระบบบอก
  const [thisMonth, setThisMonth] = useState<string | null>(null);
  const ym = month === 'this' || !thisMonth ? null : prevMonth(thisMonth);
  const usage = useLoad(
    () =>
      api.get<Usage>(ym ? `/v1/owner/usage?month=${ym}` : '/v1/owner/usage').then((r) => {
        if (!ym) setThisMonth(r.data.month);
        return r.data;
      }),
    [ym],
  );
  const invoices = useLoad(() => api.get<{ rows: PlatformInvoiceRow[] }>('/v1/billing/invoices').then((r) => r.data.rows));

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (usage.error) return <Notice notice={{ kind: 'danger', text: usage.error }} />;
  if (!usage.data) return <PageSkeleton />;
  const u = usage.data;
  const max = Math.max(1, ...u.perDay.map((d) => d.releases));
  // FIX-BIL-01c: CSV จากระบบ ครบทุกรายการของเดือน (เดิมได้แค่รายการที่โหลดมาในหน้า)
  const csvHref = `/api/v1/owner/usage.csv?month=${u.month}`;
  const latest = invoices.data?.[0] ?? null;
  // เดือนที่ยังไม่มีการปล่อยรถ = ไม่ต้องกางการ์ดว่าง 3 ใบและตัวเลข 0 สามช่อง (เจ้าของ 27 พ.ย.)
  const idle = u.billableReleases === 0 && u.events.length === 0 && u.extensions === 0;
  const noInvoices = invoices.data?.length === 0;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker="ตั้งค่า · เจ้าของ"
        title="ค่าบริการระบบ"
        actions={
          <>
            <Segmented
              label="เดือน"
              value={month}
              onChange={setMonth}
              options={[
                { value: 'this', label: 'เดือนนี้' },
                { value: 'last', label: 'เดือนก่อน' },
              ]}
            />
            <HelpButton screen="billing" />
          </>
        }
      />
      <span className={`badge badge-info ${styles.note}`}>
        ไม่มีค่ารายเดือน · คันละ {baht(u.feePerRelease)} เมื่อปล่อยรถออกจริง · เดือนไหนไม่มีการเช่า ไม่มีบิล
      </span>

      {latest && latest.status === 'issued' && (
        <div className="alert alert-warn" role="status" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 200 }}>
            <b>
              บิลเดือน{monthText(latest.period)} {baht(latest.total)} รอชำระ
            </b>{' '}
            · ครบกำหนด {dateText(latest.dueAt)}
          </span>
          <Link className="btn btn-sm" href={`/settings/billing/invoices/${latest.id}`}>
            ดูบิล
          </Link>
        </div>
      )}

      <div className={styles.kpis}>
        <div className={styles.kpi} data-main>
          <span>{monthText(u.month)}</span>
          <b>{baht(u.amount)}</b>
          <span>{month === 'this' ? 'กำลังนับ · ยังไม่ใช่บิล · ออกบิลวันที่ 3 ของเดือนถัดไป' : 'ดูบิลจริงในรายการบิลที่ออกแล้ว'}</span>
        </div>
        {!idle && (
        <>
        <div className={styles.kpi}>
          <span>ปล่อยรถที่นับ</span>
          <b>{u.billableReleases} คัน</b>
          <span>× {baht(u.feePerRelease)}</span>
        </div>
        <div className={styles.kpi}>
          <span>ต่อเวลา (ไม่คิด)</span>
          <b>{u.extensions} ครั้ง</b>
          <span>ฟรีทุกครั้ง</span>
        </div>
        <div className={styles.kpi}>
          <span>ยกเลิกใน 15 นาที (ไม่คิด)</span>
          <b>{u.freeCancellations} ครั้ง</b>
          <span>ดูรายการได้ด้านล่าง</span>
        </div>
        </>
        )}
      </div>

      {idle && (
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
          ยังไม่มีการปล่อยรถ{month === 'this' ? 'เดือนนี้' : 'เดือนก่อน'} · ปล่อยรถคันแรกแล้ว รายการและกราฟรายวันจะขึ้นที่นี่
          {noInvoices && ' · ยังไม่มีบิล บิลแรกออกหลังสิ้นเดือนที่มีการปล่อยรถ'}
        </p>
      )}

      {!idle && (
      <section className="card">
        <div className="card-head">
          <h2>ปล่อยรถรายวัน</h2>
          <span className="muted" style={{ fontSize: 12 }}>แท่งละ 1 วัน · สูงสุด {max} คัน</span>
        </div>
        <div className="card-body">
          {u.perDay.length === 0 ? (
            <Empty>ยังไม่มีการปล่อยรถเดือนนี้</Empty>
          ) : (
            <div className={styles.bars} role="img" aria-label={`จำนวนรถที่ปล่อยต่อวัน รวม ${u.billableReleases} คัน`}>
              {u.perDay.map((d) => (
                <i key={d.date} style={{ height: `${Math.round((Math.max(0, d.releases) / max) * 100)}%` }} title={`${d.date}: ${d.releases} คัน`} />
              ))}
            </div>
          )}
        </div>
      </section>
      )}

      <div className={styles.cols}>
        {!idle && (
        <section className="card">
          <div className="card-head">
            <h2>รายการที่ถูกนับ</h2>
            {u.events.length ? (
              <a className="btn btn-sm" href={csvHref} download>
                ดาวน์โหลด CSV ทั้งหมด
              </a>
            ) : (
              <button type="button" className="btn btn-sm" disabled>
                ดาวน์โหลด CSV
              </button>
            )}
          </div>
          {u.events.length === 0 ? (
            <div className="card-body">
              <Empty>ไม่มีรายการ</Empty>
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>เวลา</th>
                    <th>รถ</th>
                    <th>พนักงาน</th>
                    <th className={styles.r}>บาท</th>
                  </tr>
                </thead>
                <tbody>
                  {u.events.slice(0, 50).map((e, i) => (
                    <tr key={i}>
                      <td>{dateTimeText(e.at)}</td>
                      <td>
                        <Link href={`/rentals/${e.rentalId}`} className="tap">{e.code}</Link>
                      </td>
                      <td>{e.staff}</td>
                      <td className={styles.r}>{e.kind === 'release' ? baht(e.amount) : <span className="badge badge-warn">ยกเลิกใน 15 นาที · {baht(e.amount)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {u.events.length > 50 && <p className="muted" style={{ fontSize: 12, padding: '8px 16px' }}>แสดง 50 จาก {u.events.length} รายการ · ดูทั้งหมดใน CSV</p>}
        </section>
        )}

        {/* ยังไม่มีบิลและเดือนนี้ว่าง = บอกไว้ในบรรทัดเดียวด้านบนแล้ว */}
        {!(idle && noInvoices) && (
        <section className="card">
          <div className="card-head">
            <h2>บิลที่ออกแล้ว</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              ออกโดยทีมผู้ให้บริการ · ร้านแก้ไม่ได้
            </span>
          </div>
          {invoices.error ? (
            <div className="card-body">
              <Notice notice={{ kind: 'warn', text: `โหลดรายการบิลไม่สำเร็จ · ${invoices.error}` }} />
            </div>
          ) : !invoices.data ? (
            <div className="card-body">
              <div className="skeleton" style={{ height: 60 }} />
            </div>
          ) : invoices.data.length === 0 ? (
            <div className="card-body">
              <Empty>ยังไม่มีบิล · บิลแรกออกหลังสิ้นเดือนที่มีการปล่อยรถ · เดือนไหนไม่มีการเช่า ไม่มีบิล</Empty>
            </div>
          ) : (
            <ul className={styles.history}>
              {invoices.data.map((h) => (
                <li key={h.id}>
                  <span style={{ flex: 1 }}>
                    <Link href={`/settings/billing/invoices/${h.id}`}>
                      <b>{monthText(h.period)}</b>
                    </Link>
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {h.number} · {h.releases} คัน
                    </span>
                  </span>
                  <span style={{ textAlign: 'right' }}>
                    <b>{baht(h.total)}</b>
                    <span className={`badge ${h.status === 'paid' ? 'badge-ok' : h.status === 'issued' ? 'badge-warn' : 'badge-neutral'}`} style={{ display: 'block', marginTop: 2 }}>
                      {h.status === 'paid' ? 'ชำระแล้ว' : h.status === 'issued' ? 'รอชำระ' : 'ไม่มียอด'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        )}
      </div>
    </div>
  );
}
