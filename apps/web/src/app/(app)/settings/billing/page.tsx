'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageSkeleton, Segmented } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { Usage } from '@/lib/api-owner';
import { baht, dateTimeText } from '@/lib/format';
import styles from './billing.module.css';

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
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
  const ym = (() => {
    const d = new Date();
    if (month === 'last') d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })();
  const usage = useLoad(() => api.get<Usage>(`/v1/owner/usage?month=${ym}`).then((r) => r.data), [ym]);

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (usage.error) return <Notice notice={{ kind: 'danger', text: usage.error }} />;
  if (!usage.data) return <PageSkeleton />;
  const u = usage.data;
  const max = Math.max(1, ...u.perDay.map((d) => d.releases));
  const csv = () => {
    const rows = [['เวลา', 'รถ', 'พนักงาน', 'รายการ', 'บาท'], ...u.events.map((e) => [dateTimeText(e.at), e.code, e.staff, e.kind === 'release' ? 'ปล่อยรถ' : 'ยกเลิกใน 15 นาที', String(e.amount / 100)])];
    const blob = new Blob(['﻿' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `usage-${u.month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        kicker="ตั้งค่า · เจ้าของ"
        title="ค่าบริการระบบ"
        actions={
          <Segmented
            label="เดือน"
            value={month}
            onChange={setMonth}
            options={[
              { value: 'this', label: 'เดือนนี้' },
              { value: 'last', label: 'เดือนก่อน' },
            ]}
          />
        }
      />
      <span className="badge badge-info" style={{ alignSelf: 'flex-start' }}>
        ไม่มีค่ารายเดือน · คันละ {baht(u.feePerRelease)} เมื่อปล่อยรถออกจริง · เดือนไหนไม่มีการเช่า ไม่มีบิล
      </span>

      <div className={styles.kpis}>
        <div className={styles.kpi} data-main>
          <span>{monthText(u.month)}</span>
          <b>{baht(u.amount)}</b>
          <span>ออกบิลวันที่ 1 ของเดือนถัดไป</span>
        </div>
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
          <span>แจ้งเจ้าของแล้วทุกครั้ง</span>
        </div>
      </div>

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

      <div className={styles.cols}>
        <section className="card">
          <div className="card-head">
            <h2>รายการที่ถูกนับ</h2>
            <button type="button" className="btn btn-sm" onClick={csv} disabled={!u.events.length}>
              ดาวน์โหลด CSV
            </button>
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
                        <Link href={`/rentals/${e.rentalId}`}>{e.code}</Link>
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

        <section className="card">
          <div className="card-head">
            <h2>บิลย้อนหลัง</h2>
          </div>
          {u.history.length === 0 ? (
            <div className="card-body">
              <Empty>ยังไม่มีบิลเดือนก่อน</Empty>
            </div>
          ) : (
            <ul className={styles.history}>
              {u.history.map((h) => (
                <li key={h.month}>
                  <span style={{ flex: 1 }}>
                    <b>{monthText(h.month)}</b>
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {h.releases} คัน
                    </span>
                  </span>
                  <b>{baht(h.amount)}</b>
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: 12, padding: '0 16px 12px' }}>จ่ายด้วย PromptPay · บิลออกวันที่ 1 ของเดือนถัดไป</p>
        </section>
      </div>
    </div>
  );
}
