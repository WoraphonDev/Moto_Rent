'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useOpsLoad } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, thaiDateTime } from '@/lib/api-ops';
import { STATUS_BADGE, STATUS_LABEL, TOPIC_LABEL, type SupportStatus, type SupportTopic } from '@/lib/support';
import { OpsEmpty, OpsHead } from '@/components/ops-ui';
import styles from '../../ops.module.css';

interface Row {
  id: string;
  number: string;
  orgId: string;
  shop: string;
  topic: SupportTopic;
  status: SupportStatus;
  openedBy: string;
  disputedAmount: number | null;
  assignedToMe: boolean;
  assigned: boolean;
  updatedAt: string;
  messages: number;
  lastFrom: string | null;
}

const FILTERS: Array<[string, string]> = [
  ['open', 'ยังไม่ปิด'],
  ['new', 'เรื่องใหม่'],
  ['waiting_shop', 'รอร้านตอบ'],
  ['answered', 'ตอบแล้ว'],
  ['closed', 'ปิดแล้ว'],
];

/** PLT-05 · เรื่องช่วยเหลือ · ผู้ดูแล/ซัพพอร์ตเห็นทุกเรื่อง · ออกบิล/ตรวจรับชำระเห็นเรื่องบิล */
export default function OpsSupportPage() {
  const [status, setStatus] = useState('open');
  const list = useOpsLoad(() => api.get<{ rows: Row[] }>(`/v1/ops/support?status=${status}`).then((r) => r.data.rows), [status]);
  return (
    <>
      <OpsHead title="เรื่องช่วยเหลือ" sub="เรื่องที่ร้านส่งจากหน้า “ขอความช่วยเหลือ” และการโต้แย้งยอดบิล · ไม่มีเรื่องกู้บัญชี (ร้านกู้เองทางอีเมล)" />
      <div className="card">
      <div className={styles.filters}>
        <div className={styles.chips} role="group" aria-label="สถานะเรื่อง">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" className={styles.chip} aria-pressed={status === k} onClick={() => setStatus(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {list.error && (
        <div style={{ padding: 14 }}>
          <LoadFailed what="เรื่องช่วยเหลือ" error={list.error} onRetry={list.reload} />
        </div>
      )}
      {!list.data && !list.error && <div className="skeleton" style={{ height: 160, margin: 14 }} />}
      {list.data && list.data.length === 0 && <OpsEmpty title="ไม่มีเรื่องในสถานะนี้" />}
      {list.data && list.data.length > 0 && (
        <div className="scroll-x">
          <table className="table table-stack">
            <thead>
              <tr>
                <th>เรื่อง</th>
                <th>ร้าน</th>
                <th>สถานะ</th>
                <th>ล่าสุด</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((r) => (
                <tr key={r.id}>
                  <td className={styles.wrapCell} data-label="เรื่อง">
                    <Link href={`/ops/support/${r.id}`}>
                      <b>{r.number}</b> · {TOPIC_LABEL[r.topic] ?? r.topic}
                    </Link>
                    {r.disputedAmount !== null && <span className="muted"> · {baht(r.disputedAmount)} บาท</span>}
                  </td>
                  <td className={styles.wrapCell} data-label="ร้าน">
                    {r.shop}
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {r.openedBy}
                    </span>
                  </td>
                  <td data-label="สถานะ">
                    <span className={`badge ${STATUS_BADGE[r.status]}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                    {r.assignedToMe ? <span className="muted"> · ของฉัน</span> : !r.assigned && r.status !== 'closed' ? <span className="muted"> · ยังไม่มีคนรับ</span> : null}
                  </td>
                  <td data-label="ล่าสุด">
                    {thaiDateTime(r.updatedAt)}
                    {r.lastFrom === 'shop' && r.status !== 'closed' && <span className="badge badge-warn" style={{ marginLeft: 6 }}>ร้านตอบล่าสุด</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </>
  );
}
