'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useOpsFail, useOpsLoad } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { AR_BUCKET_LABEL, baht, thaiDate, type ArBucket, type OpsReceivables } from '@/lib/api-ops';
import styles from '../../ops.module.css';

const ORDER: ArBucket[] = ['not_due', 'd1_15', 'd16_30', 'd30_plus'];

/** PLT-10 · ยอดค้าง (ครบกำหนด 15 วันหลังออกบิล · Q7) · ไม่มีปุ่มล็อกหรือระงับร้าน (Q4-A) */
export default function OpsReceivablesPage() {
  const ar = useOpsLoad(() => api.get<OpsReceivables>('/v1/ops/receivables').then((r) => r.data));
  const fail = useOpsFail();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  async function remind(id: string, shop: string | null) {
    try {
      await api.post(`/v1/ops/invoices/${id}/remind`);
      setNotice({ kind: 'ok', text: `ส่งเตือนถึงเจ้าของร้าน${shop ?? ''}แล้ว (กล่องแจ้งเตือนในแอป + บนเครื่อง) · ส่งซ้ำได้อีกครั้งหลัง 24 ชม.` });
    } catch (e) {
      setNotice({ kind: 'warn', text: fail(e) });
    }
  }
  return (
    <>
      <h1>ยอดค้าง</h1>
      <p className={styles.note}>ครบกำหนด 15 วันหลังออกบิล · ยอดค้างไม่มีผลต่อการใช้งานร้าน · หน้านี้ไม่มีปุ่มล็อกหรือระงับร้าน</p>
 {notice && <div className={`alert alert-${notice.kind}`}>{notice.text}</div>}
      {ar.error && <LoadFailed what="ยอดค้าง" error={ar.error} onRetry={ar.reload} />}
      {!ar.data && !ar.error && <div className="skeleton" style={{ height: 160 }} />}
      {ar.data && (
        <>
          <div className={styles.kpis}>
            {ORDER.map((b) => (
              <div key={b} className={`card ${styles.kpi}`}>
                <span className={styles.kpiLabel}>{AR_BUCKET_LABEL[b]}</span>
                <span className={styles.kpiValue}>{ar.data!.buckets[b].count}</span>
                <span className={styles.kpiSub}>{ar.data!.buckets[b].count ? `${baht(ar.data!.buckets[b].amount)} บาท` : '–'}</span>
              </div>
            ))}
          </div>
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>บิลที่ยังไม่ชำระครบ</h2>
            </div>
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>ร้าน</th>
                  <th>บิล</th>
                  <th>คงเหลือ</th>
                  <th>ครบกำหนด</th>
                  <th>สถานะ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {ar.data.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      ไม่มียอดค้าง
                    </td>
                  </tr>
                )}
                {ar.data.rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="ร้าน">{r.shop}</td>
                    <td data-label="บิล">
                      <Link href={`/ops/billing/invoices/${r.id}`}>{r.number}</Link>
                    </td>
                    <td data-label="คงเหลือ">{baht(r.remaining)}</td>
                    <td data-label="ครบกำหนด">
                      {thaiDate(r.dueAt)}
                      {r.overdueDays > 0 ? ` · เลย ${r.overdueDays} วัน` : ''}
                    </td>
                    <td data-label="สถานะ">
                      {r.reported ? (
                        <Link href="/ops/payments" className="badge badge-info">
                          แจ้งโอนแล้ว · รอตรวจ
                        </Link>
                      ) : r.confirmed > 0 ? (
                        <span className="badge badge-warn">ชำระบางส่วน</span>
                      ) : (
                        <span className="badge badge-neutral">รอชำระ</span>
                      )}
                    </td>
                    <td data-label="">
                      {!r.reported && (
                        <button className="btn btn-sm" onClick={() => void remind(r.id, r.shop)}>
                          ส่งเตือนการชำระ
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <p className={styles.note}>ระบบเตือนเองวันครบกำหนดและเลยกำหนด 7 วัน · ข้อโต้แย้งยอดมาพร้อมเรื่องช่วยเหลือ (B8)</p>
        </>
      )}
    </>
  );
}
