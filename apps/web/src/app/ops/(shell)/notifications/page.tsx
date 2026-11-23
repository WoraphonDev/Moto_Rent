'use client';

import { useState } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { ago, hasOpsRole, thaiDateTime, type OpsNotifications } from '@/lib/api-ops';
import styles from '../../ops.module.css';

const STATUS: Record<string, [string, string]> = {
  pending: ['รอส่ง', 'badge-neutral'],
  retrying: ['กำลังลองใหม่', 'badge-warn'],
  sent: ['ส่งแล้ว', 'badge-ok'],
  failed: ['ล้มเหลวถาวร', 'badge-danger'],
};
const KIND: Record<string, string> = {
  cancel_after_release: 'ยกเลิกหลังปล่อย',
  cash_mismatch: 'ยอดเงินไม่ตรง',
  fleet_missing: 'นับรถไม่เจอ',
  morning_count_overdue: 'ยังไม่นับรถเช้า',
  platform_invoice: 'บิลค่าบริการ',
  test: 'ทดสอบ',
};

/** PLT-11 · สถานะการส่งแจ้งเตือน (ไม่แสดงเนื้อความ · แก้ผู้รับ/ช่องทางแทนร้านไม่ได้) */
export default function OpsNotificationsPage() {
  const me = useOpsMe();
  const fail = useOpsFail();
  const canRetry = hasOpsRole(me, 'admin', 'support');
  const [status, setStatus] = useState('');
  const d = useOpsLoad(() => api.get<OpsNotifications>(`/v1/ops/notifications${status ? `?status=${status}` : ''}`).then((r) => r.data), [status]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  const stale = d.data && (!d.data.health.lastTickAt || Date.now() - new Date(d.data.health.lastTickAt).getTime() > 5 * 60_000);

  return (
    <>
      <h1>สถานะการส่งแจ้งเตือน</h1>
      {notice && <div className={`alert alert-${notice.kind}`}>{notice.text}</div>}
      {d.error && <LoadFailed what="สถานะแจ้งเตือน" error={d.error} onRetry={d.reload} />}
      {d.data && (
        <>
          {stale && (
            <div className="alert alert-warn" role="alert">
              <span>
                <b>ตัวส่งไม่ทำงาน{d.data.health.lastTickAt ? ` ${ago(d.data.health.lastTickAt)}` : ''}</b> · รายการรอส่งค้าง {d.data.health.pending} · กล่องแจ้งเตือนในแอปของร้านยังได้รับครบเมื่อกลับมา · ไม่ส่งซ้ำ
              </span>
            </div>
          )}
          <div className={styles.kpis}>
            <div className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>ส่งแล้ว 24 ชม.</span>
              <span className={styles.kpiValue}>{d.data.health.sent24h}</span>
            </div>
            <div className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>กำลังลองใหม่</span>
              <span className={styles.kpiValue}>{d.data.health.retrying}</span>
              <span className={styles.kpiDef}>ถอยเวลา 1 → 5 → 30 นาที</span>
            </div>
            <div className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>ล้มเหลวถาวร (30 วัน)</span>
              <span className={styles.kpiValue}>{d.data.health.failed}</span>
              <span className={styles.kpiDef}>หยุดลองแล้ว</span>
            </div>
            <div className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>รอส่ง (outbox)</span>
              <span className={styles.kpiValue}>{d.data.health.pending}</span>
              <span className={styles.kpiDef}>ตัวส่งทำงานล่าสุด {d.data.health.lastTickAt ? ago(d.data.health.lastTickAt) : 'ยังไม่เคย'}</span>
            </div>
          </div>
        </>
      )}
      <div className={styles.filters}>
        <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="สถานะ">
          <option value="">ทุกสถานะ</option>
          <option value="failed">ล้มเหลว</option>
          <option value="retrying">กำลังลองใหม่</option>
          <option value="sent">ส่งแล้ว</option>
          <option value="pending">รอส่ง</option>
        </select>
      </div>
      {d.data && (
        <section className="card scroll-x">
          <table className="table table-stack">
            <thead>
              <tr>
                <th>เวลา</th>
                <th>ร้าน</th>
                <th>เรื่อง</th>
                <th>ผู้รับ</th>
                <th>ครั้งที่ลอง</th>
                <th>สถานะ</th>
                <th>ข้อผิดพลาดล่าสุด</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.data.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="muted">
                    ไม่มีรายการ
                  </td>
                </tr>
              )}
              {d.data.rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="เวลา">{thaiDateTime(r.at)}</td>
                  <td data-label="ร้าน">{r.shop}</td>
                  <td data-label="เรื่อง">{KIND[r.kind] ?? r.kind}</td>
                  <td data-label="ผู้รับ">
                    {r.recipient} ({r.recipientRole === 'owner' ? 'เจ้าของ' : r.recipientRole === 'manager' ? 'ผจก.' : '–'}) · บนเครื่อง
                  </td>
                  <td data-label="ครั้งที่ลอง">{r.attempts}</td>
                  <td data-label="สถานะ">
                    <span className={`badge ${STATUS[r.status]?.[1] ?? 'badge-neutral'}`}>{STATUS[r.status]?.[0] ?? r.status}</span>
                  </td>
                  <td data-label="ข้อผิดพลาดล่าสุด">{r.lastError ?? '–'}</td>
                  <td data-label="">
                    {canRetry && r.status === 'failed' && (
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          try {
                            await api.post(`/v1/ops/notifications/${r.id}/retry`);
                            setNotice({ kind: 'ok', text: 'สั่งลองส่งใหม่แล้ว · ส่งรายการเดิม ไม่เกิดซ้ำ' });
                            void d.reload();
                          } catch (e) {
                            setNotice({ kind: 'danger', text: fail(e) });
                          }
                        }}
                      >
                        ลองส่งใหม่
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className={styles.note}>ไม่แสดงเนื้อความแจ้งเตือน · ข้อความไม่มีข้อมูลพาสปอร์ตหรือ token · ทีมงานแก้ผู้รับหรือช่องทางแทนร้านไม่ได้ · ผู้รับปิดแจ้งเตือน (410) ส่งต่อไม่ได้จนกว่าผู้รับจะเปิดเอง</p>
    </>
  );
}
