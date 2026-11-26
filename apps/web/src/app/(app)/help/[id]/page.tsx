'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { ConfirmButton, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { RESOLUTION_LABEL, SAFETY_NOTE, STATUS_BADGE, STATUS_LABEL, TOPIC_LABEL, type SupportMessage, type SupportStatus, type SupportTopic } from '@/lib/support';
import { Busy } from '@/components/busy';

interface CaseDetail {
  id: string;
  number: string;
  topic: SupportTopic;
  status: SupportStatus;
  body: string;
  openedBy: string | null;
  invoiceId: string | null;
  disputedAmount: number | null;
  resolution: string | null;
  createdAt: string;
  closedAt: string | null;
  messages: SupportMessage[];
}

/** SUP-01 · รายละเอียดเรื่อง + ตอบกลับ/ปิดเรื่อง */
export default function HelpCasePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const c = useLoad(() => api.get<CaseDetail>(`/v1/support/cases/${id}`).then((r) => r.data), [id]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (c.error) return <Notice notice={{ kind: 'danger', text: c.error }} />;
  if (!c.data) return <PageSkeleton />;
  const d = c.data;
  const closed = d.status === 'closed';
  // เรื่องโต้แย้งยอดบิล = ของเจ้าของ · ผู้จัดการดูได้อย่างเดียว
  const readOnly = d.topic === 'billing_dispute' && me.role !== 'owner';

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/support/cases/${id}/messages`, { body: reply.trim() });
      setReply('');
      await c.reload();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    try {
      await api.post(`/v1/support/cases/${id}/close`);
      await c.reload();
    } catch (err) {
      setError(messageFor(err));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 720 }}>
      <Link href="/help" className="muted">
        ‹ ขอความช่วยเหลือ
      </Link>
      <PageHeader
        kicker={`${TOPIC_LABEL[d.topic] ?? d.topic} · เปิดโดย ${d.openedBy ?? '-'} · ${dateTimeText(d.createdAt)}`}
        title={
          <>
            {d.number} <span className={`badge ${STATUS_BADGE[d.status]}`}>{STATUS_LABEL[d.status] ?? d.status}</span>
          </>
        }
      />
      {d.topic === 'billing_dispute' && (
        <div className="alert alert-info">
          <span>
            โต้แย้งยอด {d.disputedAmount !== null ? `${baht(d.disputedAmount)} บาท` : ''}
            {d.invoiceId && (
              <>
                {' · '}
                <Link href={`/settings/billing/invoices/${d.invoiceId}`}>ดูใบแจ้งค่าบริการ</Link>
              </>
            )}
            {' · '}
            {d.resolution ? `ผล: ${RESOLUTION_LABEL[d.resolution] ?? d.resolution}` : 'ระหว่างตรวจ บิลนี้ไม่นับว่าเลยกำหนด'}
          </span>
        </div>
      )}
      <section className="card">
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>
              {d.openedBy ?? 'ร้าน'} · {dateTimeText(d.createdAt)}
            </span>
            <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{d.body}</p>
          </div>
          {d.messages.map((m) => (
            <div key={m.id} style={{ borderTop: '1px solid var(--line-subtle)', paddingTop: 10, ...(m.from === 'operator' ? { background: 'var(--surface-subtle, transparent)' } : {}) }}>
              <span className="muted" style={{ fontSize: 12 }}>
                {m.from === 'operator' ? <b>ทีมผู้ให้บริการ</b> : (m.author ?? 'ร้าน')} · {dateTimeText(m.createdAt)}
              </span>
              <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.body}</p>
            </div>
          ))}
        </div>
      </section>
      {!closed && readOnly ? (
        <Notice notice={{ kind: 'warn', text: 'เรื่องโต้แย้งยอดบิลเป็นของเจ้าของร้าน · ผู้จัดการดูได้อย่างเดียว' }} />
      ) : closed ? (
        <Notice notice={{ kind: 'warn', text: `เรื่องนี้ปิดแล้ว${d.closedAt ? ` เมื่อ ${dateTimeText(d.closedAt)}` : ''} · เปิดเรื่องใหม่ถ้ายังต้องการความช่วยเหลือ` }} />
      ) : (
        <form className="card" onSubmit={send}>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label htmlFor="sup-reply">ตอบกลับ</label>
              <textarea id="sup-reply" className="input" rows={3} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} />
            </div>
            <span className="muted" style={{ fontSize: 12 }}>
              {SAFETY_NOTE}
            </span>
            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" disabled={busy || !reply.trim()}>
                {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่ง'}
              </button>
              <ConfirmButton label="ปิดเรื่อง (แก้ได้แล้ว)" onConfirm={() => void close()} />
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
