'use client';

import { useState } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { ago, hasOpsRole, thaiDateTime, type OpsNotifications } from '@/lib/api-ops';
import { Busy } from '@/components/busy';
import { Modal } from '@/components/motion';
import { OpsChev, OpsEmpty, OpsHead } from '@/components/ops-ui';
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

  const [peek, setPeek] = useState<OpsNotifications['rows'][number] | null>(null);
  const [busy, setBusy] = useState(false);
  async function retry(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/v1/ops/notifications/${id}/retry`);
      setNotice({ kind: 'ok', text: 'สั่งลองส่งใหม่แล้ว · ส่งรายการเดิม ไม่เกิดซ้ำ' });
      void d.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: fail(e) });
    } finally {
      setBusy(false);
      setPeek(null);
    }
  }
  const who = (r: OpsNotifications['rows'][number]) => `${r.recipient} (${r.recipientRole === 'owner' ? 'เจ้าของ' : r.recipientRole === 'manager' ? 'ผจก.' : '–'}) · บนเครื่อง`;
  const FILTER: Array<[string, string]> = [
    ['', 'ทุกสถานะ'],
    ['failed', 'ล้มเหลว'],
    ['retrying', 'กำลังลองใหม่'],
    ['sent', 'ส่งแล้ว'],
    ['pending', 'รอส่ง'],
  ];

  return (
    <>
      <OpsHead title="สถานะการส่งแจ้งเตือน" sub="ไม่แสดงเนื้อความแจ้งเตือน · ทีมงานแก้ผู้รับหรือช่องทางแทนร้านไม่ได้" />
      {notice && (
        <div className={`alert alert-${notice.kind}`} role="status">
          {notice.text}
        </div>
      )}
      {d.error && <LoadFailed what="สถานะแจ้งเตือน" error={d.error} onRetry={d.reload} />}
      {!d.data && !d.error && <div className="skeleton" style={{ height: 160 }} />}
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
            <div className={`card ${styles.kpi}`} data-hot={d.data.health.retrying > 0 ? '' : undefined}>
              <span className={styles.kpiLabel}>กำลังลองใหม่</span>
              <span className={styles.kpiValue}>{d.data.health.retrying}</span>
              <span className={styles.kpiDef}>ถอยเวลา 1 → 5 → 30 นาที</span>
            </div>
            <div className={`card ${styles.kpi}`} data-hot={d.data.health.failed > 0 ? '' : undefined}>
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
          <section className="card">
            <div className={styles.filters}>
              <div className={styles.chips} role="group" aria-label="กรองสถานะ">
                {FILTER.map(([k, l]) => (
                  <button key={k || 'all'} type="button" className={styles.chip} aria-pressed={status === k} onClick={() => setStatus(k)}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            {d.data.rows.length === 0 ? (
              <OpsEmpty title="ไม่มีรายการ" />
            ) : (
              <div className="scroll-x">
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th>เวลา</th>
                      <th>ร้าน</th>
                      <th>เรื่อง</th>
                      <th>ผู้รับ</th>
                      <th>ครั้งที่ลอง</th>
                      <th>สถานะ</th>
                      <th aria-label="ดูรายละเอียด" />
                    </tr>
                  </thead>
                  <tbody>
                    {d.data.rows.map((r) => (
                      <tr key={r.id} className={styles.rowBtn} onClick={() => setPeek(r)}>
                        <td data-label="เวลา">{thaiDateTime(r.at)}</td>
                        <td data-label="ร้าน">
                          <button type="button" aria-haspopup="dialog" style={{ all: 'unset', cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); setPeek(r); }}>
                            <b>{r.shop}</b>
                          </button>
                        </td>
                        <td data-label="เรื่อง">{KIND[r.kind] ?? r.kind}</td>
                        <td data-label="ผู้รับ">{who(r)}</td>
                        <td data-label="ครั้งที่ลอง" className={styles.num}>
                          {r.attempts}
                        </td>
                        <td data-label="สถานะ">
                          <span className={`badge ${STATUS[r.status]?.[1] ?? 'badge-neutral'}`}>{STATUS[r.status]?.[0] ?? r.status}</span>
                        </td>
                        <OpsChev />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      <p className={styles.note}>ไม่แสดงเนื้อความแจ้งเตือน · ข้อความไม่มีข้อมูลพาสปอร์ตหรือ token · ทีมงานแก้ผู้รับหรือช่องทางแทนร้านไม่ได้ · ผู้รับปิดแจ้งเตือน (410) ส่งต่อไม่ได้จนกว่าผู้รับจะเปิดเอง</p>

      <Modal
        open={!!peek}
        onClose={() => setPeek(null)}
        title={peek ? (KIND[peek.kind] ?? peek.kind) : ''}
        headExtra={peek ? <span className={`badge ${STATUS[peek.status]?.[1] ?? 'badge-neutral'}`}>{STATUS[peek.status]?.[0] ?? peek.status}</span> : undefined}
        labelledBy="noti-peek"
      >
        {peek && (
          <>
            <div className="dialog-body">
              <dl className={styles.facts}>
                <dt>เวลา</dt>
                <dd>{thaiDateTime(peek.at)}</dd>
                <dt>ร้าน</dt>
                <dd>{peek.shop}</dd>
                <dt>ผู้รับ</dt>
                <dd>{who(peek)}</dd>
                <dt>ครั้งที่ลอง</dt>
                <dd className={styles.num}>{peek.attempts}</dd>
                <dt>ข้อผิดพลาดล่าสุด</dt>
                <dd>{peek.lastError ?? '–'}</dd>
              </dl>
              {peek.status === 'failed' && <div className="alert alert-danger">หยุดลองแล้ว · กล่องแจ้งเตือนในแอปของร้านได้รับครบอยู่แล้ว</div>}
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn" onClick={() => setPeek(null)}>
                ปิด
              </button>
              {canRetry && peek.status === 'failed' && (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void retry(peek.id)}>
                  {busy ? <Busy>กำลังสั่ง…</Busy> : 'ลองส่งใหม่'}
                </button>
              )}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
