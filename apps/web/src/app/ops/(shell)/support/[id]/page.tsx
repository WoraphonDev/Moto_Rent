'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, hasOpsRole, thaiDateTime } from '@/lib/api-ops';
import { RESOLUTION_LABEL, STATUS_BADGE, STATUS_LABEL, TOPIC_LABEL, type SupportMessage, type SupportStatus, type SupportTopic } from '@/lib/support';
import { OpsHead } from '@/components/ops-ui';
import styles from '../../../ops.module.css';
import { Busy } from '@/components/busy';

interface Detail {
  id: string;
  number: string;
  orgId: string;
  shop: string;
  topic: SupportTopic;
  status: SupportStatus;
  body: string;
  openedBy: string;
  openedRole: string | null;
  invoiceId: string | null;
  disputedAmount: number | null;
  resolution: string | null;
  assignee: string | null;
  createdAt: string;
  closedAt: string | null;
  messages: SupportMessage[];
}

const NEXT: Array<[SupportStatus, string]> = [
  ['waiting_shop', 'รอร้านตอบ'],
  ['answered', 'ตอบแล้ว'],
  ['closed', 'ปิดเรื่อง'],
];

/** PLT-05 · เรื่องช่วยเหลือ · ตอบ / เปลี่ยนสถานะ / รับเรื่อง / ตัดสินข้อโต้แย้ง (ต้องมีเหตุผล) */
export default function OpsSupportCasePage() {
  const { id } = useParams<{ id: string }>();
  const me = useOpsMe();
  const fail = useOpsFail();
  const c = useOpsLoad(() => api.get<Detail>(`/v1/ops/support/${id}`).then((r) => r.data), [id]);
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState<SupportStatus | ''>('');
  const [resolution, setResolution] = useState<'' | 'accepted' | 'rejected'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (c.error) return <LoadFailed what="เรื่องช่วยเหลือ" error={c.error} onRetry={c.reload} />;
  if (!c.data) return <div className="skeleton" style={{ height: 200 }} />;
  const d = c.data;
  const closed = d.status === 'closed';
  const canBill = hasOpsRole(me, 'admin', 'billing');

  async function update(payload: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<Detail>(`/v1/ops/support/${id}`, payload);
      c.setData(data);
      setReply('');
      setStatus('');
      setResolution('');
    } catch (e) {
      setError(fail(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <OpsHead
        back={{ href: '/ops/support', label: 'เรื่องช่วยเหลือ' }}
        title={
          <>
            <span className={styles.mono} style={{ fontSize: 'inherit' }}>{d.number}</span> · {TOPIC_LABEL[d.topic] ?? d.topic}
          </>
        }
        badge={<span className={`badge ${STATUS_BADGE[d.status]}`}>{STATUS_LABEL[d.status] ?? d.status}</span>}
        actions={
          !closed &&
          !d.assignee && (
            <button className="btn btn-primary" disabled={busy} onClick={() => void update({ assignSelf: true })}>
              รับเรื่องนี้
            </button>
          )
        }
      />
      <section className="card card-body" aria-label="รายละเอียดเรื่อง">
        <dl className={styles.facts}>
        <dt>ร้าน</dt>
        <dd>
          <Link href={`/ops/shops/${d.orgId}`}>{d.shop}</Link>
        </dd>
        <dt>เรื่อง</dt>
        <dd>{TOPIC_LABEL[d.topic] ?? d.topic}</dd>
        <dt>เปิดโดย</dt>
        <dd>
          {d.openedBy}
          {d.openedRole ? ` (${d.openedRole})` : ''} · {thaiDateTime(d.createdAt)}
        </dd>
        <dt>ผู้รับเรื่อง</dt>
        <dd>{d.assignee ?? 'ยังไม่มี'}</dd>
        {d.topic === 'billing_dispute' && (
          <>
            <dt>ยอดที่โต้แย้ง</dt>
            <dd>
              {d.disputedAmount !== null ? `${baht(d.disputedAmount)} บาท` : '-'}
              {d.invoiceId && (
                <>
                  {' · '}
                  <Link href={`/ops/billing/invoices/${d.invoiceId}`}>เปิดบิล</Link>
                </>
              )}
            </dd>
            <dt>ผล</dt>
            <dd>{d.resolution ? RESOLUTION_LABEL[d.resolution] : 'ยังไม่ตัดสิน · บิลนี้ไม่นับว่าเลยกำหนด (Q7)'}</dd>
          </>
        )}
      </dl>
      </section>
      <div className="card">
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: 'var(--sunk)', borderRadius: 12, padding: '10px 12px', maxWidth: '85%' }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {d.openedBy} · {thaiDateTime(d.createdAt)}
            </span>
            <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{d.body}</p>
          </div>
          {d.messages.map((m) => (
            <div key={m.id} style={{ background: m.from === 'operator' ? 'var(--primary-soft)' : 'var(--sunk)', borderRadius: 12, padding: '10px 12px', maxWidth: '85%', alignSelf: m.from === 'operator' ? 'flex-end' : 'flex-start' }}>
              <span className="muted" style={{ fontSize: 12 }}>
                {m.from === 'operator' ? <b>{m.author ?? 'ทีมงาน'} (ทีมงาน)</b> : (m.author ?? 'ร้าน')} · {thaiDateTime(m.createdAt)}
              </span>
              <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.body}</p>
            </div>
          ))}
        </div>
      </div>
      {closed ? (
        <p className="muted">ปิดแล้ว {d.closedAt ? thaiDateTime(d.closedAt) : ''}</p>
      ) : (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            if (resolution && !reply.trim()) return setError('ใส่เหตุผลที่ร้านจะเห็นก่อนตัดสิน');
            const payload: Record<string, unknown> = {};
            if (reply.trim()) payload.body = reply.trim();
            if (status) payload.status = status;
            if (resolution) payload.resolution = resolution;
            if (!Object.keys(payload).length) return setError('พิมพ์ข้อความหรือเลือกสถานะ');
            void update(payload);
          }}
        >
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label htmlFor="ops-reply">ตอบร้าน (ร้านเห็นข้อความนี้)</label>
              <textarea id="ops-reply" className="input" rows={4} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="ops-status">เปลี่ยนสถานะ</label>
              <select id="ops-status" className="input" value={status} onChange={(e) => setStatus(e.target.value as SupportStatus | '')}>
                <option value="">ไม่เปลี่ยน</option>
                {NEXT.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            {d.topic === 'billing_dispute' && !d.resolution && canBill && (
              <div className="field">
                <label htmlFor="ops-res">ตัดสินข้อโต้แย้ง</label>
                <select id="ops-res" className="input" value={resolution} onChange={(e) => setResolution(e.target.value as '' | 'accepted' | 'rejected')}>
                  <option value="">ยังไม่ตัดสิน</option>
                  <option value="accepted">ยอมรับ (แล้วไปปรับยอดที่หน้าบิล เป็นบรรทัดแยก)</option>
                  <option value="rejected">ไม่ยอมรับ</option>
                </select>
                <span className="muted" style={{ fontSize: 12 }}>
                  ต้องใส่เหตุผลในช่องตอบร้าน · การตัดสินไม่แก้ยอดบิลเอง
                </span>
              </div>
            )}
            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
