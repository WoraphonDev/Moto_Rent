'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, hasOpsRole, INVOICE_LINE_LABEL, INVOICE_STATUS_LABEL, OPS_ACTION_LABEL, thaiDateTime, type OpsInvoice } from '@/lib/api-ops';
import { OpsHead } from '@/components/ops-ui';
import styles from '../../../../ops.module.css';
import { Busy } from '@/components/busy';

/** PLT-08 · บิลค่าระบบ (มุมทีมงาน) + ปรับยอด · บรรทัดที่ตรึงแล้วแก้ไม่ได้ */
export default function OpsInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const me = useOpsMe();
  const inv = useOpsLoad(() => api.get<OpsInvoice>(`/v1/ops/invoices/${id}`).then((r) => r.data), [id]);
  const [adjusting, setAdjusting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const d = inv.data;
  const canAdjust = hasOpsRole(me, 'admin', 'billing');
  const canConfirm = hasOpsRole(me, 'admin', 'payments');
  const [reversing, setReversing] = useState<string | null>(null);

  return (
    <>
      {inv.error && (
        <>
          <OpsHead title="บิล" back={{ href: '/ops/billing', label: 'รอบบิล' }} />
          <LoadFailed what="บิล" error={inv.error} onRetry={inv.reload} />
        </>
      )}
      {!d && !inv.error && <div className="skeleton" style={{ height: 200 }} />}
      {d && (
        <>
          <OpsHead
            back={{ href: `/ops/billing?period=${d.period}`, label: `รอบบิล ${d.label}` }}
            title={
              <>
                <span className={styles.mono} style={{ fontSize: 'inherit' }}>{d.number}</span> · {baht(d.total)} บาท
              </>
            }
            badge={<span className={`badge ${d.status === 'paid' ? 'badge-ok' : d.status === 'issued' ? 'badge-warn' : 'badge-neutral'}`}>{INVOICE_STATUS_LABEL[d.status]}</span>}
            sub={`${d.shop} · ${d.label} · ออก ${thaiDateTime(d.issuedAt)} · ครบกำหนด ${thaiDateTime(d.dueAt)}`}
            actions={
              canAdjust && (
                <button className="btn" onClick={() => setAdjusting(true)}>
                  ปรับยอด
                </button>
              )
            }
          />
          {notice && (
            <div className="alert alert-ok" role="status">
              {notice}
            </div>
          )}
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>บรรทัดในบิล (ตรึงแล้ว)</h2>
            </div>
            <table className="table table-stack">
              <tbody>
                {d.lines.map((l) => (
                  <tr key={l.id}>
                    <td data-label="รายการ" className={styles.wrapCell}>
                      <span>
                        {l.description}
                        {l.kind === 'adjustment' && (
                          <span className={styles.note} style={{ display: 'block' }}>
                            {l.reference ? `${l.reference} · ` : ''}
                            {l.reason}
                          </span>
                        )}
                      </span>
                    </td>
                    <td data-label="บาท" style={{ textAlign: 'right' }}>
                      {baht(l.amount)}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <b>รวม</b>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <b>{baht(d.total)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
          {d.pendingAdjustments.length > 0 && (
            <section className="card card-body">
              <h2 style={{ fontSize: 15 }}>ปรับยอดที่ลงบิลถัดไป</h2>
              {d.pendingAdjustments.map((p) => (
                <p key={p.id} style={{ margin: '4px 0' }}>
                  {baht(p.amount)} บาท · {p.reference ? `${p.reference} · ` : ''}
                  {p.reason} · {p.appliedInvoiceId ? 'ลงบิลแล้ว' : 'รอบิลถัดไป'}
                </p>
              ))}
            </section>
          )}
          {d.payments.length > 0 && (
            <section className="card card-body">
              <h2 style={{ fontSize: 15 }}>การยืนยันเงินเข้า</h2>
              {d.payments.map((p) => (
                <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '4px 0' }}>
                  <span style={{ flex: 1, minWidth: 220 }}>
                    {baht(p.amount)} บาท · เงินเข้า {thaiDateTime(p.receivedAt)}
                    {p.reference ? ` · ref ${p.reference}` : ''} · ยืนยันโดย {p.by}
                    {p.reversedAt && (
                      <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                        ยกเลิกแล้ว · {p.reverseReason}
                      </span>
                    )}
                  </span>
                  {!p.reversedAt && canConfirm && (
                    <button className="btn btn-sm" onClick={() => setReversing(p.id)}>
                      ยกเลิกการยืนยัน
                    </button>
                  )}
                </div>
              ))}
            </section>
          )}
          <section className="card card-body">
            <h2 style={{ fontSize: 15 }}>ประวัติสถานะ</h2>
            {d.history.map((h, i) => (
              <p key={i} style={{ margin: '4px 0' }}>
                {thaiDateTime(h.at)} · {OPS_ACTION_LABEL[h.action] ?? h.action} · {h.by ?? '–'}
              </p>
            ))}
          </section>
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>รายการ usage ที่รวมในบิล</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                {d.usage.length} รายการ · ไม่มีชื่อลูกค้า
              </span>
            </div>
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>เวลา ({d.timezone})</th>
                  <th>ชนิด</th>
                  <th>รถ</th>
                  <th>สตางค์</th>
                  <th>event</th>
                </tr>
              </thead>
              <tbody>
                {(showAll ? d.usage : d.usage.slice(0, 50)).map((u) => (
                  <tr key={u.eventId}>
                    <td data-label="เวลา">{new Date(u.occurredAt).toLocaleString('th-TH', { timeZone: d.timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td data-label="ชนิด">
                      {u.kind === 'release' ? 'ปล่อย' : 'คืน (ยกเลิกใน 15 นาที)'}
                      {u.late ? ' · ย้อนหลัง' : ''}
                    </td>
                    <td data-label="รถ">{u.assetCode ?? '–'}</td>
                    <td data-label="สตางค์">{u.amount}</td>
                    <td data-label="event" className={styles.mono}>
                      {u.eventId.slice(0, 6)}…{u.eventId.slice(-2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.usage.length > 50 && !showAll && (
              <div className="card-body">
                <button className="btn btn-sm" onClick={() => setShowAll(true)}>
                  แสดงทั้งหมด {d.usage.length} รายการ
                </button>
              </div>
            )}
          </section>
          {reversing && (
            <ReverseDialog
              matchId={reversing}
              onClose={() => setReversing(null)}
              onDone={() => {
                setReversing(null);
                setNotice('ยกเลิกการยืนยันแล้ว · บิลกลับเป็นรอชำระ · ประวัติเดิมยังอยู่');
                void inv.reload();
              }}
            />
          )}
          {adjusting && (
            <AdjustDialog
              inv={d}
              onClose={() => setAdjusting(false)}
              onDone={(next, where, amount) => {
                setAdjusting(false);
                inv.setData(next);
                setNotice(where === 'this' ? `บันทึกการปรับยอดแล้ว · ${baht(amount)} บาท ในบิลนี้` : `บันทึกการปรับยอดแล้ว · ${baht(amount)} บาท · ลงในบิลถัดไป เพราะบิลนี้${INVOICE_STATUS_LABEL[d.status]} · บิลนี้ไม่เปลี่ยน`);
              }}
            />
          )}
        </>
      )}
    </>
  );
}

function AdjustDialog({ inv, onClose, onDone }: { inv: OpsInvoice; onClose: () => void; onDone: (next: OpsInvoice, where: 'this' | 'next', amount: number) => void }) {
  const fail = useOpsFail();
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const satang = /^\d+(\.\d{1,2})?$/.test(amount.trim()) ? Math.round(Number(amount.trim()) * 100) : null;
  const signed = satang === null ? null : direction === 'credit' ? -satang : satang;
  const where = inv.status === 'issued' ? 'this' : 'next';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!satang || satang <= 0) next.amount = 'ใส่จำนวนเงิน';
    else if (where === 'this' && direction === 'credit' && satang > inv.total) next.amount = `ลดได้ไม่เกิน ${baht(inv.total)} บาท`;
    if (reason.trim().length < 3) next.reason = 'ใส่เหตุผลอย่างน้อย 3 ตัวอักษร';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ applied: 'this' | 'next'; invoice: OpsInvoice }>(`/v1/ops/invoices/${inv.id}/adjustments`, {
        direction,
        amount: satang!,
        reason: reason.trim(),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
      onDone(data.invoice, data.applied, signed!);
    } catch (e2) {
      setErrors({ form: fail(e2) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`ปรับยอด ${inv.number}`}>
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>ปรับยอด · {inv.number}</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose}>
            ×
          </button>
        </div>
        <form className="dialog-body" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="seg" role="group" aria-label="ประเภท">
            <button type="button" aria-pressed={direction === 'credit'} onClick={() => setDirection('credit')}>
              ลดยอด (เครดิต)
            </button>
            <button type="button" aria-pressed={direction === 'debit'} onClick={() => setDirection('debit')}>
              เพิ่มยอด
            </button>
          </div>
          <div className="field">
            <label htmlFor="adj-amount">จำนวน (บาท)</label>
            <input id="adj-amount" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount} aria-describedby={errors.amount ? 'adj-amount-err' : undefined} />
            {errors.amount && (
              <span id="adj-amount-err" className="field-error">
                {errors.amount}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor="adj-ref">อ้างอิงเรื่อง (ไม่บังคับ)</label>
            <input id="adj-ref" className="input" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="เช่น SR-0015" />
          </div>
          <div className="field">
            <label htmlFor="adj-reason">เหตุผล (บังคับ)</label>
            <textarea id="adj-reason" className="input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason} aria-describedby={errors.reason ? 'adj-reason-err' : undefined} />
            {errors.reason && (
              <span id="adj-reason-err" className="field-error">
                {errors.reason}
              </span>
            )}
          </div>
          <div className="alert alert-info">
            <span>
              ผลกระทบ:{' '}
              {where === 'this'
                ? `ลงเป็นบรรทัดแยกในบิลนี้ · ยอดบิลเป็น ${signed === null ? '…' : baht(inv.total + signed)} บาท`
                : `บิลนี้${INVOICE_STATUS_LABEL[inv.status]} → ลงในบิลถัดไปของร้าน · บิลที่ออกแล้วไม่ถูกแก้`}{' '}
              · บันทึกในประวัติทีมงาน
            </span>
          </div>
          {errors.form && <div className="alert alert-danger">{errors.form}</div>}
          <div className={styles.actions}>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกการปรับยอด'}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              ยกเลิก
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ReverseDialog({ matchId, onClose, onDone }: { matchId: string; onClose: () => void; onDone: () => void }) {
  const fail = useOpsFail();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="ยกเลิกการยืนยันเงินเข้า">
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>ยกเลิกการยืนยันเงินเข้า</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose}>
            ×
          </button>
        </div>
        <form
          className="dialog-body"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return setErr('ใส่เหตุผล');
            setBusy(true);
            try {
              await api.post(`/v1/ops/payment-matches/${matchId}/reverse`, { reason: reason.trim() });
              onDone();
            } catch (e2) {
              setErr(fail(e2));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p style={{ margin: 0 }}>บิลกลับเป็นรอชำระ · การแจ้งโอนที่จับคู่ไว้กลับเป็นรอตรวจ · ประวัติเดิมยังอยู่</p>
          <div className="field">
            <label htmlFor="rv-reason">เหตุผล</label>
            <input id="rv-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'rv-err' : undefined} />
            {err && (
              <span id="rv-err" className="field-error">
                {err}
              </span>
            )}
          </div>
          <button className="btn btn-danger" disabled={busy}>
            {busy ? <Busy>กำลังบันทึก…</Busy> : 'ยกเลิกการยืนยัน'}
          </button>
        </form>
      </div>
    </div>
  );
}
