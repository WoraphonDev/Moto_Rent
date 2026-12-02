'use client';

/**
 * เงินเข้าบัญชี (ADR 0004 ขั้น 5 · mock "PaymentRefs") · เจ้าของ/ผู้จัดการ
 * รายการรับเงินโอน/PromptPay/บัตรของวัน (เวลาร้าน) + เลขอ้างอิง · เปิดแอปธนาคารแล้วค้นเลข/ยอดที่นี่
 * รายการก่อนมีช่องเลขอ้างอิง = ไม่มีเลข (แถบเหลือง) · เงินสดอยู่ที่ "ปิดยอด"
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLoad } from '@/components/ui';
import { api, type PaymentMethod } from '@/lib/api';
import { baht, METHOD_LABEL } from '@/lib/format';
import styles from './bank-payments.module.css';

interface BankPayments {
  date: string;
  /** time = เวลาร้าน (HH:MM) · voided = บิลถูกยกเลิก (เงินเข้าธนาคารจริง แต่ไม่นับในยอดรวม) */
  rows: Array<{ id: string; at: string; time: string; method: Exclude<PaymentMethod, 'cash'>; reference: string | null; amount: number; billId: string; receiptNo: string | null; customer: string; voided: boolean }>;
  totals: Record<'promptpay' | 'transfer' | 'card', number>;
  count: number;
  missingRef: number;
}

const ORDER = ['promptpay', 'transfer', 'card'] as const;

export function BankPaymentsCard() {
  const [date, setDate] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const data = useLoad(() => {
    const qs = new URLSearchParams({ ...(date ? { date } : {}), ...(term ? { q: term } : {}) });
    return api.get<BankPayments>(`/v1/owner/bank-payments${qs.size ? `?${qs}` : ''}`).then((r) => r.data);
  }, [date, term]);
  const d = data.data;
  return (
    <section className="card" aria-labelledby="bank-h">
      <div className="card-head">
        <h2 id="bank-h">เงินเข้าบัญชี</h2>
        <div className={styles.tools}>
          <input className="input" type="date" aria-label="วันที่" value={date || d?.date || ''} onChange={(e) => setDate(e.target.value)} />
          <input className="input" type="search" aria-label="ค้นเลขอ้างอิงหรือยอด" placeholder="ค้นเลขอ้างอิง / ยอด" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="card-body">
        {data.error && <div className="alert alert-danger">{data.error}</div>}
        {!d && !data.error && <div className="skeleton" style={{ height: 140 }} />}
        {d && (
          <>
            <div className={styles.sum}>
              {ORDER.map((m) => (
                <div key={m}>
                  <span>{METHOD_LABEL[m]}</span>
                  <b>{baht(d.totals[m] ?? 0)}</b>
                </div>
              ))}
            </div>
            {d.rows.length === 0 ? (
              <p className="muted" style={{ margin: '10px 0 0' }}>
                {term ? 'ไม่พบเลขอ้างอิง/ยอดนี้ในวันที่เลือก' : 'ไม่มีรับเงินโอน/PromptPay/บัตรในวันนี้'}
              </p>
            ) : (
              <div className="scroll-x">
                <table className={`table ${styles.table}`}>
                  <thead>
                    <tr>
                      <th>เวลา</th>
                      <th>ช่องทาง</th>
                      <th>เลขอ้างอิง</th>
                      <th>บิล</th>
                      <th className={styles.num}>ยอด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((r) => (
                      <tr key={r.id} data-noref={!r.reference || undefined} data-void={r.voided || undefined}>
                        <td>{r.time}</td>
                        <td>{METHOD_LABEL[r.method]}</td>
                        <td>{r.reference ? <span className={styles.ref}>{r.reference}</span> : <span className="muted">ไม่มีเลข (ก่อนมีช่องนี้)</span>}</td>
                        <td>
                          <Link href={`/bills/${r.billId}`}>{r.receiptNo ?? 'ดูบิล'}</Link> <span className="muted">· {r.customer}</span>
                          {r.voided && <span className="badge badge-neutral" style={{ marginLeft: 6 }}>บิลยกเลิก · ไม่นับในยอด</span>}
                        </td>
                        <td className={styles.num}>{baht(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
              เปิดแอปธนาคารดูรายการเข้า แล้วค้นเลขหรือยอดที่นี่ · {d.count} รายการ{d.missingRef ? ` · ไม่มีเลข ${d.missingRef}` : ''} · เงินสดอยู่ที่ “ปิดยอด”
            </p>
          </>
        )}
      </div>
    </section>
  );
}
