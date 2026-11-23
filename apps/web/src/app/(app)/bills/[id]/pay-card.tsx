'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, isUncertainOutcome, type Bill, type PaymentMethod } from '@/lib/api';
import { baht, METHOD_LABEL, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { listQueued, OUTBOX_EVENT } from '@/lib/offline';
import styles from './bill.module.css';

const METHODS: PaymentMethod[] = ['cash', 'promptpay', 'transfer', 'card'];

interface PayRow {
  method: PaymentMethod;
  amount: string;
}

/** การกดรับเงินหนึ่งรอบ · clientId สร้างครั้งเดียว ใช้ซ้ำจนกว่าจะรู้ผลแน่นอน (ส่งซ้ำแล้วระบบไม่รับเงินซ้ำ) */
interface Attempt {
  payments: Array<{ method: PaymentMethod; amount: number; clientId: string }>;
}

/**
 * entry = กรอก · unsure = ส่งแล้วไม่รู้ผล · notyet = ตรวจแล้วยังไม่ถึงระบบ · queued = เก็บรอส่งในเครื่อง
 * (แบบ DAY-08 บน canvas หน้า p13)
 */
type Phase = 'entry' | 'unsure' | 'notyet' | 'queued';

/** done 'already' = ตรวจแล้วพบว่าการกดครั้งแรกถึงระบบแล้ว (ไม่ได้บันทึกซ้ำ) · 'synced' = รายการรอส่งส่งถึงแล้ว */
export type PayDone = 'paid' | 'already' | 'synced';

export function PayCard({ bill, onDone, onError }: { bill: Bill; onDone: (b: Bill, how?: PayDone) => void; onError: (t: string) => void }) {
  const [rows, setRows] = useState<PayRow[]>([{ method: 'cash', amount: String(bill.balance / 100) }]);
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [phase, setPhase] = useState<Phase>('entry');
  const [checkError, setCheckError] = useState<string | null>(null);
  const path = `/v1/bills/${bill.id}/payments`;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // รับเงินของบิลนี้ที่ยังรอส่งในเครื่อง (เน็ตหลุดตอนกด หรือเปิดหน้าใหม่) → แสดงรอส่งแทนฟอร์ม กันรับเงินซ้ำ
  // ส่งถึงแล้ว (หายจากกล่องรอส่ง) → โหลดบิลใหม่
  const syncQueued = useCallback(async () => {
    const items = await listQueued().catch(() => []);
    const waiting = items.some((i) => i.path === path && !i.failed);
    setPhase((p) => {
      if (waiting) return 'queued';
      if (p === 'queued') {
        void api
          .get<Bill>(`/v1/bills/${bill.id}`)
          .then(({ data }) => doneRef.current(data, 'synced'))
          .catch(() => undefined);
        return 'entry';
      }
      return p;
    });
  }, [path, bill.id]);
  useEffect(() => {
    void syncQueued();
    window.addEventListener(OUTBOX_EVENT, syncQueued);
    return () => window.removeEventListener(OUTBOX_EVENT, syncQueued);
  }, [syncQueued]);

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

  async function send(a: Attempt) {
    setBusy(true);
    setCheckError(null);
    try {
      const { data } = await api.post<Bill>(path, { payments: a.payments });
      setAttempt(null);
      setPhase('entry');
      onDone(data, 'paid');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'queued_offline') {
        // อยู่ในกล่องรอส่งพร้อม clientId เดิมแล้ว · ส่งเองเมื่อเน็ตกลับมา
        setAttempt(null);
        setPhase('queued');
      } else if (isUncertainOutcome(err)) {
        // ส่งถึงระบบแล้วแต่ไม่รู้ผล · เก็บรายการเดิมไว้ ห้ามสร้างรายการใหม่
        setPhase('unsure');
      } else {
        setAttempt(null);
        setPhase('entry');
        onError(messageFor(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return onError('จำนวนเงินไม่ถูกรูปแบบ');
    if (remaining < 0) return onError('รับเงินเกินยอดค้าง');
    const a: Attempt = { payments: rows.map((r, i) => ({ method: r.method, amount: parsed[i]!, clientId: crypto.randomUUID() })) };
    setAttempt(a);
    await send(a);
  }

  /** โหลดบิลล่าสุด ดูว่ามีรายการ clientId ของรอบนี้หรือยัง (มีแล้ว = สำเร็จตั้งแต่ครั้งแรก) */
  async function check() {
    if (!attempt) return;
    setBusy(true);
    setCheckError(null);
    try {
      const { data } = await api.get<Bill>(`/v1/bills/${bill.id}`);
      const ids = new Set(attempt.payments.map((p) => p.clientId));
      if (data.payments.some((p) => p.clientId && ids.has(p.clientId))) {
        setAttempt(null);
        setPhase('entry');
        onDone(data, 'already');
      } else {
        setPhase('notyet');
      }
    } catch (err) {
      setCheckError(`ตรวจยอดไม่ได้: ${messageFor(err)} · ลองอีกครั้งเมื่อเน็ตดีขึ้น`);
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'queued') {
    return (
      <section className={`card ${styles.payCard}`} aria-labelledby="pay-title">
        <div className="card-head">
          <h2 id="pay-title">รับเงิน</h2>
          <span className="badge badge-warn">รอส่ง</span>
        </div>
        <div className="card-body">
          <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <b>รอส่ง · ยังไม่ยืนยันกับระบบ</b>
            <span>เก็บการรับเงินไว้ในเครื่องนี้ จะส่งเองเมื่อเน็ตกลับมา · อย่ารับเงินซ้ำ · ดูรายการรอส่งที่แถบด้านบน</span>
          </div>
        </div>
      </section>
    );
  }

  if (attempt && (phase === 'unsure' || phase === 'notyet')) {
    const total = attempt.payments.reduce((s2, p) => s2 + p.amount, 0);
    const detail = attempt.payments.map((p) => `${METHOD_LABEL[p.method]} ${baht(p.amount)}`).join(' + ');
    return (
      <section className={`card ${styles.payCard}`} aria-labelledby="pay-title">
        <div className="card-head">
          <h2 id="pay-title">รับเงิน</h2>
          <span className="badge badge-warn">{phase === 'unsure' ? 'ไม่แน่ใจ' : 'ยังไม่ถึงระบบ'}</span>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span className="muted" style={{ fontSize: 13 }}>
            รายการนี้: {detail}
          </span>
          {phase === 'unsure' ? (
            <>
              <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                <b>ไม่แน่ใจว่ารับเงินสำเร็จหรือยัง</b>
                <span>ส่งถึงระบบแล้วแต่คำตอบกลับมาไม่ครบ · กด “ตรวจยอดล่าสุด” ก่อน อย่ากดรับเงินใหม่</span>
              </div>
              <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void check()}>
                {busy ? 'กำลังตรวจ…' : 'ตรวจยอดล่าสุด'}
              </button>
            </>
          ) : (
            <>
              <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                <b>ระบบยังไม่ได้รับเงินรายการนี้</b>
                <span>กดส่งอีกครั้ง ใช้รหัสรายการเดิม ถ้าครั้งแรกไปถึงทีหลังจะไม่ถูกนับซ้ำ</span>
              </div>
              <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void send(attempt)}>
                {busy ? 'กำลังรับเงิน…' : 'ส่งอีกครั้ง (รายการเดิม)'}
              </button>
              <span className="muted" style={{ fontSize: 12 }}>
                รวม {baht(total)}
              </span>
            </>
          )}
          {checkError && (
            <span role="alert" className={styles.over} style={{ fontWeight: 400, fontSize: 13 }}>
              {checkError}
            </span>
          )}
        </div>
      </section>
    );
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
