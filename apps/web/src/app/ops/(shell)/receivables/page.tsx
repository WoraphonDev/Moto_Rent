'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Busy } from '@/components/busy';
import { Modal } from '@/components/motion';
import { useOpsFail, useOpsLoad } from '@/components/ops-me';
import { OpsChev, OpsEmpty, OpsHead } from '@/components/ops-ui';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { AR_BUCKET_LABEL, baht, thaiDate, type ArBucket, type OpsReceivables } from '@/lib/api-ops';
import styles from '../../ops.module.css';

const ORDER: ArBucket[] = ['not_due', 'd1_15', 'd16_30', 'd30_plus'];
type Row = OpsReceivables['rows'][number];

function StatusBadge({ r }: { r: Row }) {
  if (r.reported) return <span className="badge badge-info">แจ้งโอนแล้ว · รอตรวจ</span>;
  if (r.confirmed > 0) return <span className="badge badge-warn">ชำระบางส่วน</span>;
  return <span className="badge badge-neutral">รอชำระ</span>;
}

/** PLT-10 · ยอดค้าง (ครบกำหนด 15 วันหลังออกบิล · Q7) · ไม่มีปุ่มล็อกหรือระงับร้าน (Q4-A) · กดแถว = popup */
export default function OpsReceivablesPage() {
  const ar = useOpsLoad(() => api.get<OpsReceivables>('/v1/ops/receivables').then((r) => r.data));
  const fail = useOpsFail();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [peek, setPeek] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  async function remind(r: Row) {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/v1/ops/invoices/${r.id}/remind`);
      setNotice({ kind: 'ok', text: `ส่งเตือนถึงเจ้าของร้าน${r.shop ?? ''}แล้ว (กล่องแจ้งเตือนในแอป + บนเครื่อง) · ส่งซ้ำได้อีกครั้งหลัง 24 ชม.` });
      setPeek(null);
    } catch (e) {
      setNotice({ kind: 'warn', text: fail(e) });
      setPeek(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <OpsHead title="ยอดค้าง" sub="ครบกำหนด 15 วันหลังออกบิล · ยอดค้างไม่มีผลต่อการใช้งานร้าน · หน้านี้ไม่มีปุ่มล็อกหรือระงับร้าน" />
      {notice && (
        <div className={`alert alert-${notice.kind}`} role="status">
          {notice.text}
        </div>
      )}
      {ar.error && <LoadFailed what="ยอดค้าง" error={ar.error} onRetry={ar.reload} />}
      {!ar.data && !ar.error && <div className="skeleton" style={{ height: 160 }} />}
      {ar.data && (
        <>
          <div className={styles.kpis}>
            {ORDER.map((b) => (
              <div key={b} className={`card ${styles.kpi}`} data-hot={b !== 'not_due' && ar.data!.buckets[b].count > 0 ? '' : undefined}>
                <span className={styles.kpiLabel}>{AR_BUCKET_LABEL[b]}</span>
                <span className={styles.kpiValue}>{ar.data!.buckets[b].count}</span>
                <span className={styles.kpiSub}>{ar.data!.buckets[b].count ? `${baht(ar.data!.buckets[b].amount)} บาท` : '–'}</span>
              </div>
            ))}
          </div>
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>บิลที่ยังไม่ชำระครบ</h2>
              <span className={styles.note}>กดแถวเพื่อดูรายละเอียด</span>
            </div>
            {ar.data.rows.length === 0 ? (
              <OpsEmpty title="ไม่มียอดค้าง" />
            ) : (
              <table className="table table-stack">
                <thead>
                  <tr>
                    <th>ร้าน</th>
                    <th>บิล</th>
                    <th>คงเหลือ</th>
                    <th>ครบกำหนด</th>
                    <th>สถานะ</th>
                    <th aria-label="ดูรายละเอียด" />
                  </tr>
                </thead>
                <tbody>
                  {ar.data.rows.map((r) => (
                    <tr key={r.id} className={styles.rowBtn} onClick={() => setPeek(r)}>
                      <td data-label="ร้าน">
                        <button type="button" aria-haspopup="dialog" style={{ all: 'unset', cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); setPeek(r); }}>
                          <b>{r.shop}</b>
                        </button>
                      </td>
                      <td data-label="บิล" className={styles.mono}>
                        {r.number}
                      </td>
                      <td data-label="คงเหลือ" className={styles.num}>
                        <b>{baht(r.remaining)}</b> บาท
                      </td>
                      <td data-label="ครบกำหนด">
                        {thaiDate(r.dueAt)}
                        {r.overdueDays > 0 && (
                          <span style={{ display: 'block', color: 'var(--warn-text)', fontSize: 12.5 }}>เลย {r.overdueDays} วัน</span>
                        )}
                      </td>
                      <td data-label="สถานะ">
                        <StatusBadge r={r} />
                      </td>
                      <OpsChev />
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className={styles.note}>ระบบเตือนเองวันครบกำหนดและเลยกำหนด 7 วัน · ข้อโต้แย้งยอดมาพร้อมเรื่องช่วยเหลือ (B8)</p>
        </>
      )}

      <Modal open={!!peek} onClose={() => setPeek(null)} title={peek?.number ?? ''} headExtra={peek ? <StatusBadge r={peek} /> : undefined} labelledBy="ar-peek">
        {peek && (
          <>
            <div className="dialog-body">
              <dl className={styles.facts}>
                <dt>ร้าน</dt>
                <dd>{peek.shop}</dd>
                <dt>ยอดบิล</dt>
                <dd className={styles.num}>{baht(peek.total)} บาท</dd>
                <dt>รับแล้ว</dt>
                <dd className={styles.num}>{baht(peek.confirmed)} บาท</dd>
                <dt>คงเหลือ</dt>
                <dd className={styles.num}>
                  <b>{baht(peek.remaining)} บาท</b>
                </dd>
                <dt>ครบกำหนด</dt>
                <dd>
                  {thaiDate(peek.dueAt)}
                  {peek.overdueDays > 0 ? ` · เลย ${peek.overdueDays} วัน` : ''}
                </dd>
              </dl>
              {peek.reported ? (
                <div className="alert alert-info">ร้านแจ้งโอนแล้ว · ไปตรวจและจับคู่กับ statement ที่หน้าตรวจรับชำระ</div>
              ) : (
                <div className="alert alert-warn">ส่งเตือนถึงเจ้าของร้าน (กล่องแจ้งเตือนในแอป + บนเครื่อง) · ส่งซ้ำได้อีกครั้งหลัง 24 ชม.</div>
              )}
            </div>
            <div className="dialog-foot">
              <Link href={`/ops/billing/invoices/${peek.id}`} className="btn">
                เปิดบิล
              </Link>
              {peek.reported ? (
                <Link href="/ops/payments" className="btn btn-primary">
                  ไปตรวจรับชำระ
                </Link>
              ) : (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void remind(peek)}>
                  {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งเตือนการชำระ'}
                </button>
              )}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
