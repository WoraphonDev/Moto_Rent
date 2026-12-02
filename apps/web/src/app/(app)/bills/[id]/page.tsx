'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useMe } from '@/components/shell';
import { CountUp, PageSkeleton } from '@/components/motion';
import { ConfirmButton, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, ApiError, type Bill, type PaymentMethod } from '@/lib/api';
import { baht, dateTimeText, LINE_LABEL, METHOD_LABEL, parseBaht, dateText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './bill.module.css';
import { useForgetWhenClosed } from '@/lib/use-forget-closed';
import { PayCard } from './pay-card';
import { RefundCard } from './refund-card';
import { ReleaseBanner } from './release-banner';
import { Busy } from '@/components/busy';
import { Fold } from '@/components/fold';
import { moneyInput } from '@rental/core';
import { TextArea } from '@/components/fields';
import { SendToCustomer } from '@/components/contact';
import { emptyReason, ReasonPicker, reasonPayload, reasonReady, type ReasonValue } from '@/components/reason-picker';

type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;
type AddKind = 'discount' | 'fuel' | 'damage' | 'gear' | 'other';

const ADD_KINDS: Array<[AddKind, string]> = [
  ['discount', 'ส่วนลด'],
  ['fuel', 'น้ำมัน'],
  ['damage', 'ค่าเสียหาย'],
  ['gear', 'อุปกรณ์'],
  ['other', 'อื่นๆ'],
];

/** บิล + รับเงิน (mock 1.07 / 1.W4) */
export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const bill = useLoad(() => api.get<Bill>(`/v1/bills/${encodeURIComponent(id)}`).then((r) => r.data), [id]);
  const [notice, setNotice] = useState<NoticeT>(null);
  const b = bill.data;
  // บิลถูกยกเลิก → ล้างรายการรับเงินที่ค้างในเครื่อง (รับเงินไม่ได้แล้ว · Codex รอบ 3 ข้อ 7)
  useForgetWhenClosed('payment', id, !!b && b.status === 'void');
  // มาจากหน้าปล่อยรถตอนเน็ตหลุด (?released=offline&rental=…) · แสดงจนกว่าสัญญายืนยันว่าปล่อยแล้ว (FIX-DAY-03 + Codex ข้อ 2)
  const [releaseFrom, setReleaseFrom] = useState<{ rentalId: string | null } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const flag = q.get('released');
    if (flag === '1') setNotice({ kind: 'ok', text: 'ปล่อยรถแล้ว · รูปครบทุกมุม' });
    if (flag === 'offline') setReleaseFrom({ rentalId: q.get('rental') });
  }, []);

  if (bill.error) return <Notice notice={{ kind: 'danger', text: bill.error }} />;
  if (!b) return <PageSkeleton />;

  const open = b.status === 'open';
  const statusBadge = b.status === 'open' ? <span className="badge badge-warn">ค้างจ่าย</span> : b.status === 'paid' ? <span className="badge badge-ok">จ่ายแล้ว</span> : <span className="badge badge-neutral">ยกเลิกแล้ว</span>;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker={
          <Link href="/bills" className="tap md-back" style={{ fontSize: 13 }}>
            ← บิลทั้งหมด
          </Link>
        }
        title={
          <>
            {b.customer.hotelRoom ? `ห้อง ${b.customer.hotelRoom} · ` : ''}
            {b.customer.fullName}
          </>
        }
        actions={statusBadge}
      />
      <Notice notice={notice} />
      {releaseFrom && <ReleaseBanner rentalId={releaseFrom.rentalId} />}

      {b.status === 'paid' && <PaidCard bill={b} />}
      {b.status === 'void' && (
        <div className="alert alert-warn" role="status">
          บิลนี้ถูกยกเลิก{b.voidReason ? ` · เหตุผล: ${b.voidReason}` : ''}
        </div>
      )}

      <div className="split">
        <div className="split-main">
          <section className="card">
            <div className="card-head">
              <h2>รายการ</h2>
              {b.customer.checkoutDate && <span className="muted" style={{ fontSize: 13 }}>เช็คเอาท์ {dateText(b.customer.checkoutDate)}</span>}
            </div>
            <ul className={styles.lines}>
              {b.lines.map((l) => (
                <li key={l.id}>
                  <span style={{ minWidth: 0 }}>
                    <span className={l.kind === 'discount' ? 'badge badge-ok' : 'badge badge-neutral'}>{LINE_LABEL[l.kind]}</span> {l.description}
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {l.by} · {dateTimeText(l.createdAt)}
                      {l.reason ? ` · เหตุผล: ${l.reason}` : ''}
                      {l.rentalId && (
                        <>
                          {' · '}
                          <Link href={`/rentals/${l.rentalId}`}>สัญญา</Link>
                        </>
                      )}
                    </span>
                  </span>
                  <b className={l.amount < 0 ? styles.neg : undefined}>{baht(l.amount)}</b>
                </li>
              ))}
            </ul>
            <dl className={styles.totals}>
              <dt>รวม</dt>
              <dd>{baht(b.total)}</dd>
              <dt>จ่ายแล้ว</dt>
              <dd>{baht(b.paid)}</dd>
              {(b.refunded ?? 0) > 0 && (
                <>
                  <dt>คืนเงินแล้ว</dt>
                  <dd>{baht(-(b.refunded ?? 0))}</dd>
                </>
              )}
              <dt className={styles.balanceLabel}>คงค้าง</dt>
              <dd className={styles.balance}>{baht(b.balance)}</dd>
            </dl>
          </section>

          {b.payments.length > 0 && (
            <section className="card">
              <div className="card-head">
                <h2>การรับเงิน</h2>
              </div>
              <ul className={styles.lines}>
                {b.payments.map((p) => (
                  <li key={p.id}>
                    <span>
                      <span className="badge badge-info">{METHOD_LABEL[p.method]}</span>
                      {p.reference && (
                        <span className={styles.payRef} title={p.method === 'card' ? 'รหัสอนุมัติ' : 'เลขอ้างอิงจากสลิป'}>
                          {p.reference}
                        </span>
                      )}
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {p.by} · {dateTimeText(p.createdAt)}
                      </span>
                    </span>
                    <b>{baht(p.amount)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(b.refunds ?? []).length > 0 && (
            <section className="card">
              <div className="card-head">
                <h2>การคืนเงิน</h2>
              </div>
              <ul className={styles.lines}>
                {(b.refunds ?? []).map((r) => (
                  <li key={r.id}>
                    <span>
                      <span className="badge badge-warn">คืน · {METHOD_LABEL[r.method]}</span>
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {r.by} · {dateTimeText(r.createdAt)} · {r.reason}
                      </span>
                    </span>
                    <b className={styles.neg}>{baht(-r.amount)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {open && (
            <AddLineCard
              billId={b.id}
              onDone={(text) => {
                setNotice({ kind: 'ok', text });
                void bill.reload();
              }}
              onError={(t) => setNotice({ kind: 'danger', text: t })}
            />
          )}
        </div>

        <aside className="split-side">
          <section className="card" aria-label="ยอดบิล">
            <div className={`card-body ${styles.sum}`}>
              <span className="muted">{b.status === 'paid' ? 'ยอดรวม' : 'คงค้าง'}</span>
              <b className={styles.sumBig}>
                <CountUp value={b.status === 'paid' ? b.total : b.balance} format={(n) => baht(n)} />
              </b>
              <span className="muted" style={{ fontSize: 13 }}>
                รวม {baht(b.total)} · จ่ายแล้ว {baht(b.paid)} · {b.lines.length} รายการ
              </span>
            </div>
          </section>
          {/* แสดงเสมอเมื่อบิลไม่ถูกยกเลิก: รายการไม่รู้ผล/รอส่งถูกปฏิเสธต้องเห็นแม้บิลจ่ายครบแล้ว · ไม่มีอะไรค้าง + ไม่ต้องรับเงิน = ไม่แสดง */}
          {b.status !== 'void' && (
            <PayCard
              bill={b}
              byName={me.user.displayName}
              onDone={(next, how) => {
                bill.setData(next);
                if (how === 'refresh') return;
                if (how === 'dismissed') return setNotice(null);
                const result = next.status === 'paid' ? `ใบเสร็จ ${next.receiptNo}` : `คงค้าง ${baht(next.balance)}`;
                setNotice({
                  kind: 'ok',
                  text:
                    how === 'already'
                      ? `รับเงินแล้ว (ตั้งแต่ครั้งแรก) · ระบบมีรายการนี้แล้ว ไม่ได้บันทึกซ้ำ · ${result}`
                      : how === 'synced'
                        ? `รายการรับเงินที่รอส่งถึงระบบแล้ว · ${result}`
                        : next.status === 'paid'
                          ? `ปิดบิลแล้ว · ใบเสร็จ ${next.receiptNo}`
                          : `รับเงินแล้ว · คงค้าง ${baht(next.balance)}`,
                });
                (document.querySelector('main') ?? window).scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onError={(t) => setNotice({ kind: 'danger', text: t })}
            />
          )}
          {open && (
            <RefundCard
              bill={b}
              role={me.role}
              onDone={(next, text) => {
                bill.setData(next);
                setNotice({ kind: 'ok', text });
                (document.querySelector('main') ?? window).scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}
          {open && b.balance === 0 && (
            <div className="alert alert-ok" role="status">
              ไม่มียอดค้าง
            </div>
          )}
          {me.role === 'owner' && b.status !== 'void' && (
            <VoidCard
              billId={b.id}
              onDone={(next) => {
                bill.setData(next);
                setNotice({ kind: 'warn', text: 'ยกเลิกบิลแล้ว · บันทึกเป็นรายการเสี่ยง' });
              }}
              onError={(t) => setNotice({ kind: 'danger', text: t })}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

function PaidCard({ bill }: { bill: Bill }) {
  // ADR 0004 ขั้น 3: ส่งใบเสร็จทาง LINE / อีเมล / WhatsApp (เดิมเปิด WhatsApp อย่างเดียว · mock "ContactLine")
  const [sending, setSending] = useState(false);
  return (
    <section className="now" aria-label="ใบเสร็จ">
      <span className="now-label">จ่ายครบแล้ว</span>
      <span className={styles.receipt}>{bill.receiptNo}</span>
      <span className="now-sub">
        รวม {baht(bill.total)}
        {bill.paidAt ? ` · ${dateTimeText(bill.paidAt)}` : ''}
      </span>
      <button type="button" className={styles.nowBtn} onClick={() => setSending(true)}>
        ส่งใบเสร็จถึงลูกค้า
      </button>
      <SendToCustomer open={sending} onClose={() => setSending(false)} templateKey="receipt" target={{ billId: bill.id }} title={`ส่งใบเสร็จ ${bill.receiptNo ?? ''}`} />
    </section>
  );
}

function AddLineCard({ billId, onDone, onError }: { billId: string; onDone: (text: string) => void; onError: (t: string) => void }) {
  const [kind, setKind] = useState<AddKind>('discount');
  const [description, setDescription] = useState('ส่วนลด');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  // ADR 0004 ขั้น 4: ส่วนลด = เหตุผลจากรายการของร้าน · อื่น ๆ = พิมพ์เหมือนเดิม
  const [discountWhy, setDiscountWhy] = useState<ReasonValue>(emptyReason);
  const [busy, setBusy] = useState(false);
  const needsReason = kind === 'other';

  async function submit(e: FormEvent, close: () => void) {
    e.preventDefault();
    const minor = parseBaht(amount);
    if (!minor) return onError('ใส่จำนวนเงินเป็นบาท เช่น 100');
    if (!description.trim()) return onError('ใส่รายละเอียด');
    if (kind === 'discount' && !reasonReady(discountWhy)) return onError('ส่วนลดต้องเลือกหรือพิมพ์เหตุผล');
    if (needsReason && reason.trim().length < 2) return onError('รายการอื่นๆ ต้องใส่เหตุผล');
    setBusy(true);
    try {
      const why = kind === 'discount' ? reasonPayload(discountWhy) : reason.trim() ? { reason: reason.trim() } : {};
      await api.post(`/v1/bills/${billId}/lines`, { kind, description: description.trim(), amount: minor, ...why });
      onDone(`เพิ่ม${kind === 'discount' ? 'ส่วนลด' : 'รายการ'} ${baht(kind === 'discount' ? -minor : minor)} แล้ว`);
      setAmount('');
      setReason('');
      setDiscountWhy(emptyReason);
      close();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'discount_over_limit') onError('ส่วนลดเกินเพดานของคุณ · ต้องให้เจ้าของร้านทำ');
      else onError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    // เจ้าของ 27 พ.ย.: ของที่นาน ๆ ใช้ทีหุบไว้ · บิลส่วนใหญ่ไม่มีส่วนลด/ค่าน้ำมัน/ค่าเสียหาย
    <Fold title="+ เพิ่มรายการ" summary="ส่วนลด · ค่าน้ำมัน · ค่าเสียหาย · อุปกรณ์ · อื่นๆ">
    {(close) => (
    <form onSubmit={(e) => void submit(e, close)} aria-label="เพิ่มรายการ">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className={styles.kinds} role="radiogroup" aria-label="ประเภทรายการ">
          {ADD_KINDS.map(([k, label]) => (
            <label key={k} className={styles.kind} data-on={kind === k}>
              <input
                type="radio"
                name="kind"
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  setDescription(label);
                }}
              />
              {label}
            </label>
          ))}
        </div>
        <div className={styles.grid2}>
          <label className="field">
            รายละเอียด
            <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} />
          </label>
          <label className="field">
            จำนวนเงิน (บาท)
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(moneyInput(e.target.value))} placeholder="0" />
          </label>
        </div>
        {kind === 'discount' && <ReasonPicker kind="discount" label="เหตุผลที่ให้ส่วนลด (เจ้าของเห็นในประวัติ)" value={discountWhy} onChange={setDiscountWhy} />}
        {needsReason && (
          <label className="field">
            เหตุผล <span className="muted" style={{ fontWeight: 400 }}>(เจ้าของเห็นในประวัติ)</span>
            <TextArea value={reason} onChange={(v) => setReason(v)} max={300} placeholder="เช่น ลูกค้าประจำ" />
          </label>
        )}
        <button className="btn btn-block" disabled={busy}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : kind === 'discount' ? 'เพิ่มส่วนลด' : 'เพิ่มรายการ'}
        </button>
      </div>
    </form>
    )}
    </Fold>
  );
}

function VoidCard({ billId, onDone, onError }: { billId: string; onDone: (b: Bill) => void; onError: (t: string) => void }) {
  const [reason, setReason] = useState<ReasonValue>(emptyReason);
  return (
    <Fold title="ยกเลิกบิล" summary="ใช้เมื่อเปิดบิลผิด · ต้องใส่เหตุผล" status={<span className="badge badge-owner">เจ้าของเท่านั้น</span>}>
      {(close) => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <ReasonPicker kind="bill_void" value={reason} onChange={setReason} />
        <ConfirmButton
          label="ยกเลิกบิล"
          danger
          className="btn btn-danger btn-block"
          onConfirm={async () => {
            if (!reasonReady(reason)) return onError('เลือกหรือพิมพ์เหตุผลก่อนยกเลิกบิล');
            try {
              const { data } = await api.post<Bill>(`/v1/bills/${billId}/void`, reasonPayload(reason));
              close();
              onDone(data);
            } catch (e) {
              onError(messageFor(e));
            }
          }}
        />
      </div>
      )}
    </Fold>
  );
}
