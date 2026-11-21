'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type Bill, type PaymentMethod } from '@/lib/api';
import { baht, METHOD_LABEL, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './bill.module.css';

const METHODS: PaymentMethod[] = ['cash', 'promptpay', 'transfer', 'card'];

interface PayRow {
  method: PaymentMethod;
  amount: string;
}

export function PayCard({ bill, onDone, onError }: { bill: Bill; onDone: (b: Bill) => void; onError: (t: string) => void }) {
  const [rows, setRows] = useState<PayRow[]>([{ method: 'cash', amount: String(bill.balance / 100) }]);
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);

  // ยอดค้างเปลี่ยน (เพิ่มรายการ/รับเงินบางส่วน) → เริ่มใหม่จากยอดใหม่
  useEffect(() => {
    setRows([{ method: 'cash', amount: String(bill.balance / 100) }]);
    setReceived('');
  }, [bill.balance]);

  const parsed = rows.map((r) => parseBaht(r.amount));
  const valid = parsed.every((v) => v !== null && v > 0);
  // F03 · บอกทีละแถวว่าทำไมยังรับเงินไม่ได้ (กฎเดิม: ทุกแถว > 0 และไม่เกินยอดค้าง)
  const rowIssue = (i: number) => (rows[i]!.amount.trim() === '' ? `ใส่จำนวนเงินของรายการนี้${rows.length > 1 ? ' หรือกด “ลบ”' : ''}` : parsed[i] === null ? 'จำนวนเงินไม่ถูกรูปแบบ (ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง)' : parsed[i]! <= 0 ? `จำนวนเงินต้องมากกว่า 0${rows.length > 1 ? ' หรือกด “ลบ”' : ''}` : null);
  const paying = parsed.reduce<number>((s, v) => s + (v ?? 0), 0);
  const remaining = bill.balance - paying;
  const cash = rows.reduce((s, r, i) => s + (r.method === 'cash' ? (parsed[i] ?? 0) : 0), 0);
  const receivedMinor = received.trim() ? parseBaht(received) : null;
  const change = receivedMinor !== null ? receivedMinor - cash : null;

  function update(i: number, patch: Partial<PayRow>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return onError('จำนวนเงินไม่ถูกรูปแบบ');
    if (remaining < 0) return onError('รับเงินเกินยอดค้าง');
    setBusy(true);
    try {
      const { data } = await api.post<Bill>(`/v1/bills/${bill.id}/payments`, { payments: rows.map((r, i) => ({ method: r.method, amount: parsed[i]! })) });
      onDone(data);
    } catch (err) {
      onError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`card ${styles.payCard}`} onSubmit={submit} aria-labelledby="pay-title">
      <div className="card-head">
        <h2 id="pay-title">รับเงิน</h2>
        <b className={styles.payBalance}>{baht(bill.balance)}</b>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rows.map((r, i) => (
          <div key={i} className={styles.payRow}>
            <div className={styles.methods} role="radiogroup" aria-label={`วิธีจ่ายรายการที่ ${i + 1}`}>
              {METHODS.map((m) => (
                <button key={m} type="button" className={styles.method} aria-pressed={r.method === m} onClick={() => update(i, { method: m })}>
                  {METHOD_LABEL[m]}
                </button>
              ))}
            </div>
            <div className={styles.amountRow}>
              <label className="field" style={{ flex: 1 }}>
                <span className="sr-only">จำนวนเงิน (บาท)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={r.amount}
                  onChange={(e) => update(i, { amount: e.target.value })}
                  aria-invalid={rowIssue(i) ? true : undefined}
                  aria-describedby={rowIssue(i) ? `pay-row-${i}-err` : undefined}
                />
                {rowIssue(i) && (
                  <small id={`pay-row-${i}-err`} className={styles.over} style={{ fontWeight: 400 }}>
                    {rowIssue(i)}
                  </small>
                )}
              </label>
              {rows.length > 1 && (
                <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="ลบรายการจ่ายนี้">
                  ลบ
                </button>
              )}
            </div>
          </div>
        ))}
        {rows.length < 4 && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setRows((rs) => [...rs, { method: 'promptpay', amount: remaining > 0 ? String(remaining / 100) : '' }])}
          >
            + แยกจ่ายอีกวิธี
          </button>
        )}
        <div className={styles.kv}>
          <span className="muted">รับครั้งนี้</span>
          <b>{baht(paying)}</b>
          <span className="muted">{remaining >= 0 ? 'คงค้างหลังรับ' : 'เกินยอด'}</span>
          <b className={remaining < 0 ? styles.over : undefined}>{baht(Math.abs(remaining))}</b>
        </div>
        {cash > 0 && (
          <div className={styles.changeBox}>
            <label className="field">
              รับเงินสดมา (บาท) <span className="muted" style={{ fontWeight: 400 }}>(ไว้คิดเงินทอน)</span>
              <input className="input" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={String(cash / 100)} />
            </label>
            {change !== null && (
              <div className={styles.kv}>
                <span className="muted">{change >= 0 ? 'เงินทอน' : 'ยังขาด'}</span>
                <b className={change < 0 ? styles.over : undefined}>{baht(Math.abs(change))}</b>
              </div>
            )}
          </div>
        )}
        {!busy && (remaining < 0 || paying <= 0 || !valid) && (
          <span id="pay-why" className="muted" role="status" style={{ fontSize: 13 }}>
            {!valid ? 'ยังรับเงินไม่ได้: แก้จำนวนเงินในรายการที่มีข้อความด้านบน' : remaining < 0 ? `ยังรับเงินไม่ได้: รวมเกินยอดค้าง ${baht(-remaining)} · ลดจำนวนในรายการใดรายการหนึ่ง` : 'ยังรับเงินไม่ได้: ใส่จำนวนเงิน'}
          </span>
        )}
        <button className="btn btn-primary btn-block" aria-describedby={!busy && (remaining < 0 || paying <= 0 || !valid) ? 'pay-why' : undefined} disabled={busy || !valid || remaining < 0 || paying <= 0}>
          {busy ? 'กำลังบันทึก…' : remaining === 0 ? `รับ ${baht(paying)} · ปิดบิล` : `รับ ${baht(paying)}`}
        </button>
      </div>
    </form>
  );
}
