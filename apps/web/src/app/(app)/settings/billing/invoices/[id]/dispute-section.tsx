'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { STATUS_LABEL, type SupportStatus } from '@/lib/support';
import { Busy } from '@/components/busy';
import { moneyInput } from '@rental/core';

interface CaseRow {
  id: string;
  number: string;
  topic: string;
  status: SupportStatus;
  invoiceId: string | null;
  disputedAmount: number | null;
  resolution: string | null;
}

/**
 * BIL-04 · โต้แย้งยอดบิลค่าบริการ (เจ้าของ · ผู้จัดการเห็นสถานะอย่างเดียว) · Q7 ระหว่างโต้แย้งไม่นับว่าเลยกำหนด
 * ยอดโต้แย้ง ≤ ยอดสุทธิ · ทีมงานตอบในเรื่องช่วยเหลือ · ยอมรับ = ปรับยอดเป็นบรรทัดแยก (Q6)
 */
export function DisputeSection({ invoiceId, total, canDispute = true }: { invoiceId: string; total: number; canDispute?: boolean }) {
  const cases = useLoad(() => api.get<{ rows: CaseRow[] }>('/v1/support/cases').then((r) => r.data.rows.filter((c) => c.topic === 'billing_dispute' && c.invoiceId === invoiceId)), [invoiceId]);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = cases.data?.find((c) => c.status !== 'closed');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const minor = parseBaht(amount);
    if (!minor || minor <= 0) return setError('ใส่ยอดที่โต้แย้ง');
    if (minor > total) return setError(`ยอดที่โต้แย้งต้องไม่เกิน ${baht(total)} บาท`);
    if (body.trim().length < 10) return setError('บอกเหตุผลอย่างน้อย 10 ตัวอักษร');
    setBusy(true);
    setError(null);
    try {
      await api.post('/v1/support/cases', { topic: 'billing_dispute', invoiceId, amount: minor, body: body.trim() });
      setOpen(false);
      setAmount('');
      setBody('');
      await cases.reload();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (total <= 0) return null;
  return (
    <section className="card">
      <div className="card-head">
        <h2>ยอดไม่ถูกต้อง?</h2>
        {canDispute && !active && !open && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            โต้แย้งยอด
          </button>
        )}
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {active ? (
          <span>
            โต้แย้งอยู่ <Link href={`/help/${active.id}`}>{active.number}</Link> · {active.disputedAmount !== null ? `${baht(active.disputedAmount)} บาท · ` : ''}
            {STATUS_LABEL[active.status]} · ระหว่างนี้บิลนี้ไม่นับว่าเลยกำหนด
          </span>
        ) : (
          !open && <span className="muted">{canDispute ? 'ถ้ายอดในบิลไม่ตรงกับที่ร้านปล่อยรถจริง แจ้งได้ที่นี่ · ทีมงานจะตรวจกับรายการที่ตรึงไว้' : 'ถ้ายอดไม่ตรง ให้เจ้าของร้านเป็นคนโต้แย้ง'}</span>
        )}
        {cases.data
          ?.filter((c) => c.status === 'closed')
          .map((c) => (
            <span key={c.id} className="muted" style={{ fontSize: 13 }}>
              <Link href={`/help/${c.id}`}>{c.number}</Link> ปิดแล้ว · {c.resolution === 'accepted' ? 'ยอมรับ' : c.resolution === 'rejected' ? 'ไม่ยอมรับ' : 'ไม่มีผลตัดสิน'}
            </span>
          ))}
        {open && (
          <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label htmlFor="dp-amount">ยอดที่โต้แย้ง (บาท)</label>
              <input id="dp-amount" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(moneyInput(e.target.value))} placeholder={`ไม่เกิน ${baht(total)}`} />
            </div>
            <div className="field">
              <label htmlFor="dp-body">เหตุผล</label>
              <textarea id="dp-body" className="input" rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="เช่น สัญญา R-0123 ยกเลิกเพราะรถเสียตอนส่ง แต่ยังนับในบิล" />
            </div>
            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" disabled={busy}>
                {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งเรื่องโต้แย้ง'}
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
