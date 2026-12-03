'use client';

import { HelpButton } from '@/components/help-button';
import { emptyReason, ReasonPicker, reasonPayload, reasonReady, type ReasonValue } from '@/components/reason-picker';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMe } from '@/components/shell';
import { Modal, PageSkeleton } from '@/components/motion';
import { ShiftDetail } from '@/components/shift-detail';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, ApiError, isUncertainOutcome } from '@/lib/api';
import type { CurrentShift, Shift } from '@/lib/api-owner';
import { baht, dateText, dateTimeText, parseBaht, timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Fold } from '@/components/fold';
import styles from './shift.module.css';
import { Busy } from '@/components/busy';
import { DateInput } from '@/components/date-input';
import { moneyInput } from '@rental/core';

type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;

const DENOMS = [1000, 500, 100, 50, 20] as const;

/**
 * ปิดยอดเงินสดต่อกะ (ADR 0002 ขั้น 4 · canvas "ปิดยอด")
 * เปิดกะ (เงินทอนตั้งต้น) → ระบบรวมเงินสดเข้า–ออกของคุณ → นับตามแบงก์ → ยอดไม่ตรงต้องเขียนเหตุผล → ส่งแล้วแก้ไม่ได้
 */
export default function ShiftPage() {
  const { me } = useMe();
  const cur = useLoad(() => api.get<CurrentShift>('/v1/shifts/current').then((r) => r.data));
  const admin = me.role === 'owner' || me.role === 'manager';
  // เจ้าของ/ผู้จัดการเลือกวันย้อนหลังได้ (FIX-DAY-11a) · ว่าง = วันนี้ (ตามเขตเวลาร้าน)
  // ผลผูกกับวันที่ขอ · คำตอบที่มาช้าของวันก่อนถูกทิ้ง · เปลี่ยนวัน/โหลดล้ม ไม่ค้างแถวเก่า (Codex B2/B3 ข้อ 7)
  const [date, setDate] = useState('');
  const [day, setDay] = useState<{ for: string; rows: Shift[] | null; error: string | null }>({ for: '', rows: null, error: null });
  const seq = useRef(0);
  const loadDay = useCallback(async () => {
    if (!admin) return;
    const my = ++seq.current;
    const want = date;
    setDay((d) => (d.for === want ? { ...d, error: null } : { for: want, rows: null, error: null }));
    try {
      const { data } = await api.get<Shift[]>(`/v1/shifts${want ? `?date=${want}` : ''}`);
      if (my === seq.current) setDay({ for: want, rows: data, error: null });
    } catch (e) {
      if (my === seq.current) setDay({ for: want, rows: null, error: messageFor(e) });
    }
  }, [admin, date]);
  useEffect(() => {
    void loadDay();
  }, [loadDay]);
  const today = { reload: loadDay };
  const [notice, setNotice] = useState<NoticeT>(null);
  const [closed, setClosed] = useState<Shift | null>(null);

  if (cur.error) return <Notice notice={{ kind: 'danger', text: cur.error }} />;
  if (!cur.data) return <PageSkeleton />;
  const shift = cur.data.shift;

  return (
    <div className={styles.page}>
      <PageHeader kicker="หน้าร้าน" title={shift ? `ปิดยอด · ${shift.userName}` : 'ปิดยอดเงินสด'} actions={<HelpButton screen="shift" />} />
      <Notice notice={notice} />

      {closed && <ClosedResult shift={closed} />}

      {!shift && (
        <OpenShift
          suggested={cur.data.suggestedFloat ?? 0}
          onOpened={() => {
            setClosed(null);
            setNotice({ kind: 'ok', text: 'เปิดกะแล้ว' });
            void cur.reload();
          }}
          onError={(t) => setNotice({ kind: 'danger', text: t })}
        />
      )}

      {shift && (
        <div className={styles.countFirst}>
          <CloseForm
            shift={shift}
            onClosed={(s) => {
              setClosed(s);
              setNotice({ kind: s.difference ? 'warn' : 'ok', text: s.difference ? `ส่งปิดยอดแล้ว · ${s.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(s.difference))} · เจ้าของเห็นแล้ว` : 'ส่งปิดยอดแล้ว · ยอดตรง' });
              void cur.reload();
              void today.reload();
            }}
            onError={(t) => setNotice({ kind: 'danger', text: t })}
          />
          {/* เจ้าของ 27 พ.ย.: กดดูรายละเอียด = popup */}
          <Fold title={<>ควรมีในลิ้นชัก {baht(shift.expectedCash)}</>} summary={`ดูรายการ ${shift.lines.length} รายการ`} width={640}>
            <Ledger shift={shift} />
          </Fold>
        </div>
      )}

      {admin && (
        <ShiftsByDay
          shifts={day.for === date ? day.rows : null}
          error={day.for === date ? day.error : null}
          date={date}
          onDate={setDate}
          meId={me.user.id}
          isOwner={me.role === 'owner'}
          onChanged={() => {
            void today.reload();
            void cur.reload();
          }}
        />
      )}
    </div>
  );
}

function OpenShift({ suggested, onOpened, onError }: { suggested: number; onOpened: () => void; onError: (t: string) => void }) {
  const [float, setFloat] = useState(String(suggested / 100));
  const [busy, setBusy] = useState(false);
  async function open() {
    const minor = parseBaht(float || '0');
    if (minor === null) return onError('ใส่ยอดเงินทอนเป็นบาท');
    setBusy(true);
    try {
      await api.post('/v1/shifts', { openingFloat: minor });
      onOpened();
    } catch (e) {
      onError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <div className="card-head">
        <h2>เปิดกะ</h2>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className="muted" style={{ fontSize: 13 }}>นับเงินทอนในลิ้นชักก่อนเริ่มงาน · เงินสดที่คุณรับ/คืนหลังจากนี้เข้ากะของคุณ</p>
        <label className="field" style={{ maxWidth: 260 }}>
          เงินทอนตั้งต้น (บาท)
          <input className="input" inputMode="decimal" value={float} onChange={(e) => setFloat(moneyInput(e.target.value))} />
        </label>
        <button type="button" className="btn btn-primary" style={{ minHeight: 48, alignSelf: 'flex-start' }} disabled={busy} onClick={() => void open()}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'เปิดกะ'}
        </button>
      </div>
    </section>
  );
}

function Ledger({ shift }: { shift: Shift }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>เงินสดเข้า–ออก กะนี้</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          เปิด {timeText(shift.openedAt)} · {shift.lines.length} รายการ
        </span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>เวลา</th>
              <th>รายการ</th>
              <th className={styles.r}>บาท</th>
            </tr>
          </thead>
          <tbody>
            {shift.lines.map((l, i) => (
              <tr key={i}>
                <td>{timeText(l.at)}</td>
                <td>
                  {l.rentalId ? <Link href={`/rentals/${l.rentalId}`}>{l.label}</Link> : l.billId ? <Link href={`/bills/${l.billId}`}>{l.label}</Link> : l.label}
                </td>
                <td className={`${styles.r} ${l.amount < 0 ? styles.neg : ''}`}>{l.amount > 0 && l.kind !== 'float' ? '+' : ''}{baht(l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td>เงินสดที่ควรมี</td>
              <td className={styles.r}>{baht(shift.expectedCash)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12, padding: '0 16px 12px' }}>
        PromptPay / โอน / บัตร ไม่นับในลิ้นชัก
      </p>
    </section>
  );
}

function CloseForm({ shift, onClosed, onError }: { shift: Shift; onClosed: (s: Shift) => void; onError: (t: string) => void }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [coins, setCoins] = useState('');
  // ADR 0004 ขั้น 4: ยอดไม่ตรง = เหตุผลจากรายการของร้าน (+ รายละเอียด) หรือพิมพ์เอง
  const [note, setNote] = useState<ReasonValue>(emptyReason);
  const [floatLeft, setFloatLeft] = useState(String(shift.openingFloat / 100));
  const [busy, setBusy] = useState(false);

  const n = (k: string) => Math.max(0, Math.floor(Number(counts[k] || 0)) || 0);
  const coinsMinor = coins.trim() ? (parseBaht(coins) ?? 0) : 0;
  const counted = DENOMS.reduce((s, d) => s + d * 100 * n(String(d)), 0) + coinsMinor;
  const diff = counted - shift.expectedCash;
  const needReason = diff !== 0;

  // ส่งปิดยอดแล้วไม่รู้ผล: ถามระบบก่อน (FIX-DAY-11c) · ปิดซ้ำได้ 409 shift_closed อยู่แล้ว ไม่มีทางปิดสองครั้ง
  const [unsure, setUnsure] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);

  /** โหลดกะนี้จากระบบ · ปิดแล้ว = แสดงผลจากระบบ */
  async function check(): Promise<boolean> {
    setBusy(true);
    try {
      const { data } = await api.get<Shift>(`/v1/shifts/${shift.id}`);
      if (data.closedAt) {
        setUnsure(false);
        onClosed(data);
        return true;
      }
      setChecked('ผลตรวจ: กะนี้ยังไม่ปิด · กด “ส่งปิดยอด” อีกครั้งได้');
      return false;
    } catch (e) {
      setChecked(`ตรวจผลไม่ได้: ${messageFor(e)}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    const fl = parseBaht(floatLeft || '0');
    if (fl === null) return onError('ใส่เงินทอนที่เหลือเป็นบาท');
    if (needReason && !reasonReady(note)) return onError('ยอดไม่ตรง ต้องเลือกหรือเขียนเหตุผล');
    setBusy(true);
    setChecked(null);
    try {
      const detail: Record<string, number> = {};
      for (const d of DENOMS) if (n(String(d))) detail[String(d)] = n(String(d));
      if (coinsMinor) detail.coins = coinsMinor;
      const { data } = await api.post<Shift>(`/v1/shifts/${shift.id}/close`, { countedCash: counted, countedDetail: detail, floatLeft: fl, ...(needReason ? closeReason(note) : {}) });
      setUnsure(false);
      onClosed(data);
    } catch (e) {
      if (isUncertainOutcome(e)) {
        setUnsure(true);
      } else if (unsure && e instanceof ApiError && e.code === 'shift_closed') {
        // ส่งซ้ำหลังไม่แน่ใจ แล้วระบบบอกว่าปิดไปแล้ว = ครั้งแรกถึงแล้ว · แสดงผลที่ระบบบันทึกไว้
        setBusy(false);
        if (!(await check())) onError(messageFor(e));
        return;
      } else {
        onError(messageFor(e));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>นับเงินในลิ้นชัก</h2>
        <span className="muted" style={{ fontSize: 12 }}>นับตามแบงก์</span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {DENOMS.map((d) => (
          <div key={d} className={styles.den}>
            <b>{d.toLocaleString('en-US')}</b>
            <span className={styles.stepper}>
              <button type="button" aria-label={`ลดแบงก์ ${d}`} onClick={() => setCounts((c) => ({ ...c, [String(d)]: String(Math.max(0, n(String(d)) - 1)) }))}>
                −
              </button>
              <input className="input" inputMode="numeric" aria-label={`แบงก์ ${d} จำนวนใบ`} value={counts[String(d)] ?? ''} placeholder="0" onChange={(e) => setCounts((c) => ({ ...c, [String(d)]: e.target.value.replace(/\D/g, '') }))} />
              <button type="button" aria-label={`เพิ่มแบงก์ ${d}`} onClick={() => setCounts((c) => ({ ...c, [String(d)]: String(n(String(d)) + 1) }))}>
                +
              </button>
            </span>
            <span className={styles.r}>{baht(d * 100 * n(String(d)))}</span>
          </div>
        ))}
        <div className={styles.den}>
          <b>เหรียญ</b>
          <input className="input" inputMode="decimal" aria-label="เหรียญรวม บาท" value={coins} placeholder="0" onChange={(e) => setCoins(moneyInput(e.target.value))} />
          <span className={styles.r}>{baht(coinsMinor)}</span>
        </div>
        <div className={styles.sum}>
          <span>นับได้</span>
          <span>{baht(counted)}</span>
        </div>
        {needReason && <ReasonPicker kind="shift_mismatch" label="เหตุผล (ต้องเลือกเมื่อยอดไม่ตรง)" value={note} onChange={setNote} max={500} />}
        <label className="field">
          เงินทอนที่เหลือไว้ให้กะถัดไป (บาท)
          <input className="input" inputMode="decimal" value={floatLeft} onChange={(e) => setFloatLeft(moneyInput(e.target.value))} />
        </label>
        {unsure && (
          <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
            <b>ไม่แน่ใจว่าปิดกะสำเร็จหรือยัง</b>
            <span>ส่งถึงระบบแล้วแต่คำตอบกลับมาไม่ครบ · กด “ตรวจผล” ก่อน · ส่งซ้ำได้ ระบบไม่ปิดกะสองครั้ง</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void check()}>
              ตรวจผล
            </button>
            {checked && <span style={{ fontSize: 13 }}>{checked}</span>}
          </div>
        )}
        <p className="muted" style={{ fontSize: 12 }}>เจ้าของเห็นทันที · ส่งแล้วแก้ไม่ได้ ต้องให้เจ้าของเปิดใหม่</p>
        {/* แถบล่างติด (mock shift แบบ 2): นับได้ · ควรมี · ต่าง เห็นทันทีตอนนับ */}
        <div className={styles.bar}>
          <div className={styles.barNums}>
            <span>
              <small>นับได้</small>
              <b>{baht(counted)}</b>
            </span>
            <span>
              <small>ควรมี</small>
              <b>{baht(shift.expectedCash)}</b>
            </span>
            <span className={styles.diff} data-tone={diff === 0 ? 'ok' : 'bad'} role="status">
              <small>ต่าง</small>
              <b>{diff === 0 ? 'ตรง' : `${diff < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(diff))}`}</b>
            </span>
          </div>
          <button type="button" className="btn btn-primary" style={{ minHeight: 48 }} disabled={busy || (needReason && !reasonReady(note))} onClick={() => void submit()}>
            {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งปิดยอด'}
          </button>
        </div>
      </div>
    </section>
  );
}

function ClosedResult({ shift }: { shift: Shift }) {
  return (
    <section className="now">
      <span className="now-label">ปิดกะแล้ว · {shift.closedAt ? dateTimeText(shift.closedAt) : ''}</span>
      <h2 style={{ fontSize: 20 }}>
        นับได้ {baht(shift.countedCash ?? 0)} · ควรมี {baht(shift.expectedCash)}
      </h2>
      <span className="now-sub">{shift.difference ? `${shift.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(shift.difference))} · ${shift.note ?? ''}` : 'ยอดตรง'}</span>
    </section>
  );
}

/** ทุกกะของร้านตามวัน (เจ้าของ/ผู้จัดการ) · กดแถวดูทุกรายการเงินสดของกะ · เจ้าของเปิดกะใหม่ได้ใน drawer (FIX-DAY-11a/b) */
function ShiftsByDay({
  shifts,
  error,
  date,
  onDate,
  meId,
  isOwner,
  onChanged,
}: {
  /** null = กำลังโหลดวันนี้ / โหลดไม่ได้ */
  shifts: Shift[] | null;
  error: string | null;
  date: string;
  onDate: (d: string) => void;
  meId: string;
  isOwner: boolean;
  onChanged: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const label = date ? dateText(`${date}T12:00:00`) : 'วันนี้';
  return (
    <section className="card">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2>กะวันที่ {label}</h2>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, fontSize: 13, whiteSpace: 'nowrap', marginLeft: 'auto' }}>
          วันที่
          <DateInput className="input" value={date} onChange={(e) => onDate(e.target.value)} style={{ maxWidth: 220 }} />
        </label>
        {date && (
          <button type="button" className="btn btn-sm" onClick={() => onDate('')}>
            วันนี้
          </button>
        )}
      </div>
      {error && (
        <div className="card-body">
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        </div>
      )}
      {shifts === null ? (
        !error && (
          <div className="card-body">
            <p className="muted">กำลังโหลด…</p>
          </div>
        )
      ) : shifts.length === 0 ? (
        <div className="card-body">
          <Empty>{date ? 'ไม่มีกะในวันนี้' : 'ยังไม่มีใครเปิดกะวันนี้'}</Empty>
        </div>
      ) : (
        <ul className={styles.shiftList}>
          {shifts.map((s) => (
            <li key={s.id}>
              <button type="button" className={styles.shiftRow} onClick={() => setOpenId(s.id)} aria-haspopup="dialog">
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>
                    {s.userName}
                    {s.userId === meId ? ' (คุณ)' : ''}
                  </b>
                  <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                    {timeText(s.openedAt)}–{s.closedAt ? timeText(s.closedAt) : ''} · ควรมี {baht(s.expectedCash)}
                    {s.countedCash !== null ? ` · นับได้ ${baht(s.countedCash)}` : ''}
                  </span>
                  {s.note && <span className="muted" style={{ display: 'block', fontSize: 12 }}>เหตุผล: {s.note}</span>}
                </span>
                {s.closedAt ? (
                  s.difference ? <span className="badge badge-danger">{s.difference < 0 ? 'ขาด' : 'เกิน'} {baht(Math.abs(s.difference))}</span> : <span className="badge badge-ok">ปิดแล้ว · ตรง</span>
                ) : (
                  <span className="badge badge-info">{s.reopenedAt ? 'เปิดใหม่โดยเจ้าของ' : 'เปิดอยู่'}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!openId} onClose={() => setOpenId(null)} title="รายละเอียดกะ" width={680} labelledBy="shift-detail-title">
        {openId && (
          <div className="dialog-body">
            <ShiftDetail id={openId} canReopen={isOwner} onChanged={onChanged} />
          </div>
        )}
      </Modal>
    </section>
  );
}

/** ปิดกะ: API ใช้ชื่อช่อง note สำหรับรายละเอียด/เหตุผลที่พิมพ์ (ADR 0004 ขั้น 4) */
function closeReason(v: ReasonValue): { reasonId?: string; note?: string } {
  const p = reasonPayload(v);
  return { ...(p.reasonId ? { reasonId: p.reasonId } : {}), ...(p.reason ? { note: p.reason } : {}) };
}
