'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { baht, hasOpsRole, thaiDate, thaiDateTime, type OpsOpenInvoice, type OpsPaymentQueue } from '@/lib/api-ops';
import { OpsEmpty, OpsHead } from '@/components/ops-ui';
import styles from '../../ops.module.css';
import { Busy } from '@/components/busy';

type Target = { invoice: OpsOpenInvoice; reportId?: string; reported?: { amount: number; at: string; hasSlip: boolean } };

/**
 * PLT-09 · ตรวจรับชำระ: เปิด statement ธนาคารเอง → กรอกรายการเงินเข้าจริง → จับคู่บิล → ยืนยัน
 * สลิปหรือการแจ้งโอนไม่ทำให้บิลเป็น "ชำระแล้ว"
 */
export default function OpsPaymentsPage() {
  const me = useOpsMe();
  const canAct = hasOpsRole(me, 'admin', 'payments');
  const q = useOpsLoad(() => api.get<OpsPaymentQueue>('/v1/ops/payments/queue').then((r) => r.data));
  const [target, setTarget] = useState<Target | null>(null);
  const [rejecting, setRejecting] = useState<{ reportId: string; invoice: OpsOpenInvoice } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);

  if (!hasOpsRole(me, 'admin', 'billing', 'payments'))
    return (
      <>
        <OpsHead title="ตรวจรับชำระ" />
        <div className="card">
          <OpsEmpty title="หน้านี้สำหรับผู้ดูแล/ออกบิล/ตรวจรับชำระ" />
        </div>
      </>
    );

  return (
    <>
      <OpsHead title="ตรวจรับชำระ" sub="จับคู่การแจ้งโอนกับรายการเงินเข้าจาก statement ธนาคาร" />
      {!canAct && <div className="alert alert-warn">บทบาทออกบิลดูได้อย่างเดียว · การจับคู่และปฏิเสธทำโดยผู้ดูแลหรือตรวจรับชำระ</div>}
      <div className="alert alert-info">
        <span>
          <b>สลิปหรือการแจ้งโอนไม่ทำให้บิลเป็น &quot;ชำระแล้ว&quot;</b> บิลเปลี่ยนสถานะเมื่อจับคู่กับรายการเงินเข้าที่ทีมงานกรอกจาก statement ธนาคารเท่านั้น
        </span>
      </div>
      {notice && (
        <div className={`alert alert-${notice.kind}`} role="status">
          {notice.text}
        </div>
      )}
      {q.error && <LoadFailed what="คิวตรวจรับชำระ" error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <div className="skeleton" style={{ height: 160 }} />}
      {q.data && (
        <>
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>รอตรวจ</h2>
              <span className={`badge ${q.data.reported.length ? 'badge-warn' : 'badge-neutral'}`}>{q.data.reported.length}</span>
            </div>
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>ร้าน</th>
                  <th>บิล</th>
                  <th>คงเหลือ</th>
                  <th>ร้านแจ้ง</th>
                  <th>สลิป</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.data.reported.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <OpsEmpty title="ไม่มีการแจ้งโอนที่รอตรวจ" />
                    </td>
                  </tr>
                )}
                {q.data.reported.map((r) => (
                  <tr key={r.reportId}>
                    <td data-label="ร้าน">
                      <b>{r.invoice.shop}</b>
                    </td>
                    <td data-label="บิล">
                      <Link href={`/ops/billing/invoices/${r.invoice.id}`}>{r.invoice.number}</Link>
                    </td>
                    <td data-label="คงเหลือ" className={styles.num}>
                      {baht(r.invoice.remaining)} บาท
                    </td>
                    <td data-label="ร้านแจ้ง">
                      <b className={styles.num}>{baht(r.amount)} บาท</b>
                      {r.amount !== r.invoice.remaining && <span className="badge badge-warn">{r.amount < r.invoice.remaining ? 'น้อยกว่าคงเหลือ' : 'มากกว่าคงเหลือ'}</span>} · {thaiDateTime(r.transferredAt)}
                      {r.bankRef ? ` · ref ${r.bankRef}` : ''}
                    </td>
                    <td data-label="สลิป">
                      {r.hasSlip && canAct ? (
                        <a href={`/api/v1/ops/payment-reports/${r.reportId}/slip`} target="_blank" rel="noreferrer">
                          ดู (ประกอบ)
                        </a>
                      ) : r.hasSlip ? (
                        'มี'
                      ) : (
                        'ไม่มี'
                      )}
                    </td>
                    <td data-label="">
                      {canAct && (
                        <span className={styles.actions}>
                          <button className="btn btn-sm btn-primary" onClick={() => setTarget({ invoice: r.invoice, reportId: r.reportId, reported: { amount: r.amount, at: r.transferredAt, hasSlip: r.hasSlip } })}>
                            จับคู่เงินเข้า
                          </button>
                          <button className="btn btn-sm" onClick={() => setRejecting({ reportId: r.reportId, invoice: r.invoice })}>
                            ไม่พบเงินเข้า
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="card scroll-x">
            <div className="card-head">
              <h2 style={{ fontSize: 16 }}>ยังไม่มีการแจ้ง</h2>
              <span className="badge badge-neutral">{q.data.notReported.length}</span>
            </div>
            <table className="table table-stack">
              <tbody>
                {q.data.notReported.length === 0 && (
                  <tr>
                    <td>
                      <OpsEmpty title="ไม่มีบิลค้าง" />
                    </td>
                  </tr>
                )}
                {q.data.notReported.map((inv) => (
                  <tr key={inv.id}>
                    <td data-label="บิล">
                      <span>
                        <b>{inv.shop}</b> · <Link href={`/ops/billing/invoices/${inv.id}`} className={styles.mono}>{inv.number}</Link>
                      </span>
                    </td>
                    <td data-label="คงเหลือ">
                      <span className={styles.num}>{baht(inv.remaining)} บาท</span> · ครบกำหนด {thaiDate(inv.dueAt)}
                    </td>
                    <td data-label="">
                      {canAct && (
                        <button className="btn btn-sm" onClick={() => setTarget({ invoice: inv })}>
                          บันทึกเงินเข้าที่ไม่มีการแจ้ง
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      {target && (
        <MatchDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(text, kind) => {
            setTarget(null);
            setNotice({ kind, text });
            void q.reload();
          }}
        />
      )}
      {rejecting && (
        <RejectDialog
          target={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setRejecting(null);
            setNotice({ kind: 'ok', text: `ปฏิเสธการแจ้งโอน ${rejecting.invoice.number} แล้ว · ร้านเห็นเหตุผลและแจ้งใหม่ได้` });
            void q.reload();
          }}
        />
      )}
    </>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>{title}</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

function MatchDialog({ target, onClose, onDone }: { target: Target; onClose: () => void; onDone: (text: string, kind: 'ok' | 'warn') => void }) {
  const fail = useOpsFail();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const [date, setDate] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
  const [time, setTime] = useState(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
  const [account, setAccount] = useState('PromptPay');
  const [amount, setAmount] = useState(String((target.reported?.amount ?? target.invoice.remaining) / 100));
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const satang = /^\d+(\.\d{1,2})?$/.test(amount.trim()) ? Math.round(Number(amount.trim()) * 100) : null;
  const diff = satang === null ? null : satang - target.invoice.remaining;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!satang || satang <= 0) return setErrors({ amount: 'ใส่จำนวนเงินเข้าจริงจาก statement' });
    if (satang > target.invoice.remaining) return setErrors({ amount: `มากกว่ายอดคงเหลือ ${baht(target.invoice.remaining)}` });
    setBusy(true);
    setErrors({});
    try {
      const { data } = await api.post<{ status: 'paid' | 'partial'; remaining: number }>(`/v1/ops/invoices/${target.invoice.id}/confirm-payment`, {
        receivedAt: new Date(`${date}T${time}`).toISOString(),
        amount: satang,
        account: account.trim(),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(target.reportId ? { reportId: target.reportId } : {}),
      });
      onDone(
        data.status === 'paid' ? `ยืนยันแล้ว · ${target.invoice.number} ชำระครบ · ร้านเห็น "ชำระแล้ว" และใบรับเงินทันที` : `ยืนยันแล้ว · ${target.invoice.number} ชำระบางส่วน คงเหลือ ${baht(data.remaining)}`,
        'ok',
      );
    } catch (e2) {
      if (e2 instanceof ApiError && e2.code === 'bank_entry_matched') {
        setErrors({ form: `รายการธนาคารนี้ถูกจับคู่ไปแล้ว กับ ${String(e2.data.number ?? '')} โดย ${String(e2.data.by ?? '')} · ไม่บันทึกซ้ำ` });
      } else setErrors({ form: fail(e2) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`จับคู่เงินเข้า · ${target.invoice.number} · คงเหลือ ${baht(target.invoice.remaining)}`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {target.reported && (
          <p className="muted" style={{ margin: 0 }}>
            ร้านแจ้ง {baht(target.reported.amount)} · {thaiDateTime(target.reported.at)}
            {target.reported.hasSlip && target.reportId ? (
              <>
                {' · '}
                <a href={`/api/v1/ops/payment-reports/${target.reportId}/slip`} target="_blank" rel="noreferrer">
                  สลิป (ภาพประกอบ ไม่ใช่หลักฐาน)
                </a>
              </>
            ) : null}
          </p>
        )}
        <b>รายการเงินเข้าจาก statement ธนาคาร (กรอกเอง)</b>
        <div style={{ display: 'flex', gap: 8 }}>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="m-date">วันที่</label>
            <input id="m-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="m-time">เวลา</label>
            <input id="m-time" className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="m-account">บัญชีที่รับ</label>
          <input id="m-account" className="input" value={account} onChange={(e) => setAccount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="m-amount">จำนวน (บาท)</label>
          <input id="m-amount" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount} aria-describedby={errors.amount ? 'm-amount-err' : undefined} />
          {errors.amount && (
            <span id="m-amount-err" className="field-error">
              {errors.amount}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="m-ref">เลขอ้างอิงธนาคาร</label>
          <input id="m-ref" className="input" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        {diff !== null && satang !== null && satang > 0 && (
          <div className={`alert alert-${diff === 0 ? 'ok' : diff < 0 ? 'warn' : 'danger'}`}>
            {diff === 0 ? 'ยอดตรงกับคงเหลือของบิล' : diff < 0 ? `ยอดน้อยกว่าบิล ${baht(-diff)} · บันทึกเป็นชำระบางส่วน` : 'ยอดมากกว่าคงเหลือ · ยืนยันไม่ได้'}
          </div>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          ผู้ปรับยอดบิลนี้ยืนยันเงินไม่ได้ · รายการธนาคารหนึ่งรายการจับคู่ได้ครั้งเดียว
        </p>
        {errors.form && <div className="alert alert-danger">{errors.form}</div>}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? <Busy>กำลังยืนยัน…</Busy> : 'ยืนยันเงินเข้า'}
        </button>
      </form>
    </Dialog>
  );
}

function RejectDialog({ target, onClose, onDone }: { target: { reportId: string; invoice: OpsOpenInvoice }; onClose: () => void; onDone: () => void }) {
  const fail = useOpsFail();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={`ไม่พบเงินเข้า · ${target.invoice.number}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (reason.trim().length < 3) return setErr('ใส่เหตุผลที่ร้านจะเห็น');
          setBusy(true);
          try {
            await api.post(`/v1/ops/payment-reports/${target.reportId}/reject`, { reason: reason.trim() });
            onDone();
          } catch (e2) {
            setErr(fail(e2));
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <div className="field">
          <label htmlFor="rj-reason">เหตุผลที่ร้านจะเห็น</label>
          <textarea id="rj-reason" className="input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'rj-err' : undefined} />
          {err && (
            <span id="rj-err" className="field-error">
              {err}
            </span>
          )}
        </div>
        <button className="btn btn-danger" disabled={busy}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'ปฏิเสธการแจ้งโอน'}
        </button>
      </form>
    </Dialog>
  );
}
