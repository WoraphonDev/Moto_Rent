'use client';

import QRCode from 'qrcode';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, isUncertainOutcome } from '@/lib/api';
import type { PlatformInvoice } from '@/lib/api-owner';
import { baht, dateText, dateTimeText, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Busy } from '@/components/busy';
import { DateInput } from '@/components/date-input';
import { CloseIcon } from '@/components/ui';
import { moneyInput } from '@rental/core';

/** ส่งการแจ้งโอน (JSON หรือ multipart เมื่อมีสลิป) · โยน ApiError เหมือน api.post */
async function sendReport(invoiceId: string, f: { clientId: string; amount: number; transferredAt: string; bankRef: string; slip: File | null }): Promise<PlatformInvoice> {
  let res: Response;
  try {
    if (f.slip) {
      const form = new FormData();
      form.append('clientId', f.clientId);
      form.append('amount', String(f.amount));
      form.append('transferredAt', f.transferredAt);
      if (f.bankRef) form.append('bankRef', f.bankRef);
      form.append('slip', f.slip, f.slip.name);
      res = await fetch(`/api/v1/billing/invoices/${invoiceId}/reports`, { method: 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'fetch' }, body: form });
    } else {
      res = await fetch(`/api/v1/billing/invoices/${invoiceId}/reports`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-requested-with': 'fetch', 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: f.clientId, amount: f.amount, transferredAt: f.transferredAt, ...(f.bankRef ? { bankRef: f.bankRef } : {}) }),
      });
    }
  } catch {
    throw new ApiError(0, 'network_error');
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError(res.status, res.ok ? 'response_incomplete' : `http_${res.status}`);
  }
  if (!res.ok) {
    const { error, ...rest } = data as { error?: string };
    throw new ApiError(res.status, error ?? `http_${res.status}`, rest);
  }
  return data as unknown as PlatformInvoice;
}

/**
 * BIL-02/03 · จ่ายด้วย PromptPay + แจ้งว่าโอนแล้ว · การแจ้งยังไม่ใช่การชำระ
 * ไม่รู้ผลการส่ง → "ส่งอีกครั้ง" ด้วยรหัสเดิม (ระบบไม่เกิดการแจ้งซ้ำ)
 */
/** canReport: เจ้าของเท่านั้น (ผู้จัดการดูได้อย่างเดียว · 02-navigation-roles) */
export function PaySection({ inv, onChange, canReport = true }: { inv: PlatformInvoice; onChange: (next: PlatformInvoice) => void; canReport?: boolean }) {
  const p = inv.payment;
  const [svg, setSvg] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!p.promptPay) return setSvg(null);
    void QRCode.toString(p.promptPay.payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setSvg);
  }, [p.promptPay?.payload]);

  if (inv.status === 'zero') return null;
  return (
    <>
      {inv.status === 'paid' && (
        <div className="alert alert-ok" role="status" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 200 }}>
            <b>ชำระครบแล้ว</b> · ตรวจกับบัญชีธนาคารแล้ว {inv.paidAt ? dateTimeText(inv.paidAt) : ''}
          </span>
          <a className="btn btn-sm" href={`/settings/billing/invoices/${inv.id}/receipt`}>
            ใบรับเงิน
          </a>
        </div>
      )}
      {inv.status === 'issued' && p.pendingReport && (
        <div className="alert alert-info" role="status">
          <span>
            <b>แจ้งโอนแล้ว {baht(p.pendingReport.amount)} · {dateTimeText(p.pendingReport.at)}</b> · รอทีมงานตรวจเงินเข้าบัญชีจริง · การแจ้งยังไม่ใช่การชำระ · แจ้งซ้ำไม่ได้จนกว่าจะมีผลตรวจ
          </span>
        </div>
      )}
      {inv.status === 'issued' && p.lastRejected && (
        <div className="alert alert-danger" role="status">
          <span>
            <b>ทีมงานไม่พบเงินเข้าตามที่แจ้ง</b> · &quot;{p.lastRejected.reason}&quot; · แจ้งโอนใหม่ได้
          </span>
        </div>
      )}
      {inv.status === 'issued' && p.confirmed > 0 && (
        <div className="alert alert-warn" role="status">
          <span>
            <b>ชำระบางส่วน · คงเหลือ {baht(p.remaining)}</b> · ตรวจเงินเข้าแล้ว {baht(p.confirmed)}
          </span>
        </div>
      )}
      {inv.status === 'issued' && p.overdueDays > 0 && (
        <div className="alert alert-warn" role="status">
          <span>
            <b>เลยกำหนดชำระ {p.overdueDays} วัน</b> · การใช้งานร้านไม่ถูกจำกัด
            {p.disputed > 0 ? ` · ยอดที่โต้แย้ง ${baht(p.disputed)} ไม่นับว่าเลยกำหนด` : ''}
          </span>
        </div>
      )}
      {inv.status === 'issued' && (
        <section className="card" aria-label="จ่ายด้วย PromptPay">
          <div className="card-head">
            <h2>จ่ายด้วย PromptPay</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              ครบกำหนด {dateText(inv.dueAt)}
            </span>
          </div>
          <div className="card-body" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            {p.promptPay ? (
              <>
                {svg && <div style={{ width: 180, height: 180, background: '#fff', borderRadius: 4, padding: 6 }} role="img" aria-label={`QR PromptPay ยอด ${baht(p.promptPay.amount)}`} dangerouslySetInnerHTML={{ __html: svg }} />}
                <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', fontSize: 14 }}>
                  <dt className="muted">ผู้รับ</dt>
                  <dd style={{ margin: 0 }}>{inv.provider ?? 'ทีมผู้ให้บริการ'}</dd>
                  <dt className="muted">PromptPay</dt>
                  <dd style={{ margin: 0 }}>{p.promptPay.id}</dd>
                  <dt className="muted">ยอด</dt>
                  <dd style={{ margin: 0 }}>
                    <b>{baht(p.promptPay.amount)}</b>
                  </dd>
                  <dt className="muted">อ้างอิง</dt>
                  <dd style={{ margin: 0 }}>
                    <span style={{ fontFamily: 'ui-monospace, monospace' }}>{p.promptPay.reference}</span>{' '}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(p.promptPay!.reference);
                          setCopied(true);
                        } catch {
                          setCopied(false);
                        }
                      }}
                    >
                      {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
                    </button>
                  </dd>
                </dl>
                <p className="muted" style={{ fontSize: 12, margin: 0, flexBasis: '100%' }}>
                  QR สร้างในระบบตามมาตรฐาน PromptPay ไม่ผ่านบริการเสียเงิน
                </p>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                ทีมผู้ให้บริการยังไม่ได้ตั้งเลข PromptPay รับเงิน · ติดต่อทีมผู้ให้บริการเพื่อขอช่องทางชำระ
              </p>
            )}
            <div style={{ flexBasis: '100%' }}>
              {canReport ? (
                <button type="button" className="btn btn-primary" disabled={!!p.pendingReport} onClick={() => setOpen(true)}>
                  แจ้งว่าโอนแล้ว
                </button>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  เจ้าของร้านเป็นคนแจ้งโอน · ผู้จัดการดูบิลได้อย่างเดียว
                </p>
              )}
            </div>
          </div>
        </section>
      )}
      {open && <ReportDialog inv={inv} onClose={() => setOpen(false)} onDone={(next) => (setOpen(false), onChange(next))} />}
    </>
  );
}

function ReportDialog({ inv, onClose, onDone }: { inv: PlatformInvoice; onClose: () => void; onDone: (next: PlatformInvoice) => void }) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const [amount, setAmount] = useState(String(inv.payment.remaining / 100));
  const [date, setDate] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
  const [time, setTime] = useState(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
  const [bankRef, setBankRef] = useState('');
  const [slip, setSlip] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ amount?: string; when?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const clientId = useRef(crypto.randomUUID());

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const satang = parseBaht(amount);
    const when = new Date(`${date}T${time}`);
    const next: typeof errors = {};
    if (!satang || satang <= 0) next.amount = 'ใส่จำนวนเงินที่โอน';
    if (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 5 * 60_000) next.when = 'วันเวลาที่โอนไม่ถูกต้อง';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      onDone(await sendReport(inv.id, { clientId: clientId.current, amount: satang!, transferredAt: when.toISOString(), bankRef: bankRef.trim(), slip }));
    } catch (err) {
      if (isUncertainOutcome(err)) setUnsure(true);
      else setErrors({ form: messageFor(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="แจ้งว่าโอนแล้ว">
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>แจ้งว่าโอนแล้ว</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose} disabled={busy}>
            <CloseIcon />
          </button>
        </div>
        <form className="dialog-body" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="muted" style={{ margin: 0 }}>
            การแจ้งนี้ยังไม่ใช่การชำระ · ทีมผู้ให้บริการจะตรวจกับบัญชีธนาคารก่อน แล้วบิลจึงเป็น &quot;ชำระแล้ว&quot;
          </p>
          {unsure && (
            <div className="alert alert-warn" role="alert">
              <span>
                <b>ไม่แน่ใจว่าส่งการแจ้งโอนถึงแล้ว</b> · กด &quot;ส่งอีกครั้ง&quot; ได้ ระบบใช้รหัสการแจ้งเดิม ไม่เกิดการแจ้งซ้ำ
              </span>
            </div>
          )}
          <div className="field">
            <label htmlFor="rp-amount">จำนวนเงิน (บาท)</label>
            <input id="rp-amount" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(moneyInput(e.target.value))} disabled={unsure} aria-invalid={!!errors.amount} aria-describedby={errors.amount ? 'rp-amount-err' : undefined} />
            {errors.amount && (
              <span id="rp-amount-err" className="field-error">
                {errors.amount}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="rp-date">วันที่โอน</label>
              <DateInput id="rp-date" className="input" value={date} onChange={(e) => setDate(e.target.value)} disabled={unsure} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="rp-time">เวลา</label>
              <input id="rp-time" className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={unsure} />
            </div>
          </div>
          {errors.when && <span className="field-error">{errors.when}</span>}
          <div className="field">
            <label htmlFor="rp-ref">เลขอ้างอิงจากแอปธนาคาร (ไม่บังคับ)</label>
            <input id="rp-ref" className="input" maxLength={40} value={bankRef} onChange={(e) => setBankRef(e.target.value)} disabled={unsure} />
          </div>
          <div className="field">
            <label htmlFor="rp-slip">แนบสลิป (ไม่บังคับ · ใช้ประกอบเท่านั้น)</label>
            <input id="rp-slip" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setSlip(e.target.files?.[0] ?? null)} disabled={unsure} />
          </div>
          {errors.form && <div className="alert alert-danger">{errors.form}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <Busy>กำลังส่ง…</Busy> : unsure ? 'ส่งอีกครั้ง' : 'ส่งการแจ้งโอน'}
          </button>
        </form>
      </div>
    </div>
  );
}
