'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError, isUncertainOutcome, type Bill, type RefundMethod } from '@/lib/api';
import { baht, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Busy } from '@/components/busy';

const METHODS: Array<[RefundMethod, string]> = [
  ['cash', 'เงินสด'],
  ['transfer', 'โอน'],
  ['promptpay', 'PromptPay'],
];

/** การกดคืนเงินหนึ่งรอบ · clientId เดิมจนกว่าจะรู้ผล (ส่งซ้ำแล้วระบบไม่คืนซ้ำ) */
interface Attempt {
  clientId: string;
  method: RefundMethod;
  amount: number;
  reason: string;
}

/**
 * DAY-08 · Q9 บันทึกคืนเงินลูกค้า (บิลที่ลูกค้าจ่ายเกิน)
 * เจ้าของ/ผู้จัดการ: ทุกบิล · พนักงาน: เฉพาะบิลที่ยกเลิกก่อนปล่อย/ภายใน 15 นาที (b.staffMayRefund)
 * เงินสดหักจากกะของคนคืน · ไม่เกินยอดที่ต้องคืน · ไม่รู้ผล → "ตรวจผล" ด้วยรหัสเดิม
 */
export function RefundCard({ bill, role, onDone }: { bill: Bill; role: 'owner' | 'manager' | 'staff'; onDone: (next: Bill, text: string) => void }) {
  const due = bill.refundDue ?? 0;
  const allowed = role !== 'staff' || !!bill.staffMayRefund;
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [amount, setAmount] = useState(() => String(due / 100));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState<Attempt | null>(null);

  if (due <= 0 && !unsure) return null;

  async function send(at: Attempt) {
    setBusy(true);
    setErrors({});
    try {
      const { data } = await api.post<Bill>(`/v1/bills/${bill.id}/refunds`, { ...at });
      setUnsure(null);
      setOpen(false);
      setReason('');
      onDone(data, `บันทึกคืนเงิน ${baht(at.amount)} แล้ว${data.status === 'paid' ? ` · ปิดบิล ใบเสร็จ ${data.receiptNo}` : ''}`);
    } catch (e) {
      if (isUncertainOutcome(e)) {
        setUnsure(at);
        return;
      }
      setUnsure(null);
      if (e instanceof ApiError && e.code === 'refund_over_due') {
        setErrors({ amount: `คืนได้ไม่เกิน ${baht(Number(e.data.refundDue ?? 0))}` });
      } else {
        setErrors({ form: messageFor(e) });
      }
    } finally {
      setBusy(false);
    }
  }

  /** ไม่รู้ผล: ดูบิลล่าสุดว่ามีรายการคืนเงินรหัสนี้แล้วไหม · ไม่มี = ส่งซ้ำด้วยรหัสเดิม (ระบบไม่คืนซ้ำ) */
  async function check(at: Attempt) {
    setBusy(true);
    try {
      const { data } = await api.get<Bill>(`/v1/bills/${bill.id}`);
      if ((data.refunds ?? []).some((r) => r.clientId.toLowerCase() === at.clientId.toLowerCase())) {
        setUnsure(null);
        setOpen(false);
        onDone(data, `คืนเงิน ${baht(at.amount)} ถึงระบบแล้ว (ตั้งแต่ครั้งแรก) · ไม่ได้บันทึกซ้ำ`);
        return;
      }
    } catch {
      setBusy(false);
      setErrors({ form: 'ยังตรวจผลไม่ได้ · เช็กเน็ตแล้วกด "ตรวจผล" อีกครั้ง' });
      return;
    }
    setBusy(false);
    await send(at);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const satang = parseBaht(amount);
    const next: typeof errors = {};
    if (satang === null || satang <= 0) next.amount = 'ใส่จำนวนเงินที่คืน';
    else if (satang > due) next.amount = `คืนได้ไม่เกิน ${baht(due)}`;
    if (!reason.trim()) next.reason = 'ใส่เหตุผล';
    setErrors(next);
    if (Object.keys(next).length) return;
    void send({ clientId: crypto.randomUUID(), method, amount: satang!, reason: reason.trim() });
  }

  return (
    <section className="card" aria-label="คืนเงินลูกค้า">
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {unsure ? (
          <>
            <div className="alert alert-warn" role="alert">
              <span>
                <b>ไม่แน่ใจว่าบันทึกคืนเงินสำเร็จหรือยัง</b> · {baht(unsure.amount)} · กด &quot;ตรวจผล&quot; ก่อน อย่าคืนเงินซ้ำ
              </span>
            </div>
            <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void check(unsure)}>
              {busy ? <Busy>กำลังตรวจ…</Busy> : 'ตรวจผล'}
            </button>
            {errors.form && <span className="field-error">{errors.form}</span>}
          </>
        ) : (
          <>
            <div className="alert alert-warn" role="status">
              <span>
                <b>ต้องคืนเงินลูกค้า {baht(due)}</b> · ลูกค้าจ่ายเกิน (เช่น ยกเลิกสัญญาหลังจ่ายแล้ว) · บิลเปิดไว้จนกว่าจะคืนครบ
              </span>
            </div>
            {!allowed ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                ให้เจ้าของหรือผู้จัดการบันทึกคืนเงิน (พนักงานบันทึกได้เฉพาะบิลที่ยกเลิกก่อนปล่อยหรือภายใน 15 นาที)
              </p>
            ) : !open ? (
              <button type="button" className="btn btn-block" onClick={() => setOpen(true)}>
                บันทึกคืนเงิน
              </button>
            ) : (
              <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="seg" role="group" aria-label="วิธีคืนเงิน">
                  {METHODS.map(([m, l]) => (
                    <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}>
                      {l}
                    </button>
                  ))}
                </div>
                <div className="field">
                  <label htmlFor="refund-amount">จำนวนที่คืน (บาท)</label>
                  <input
                    id="refund-amount"
                    className="input"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    aria-invalid={!!errors.amount}
                    aria-describedby={errors.amount ? 'refund-amount-err' : undefined}
                  />
                  {errors.amount && (
                    <span id="refund-amount-err" className="field-error">
                      {errors.amount}
                    </span>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="refund-reason">เหตุผล</label>
                  <input
                    id="refund-reason"
                    className="input"
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    aria-invalid={!!errors.reason}
                    aria-describedby={errors.reason ? 'refund-reason-err' : undefined}
                  />
                  {errors.reason && (
                    <span id="refund-reason-err" className="field-error">
                      {errors.reason}
                    </span>
                  )}
                </div>
                {method === 'cash' && <p className="muted" style={{ margin: 0, fontSize: 13 }}>เงินสดที่คืนหักจากกะของคุณ</p>}
                {errors.form && <div className="alert alert-danger">{errors.form}</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy}>
                    {busy ? <Busy>กำลังบันทึก…</Busy> : 'ยืนยันคืนเงิน'}
                  </button>
                  <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
                    ยกเลิก
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
