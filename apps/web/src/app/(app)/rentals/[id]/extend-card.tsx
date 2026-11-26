'use client';

import { useEffect, useRef, useState } from 'react';
import { Stepper } from '@/components/ui';
import { api, ApiError, isUncertainOutcome, type Rental } from '@/lib/api';
import { baht, dateTimeText, timeText } from '@/lib/format';
import { messageFor, UNRESOLVED_STORAGE_BLOCKED } from '@/lib/messages';
import { clearUnresolved, getUnresolved, outboxOwner, saveUnresolved, type OutboxOwner, type Unresolved } from '@/lib/offline';
import styles from './rental.module.css';
import { Busy } from '@/components/busy';

/** การกดต่อเวลาหนึ่งรอบ · requestId สร้างครั้งเดียว ใช้ซ้ำจนรู้ผลแน่นอน (ส่งซ้ำแล้วระบบไม่ต่อซ้ำ · FIX-DAY-05a) */
interface Attempt {
  requestId: string;
  days: number;
  dueBefore: string;
  createdAt: number;
  byName?: string | null;
}

interface ExtensionInfo {
  days: number;
  dueBefore: string;
  dueAfter: string;
  by: string;
  createdAt: string;
}

/** ผลของรหัสคำขอจากระบบ (GET /v1/rentals/:id/extensions/:requestId) */
interface ExtensionStatus {
  status: 'applied' | 'voided' | 'unknown';
  extension: ExtensionInfo | null;
  recent: ExtensionInfo[];
  rental: Rental;
}

/**
 * entry = เลือกวัน · unsure = ส่งแล้วไม่รู้ผล · remembered = เปิดหน้าใหม่แล้วยังมีคำขอไม่รู้ผลในเครื่อง
 * notyet = ระบบยังไม่มีคำขอนี้ วันคืนไม่เปลี่ยน · other = อีกเครื่องต่อไปแล้ว (คนละรหัส)
 * (แบบ DAY-05 + ข้อแก้ B1 V1B1ExtendFix บน canvas หน้า p13)
 */
type Phase = 'entry' | 'unsure' | 'remembered' | 'notyet' | 'other';

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** ต่อวัน (แบบ DAY-05 บน canvas หน้า p13) */
export function ExtendCard({
  rental,
  maxDays,
  byName,
  onDone,
  onRental,
  onError,
}: {
  rental: Rental;
  maxDays: number | null;
  byName?: string | null;
  onDone: (r: Rental, days: number) => void;
  /** สัญญาเปลี่ยนจากเครื่องอื่น (ตรวจผลแล้วเจอ) · อัปเดตหน้าโดยไม่บอกว่าเครื่องนี้ต่อสำเร็จ */
  onRental?: (r: Rental) => void;
  onError: (t: string) => void;
}) {
  // อ่านคำขอค้างจากเครื่องทันทีตั้งแต่ render แรก · ผูกกับสัญญา ไม่ใช่วันคืน (Codex รอบ 2 ข้อ 5)
  // อ่านไม่ได้ = ไม่รู้ว่ามีคำขอค้างไหม → ห้ามต่อเวลาจากเครื่องนี้ (Codex รอบ 3 ข้อ 3)
  const [{ rec: initial, broken }] = useState<{ rec: Unresolved | null; broken: boolean }>(() => {
    try {
      return { rec: getUnresolved('extension', rental.id), broken: false };
    } catch {
      return { rec: null, broken: true };
    }
  });
  const [days, setDays] = useState(1);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttemptState] = useState<Attempt | null>(() =>
    initial?.ids[0] ? { requestId: initial.ids[0], days: initial.days ?? 1, dueBefore: initial.dueBefore ?? rental.dueAt, createdAt: initial.createdAt, byName: initial.byName } : null,
  );
  const [phase, setPhase] = useState<Phase>(() => (initial?.ids[0] ? 'remembered' : 'entry'));
  /** คำขอที่หน้านี้ถืออยู่ (อ่านได้ทันที ไม่ติด render เก่า) · ใช้ล้างแบบเทียบรหัส */
  const attemptRef = useRef<Attempt | null>(attempt);
  const setAttempt = (a: Attempt | null) => {
    attemptRef.current = a;
    setAttemptState(a);
  };
  const [checked, setChecked] = useState<string | null>(null);
  const [other, setOther] = useState<ExtensionInfo | null>(null);
  const [voidedNote, setVoidedNote] = useState<string | null>(null);
  const online = useOnline();
  /** กันกดซ้ำ: ตั้งทันทีก่อน await ใด ๆ (Codex รอบ 2 ข้อ 1) */
  const submitting = useRef(false);
  /** คนที่กดคำขอนี้ · ล้างบันทึกในนามคนนี้ (Codex รอบ 3 ข้อ 2) */
  const ownerRef = useRef<OutboxOwner | null>(outboxOwner());
  const used = Math.round((new Date(rental.dueAt).getTime() - new Date(rental.startAt).getTime()) / 86_400_000);
  const max = Math.max(0, (maxDays ?? 60) - used);
  const showDays = attempt?.days ?? days;
  // ส่งคำขอนี้ตอนนี้ = ต่อจากวันคืนปัจจุบันของสัญญา (อีกเครื่องอาจต่อไปแล้ว)
  const newDue = new Date(new Date(phase === 'other' ? rental.dueAt : (attempt?.dueBefore ?? rental.dueAt)).getTime() + showDays * 86_400_000).toISOString();
  const perDay = rental.items.reduce((s, i) => s + i.pricePerDay * i.quantity, 0);

  async function forget() {
    // ล้างแบบเทียบรหัส · อีกแท็บอาจบันทึกคำขอใหม่ไว้แล้ว (Codex รอบ 4 ข้อ 1)
    clearUnresolved('extension', rental.id, ownerRef.current ?? undefined, attemptRef.current ? [attemptRef.current.requestId] : []);
    setAttempt(null);
    setOther(null);
    setChecked(null);
    setPhase('entry');
  }

  async function finish(next: Rental, d: number) {
    await forget();
    setDays(1);
    onDone(next, d);
  }

  async function voided(next?: Rental) {
    await forget();
    setVoidedNote('ระบบปิดรหัสคำขอนี้แล้ว · ถ้าคำขอเดิมไปถึงทีหลัง ระบบจะไม่ต่อ · บันทึกประวัติ');
    if (next) onRental?.(next);
  }

  async function submit() {
    if (submitting.current || busy) return;
    submitting.current = true;
    try {
      const a = attempt ?? { requestId: crypto.randomUUID(), days, dueBefore: rental.dueAt, createdAt: Date.now(), byName: byName ?? null };
      // จำไว้ในเครื่องก่อนส่ง (แบบทันที) · ถ้าแอปปิด/รีเฟรชกลางทาง เปิดใหม่ยังรู้ว่ามีคำขอค้าง · จำไม่ได้ = ไม่ส่ง
      if (!attempt) {
        let existing: Unresolved | null;
        try {
          existing = getUnresolved('extension', rental.id);
        } catch {
          return onError(UNRESOLVED_STORAGE_BLOCKED);
        }
        if (broken && !existing) return onError(UNRESOLVED_STORAGE_BLOCKED);
        if (existing?.ids[0]) {
          // มีคำขอค้าง (เช่น จากแท็บอื่น) → ตรวจผลก่อน ไม่สร้างคำขอใหม่
          setAttempt({ requestId: existing.ids[0], days: existing.days ?? 1, dueBefore: existing.dueBefore ?? rental.dueAt, createdAt: existing.createdAt, byName: existing.byName });
          return setPhase('remembered');
        }
        ownerRef.current = outboxOwner();
        const rec: Unresolved = { kind: 'extension', targetId: rental.id, ids: [a.requestId], days: a.days, dueBefore: a.dueBefore, createdAt: a.createdAt, byName: a.byName ?? null };
        try {
          if (ownerRef.current) saveUnresolved(rec, ownerRef.current);
          else saveUnresolved(rec);
        } catch {
          return onError(UNRESOLVED_STORAGE_BLOCKED);
        }
      }
      setAttempt(a);
      setBusy(true);
      setChecked(null);
      setVoidedNote(null);
      try {
        const { data } = await api.post<Rental>(`/v1/rentals/${rental.id}/extend`, { days: a.days, requestId: a.requestId });
        await finish(data, a.days);
      } catch (e) {
        if (isUncertainOutcome(e)) {
          // ไม่รู้ผล (เน็ตขาดกลางทาง/คำตอบไม่ครบ/server ล้ม) = เก็บรหัสเดิมไว้ · ต้องตรวจผลก่อนส่งอีก
          if (phase === 'entry') setPhase('unsure');
          else setChecked(`ส่งไม่ได้: ${messageFor(e)} · ยังไม่รู้ผล กด “ตรวจผล” หรือส่งอีกครั้งได้ (รหัสเดิม)`);
        } else {
          // ถูกปฏิเสธแน่นอน (รวมถึงรหัสถูกปิดแล้ว) = ไม่ต่อ · เริ่มรอบใหม่ได้
          await forget();
          onError(messageFor(e));
        }
      } finally {
        setBusy(false);
      }
    } finally {
      submitting.current = false;
    }
  }

  /** ถามระบบด้วยรหัสคำขอของเครื่องนี้ · ไม่ดูจากวันคืน (อีกเครื่องอาจต่อไปแล้ว · Codex ข้อ 3) */
  async function check() {
    if (!attempt) return;
    setBusy(true);
    setChecked(null);
    try {
      const { data } = await api.get<ExtensionStatus>(`/v1/rentals/${rental.id}/extensions/${attempt.requestId}`);
      if (data.status === 'applied') return await finish(data.rental, attempt.days);
      if (data.status === 'voided') return await voided(data.rental);
      const moved = new Date(data.rental.dueAt).getTime() !== new Date(attempt.dueBefore).getTime();
      if (moved) {
        onRental?.(data.rental);
        setOther(data.recent[0] ?? null);
        setPhase('other');
      } else setPhase('notyet');
    } catch (e) {
      setChecked(`ตรวจผลไม่ได้: ${messageFor(e)}`);
    } finally {
      setBusy(false);
    }
  }

  /** ยกเลิกคำขอนี้ · ระบบปิดรหัส (คำขอเดิมไปถึงทีหลังไม่ต่อ) หรือบอกว่าต่อไปแล้ว */
  async function voidAttempt() {
    if (!attempt) return;
    setBusy(true);
    setChecked(null);
    try {
      const { data } = await api.post<{ status: 'voided' | 'applied'; rental: Rental }>(`/v1/rentals/${rental.id}/extend/void`, { requestId: attempt.requestId });
      if (data.status === 'applied') await finish(data.rental, attempt.days);
      else await voided(data.rental);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'request_id_reused') {
        await forget();
        onError(messageFor(e));
      } else setChecked(`ยกเลิกคำขอไม่ได้: ${messageFor(e)} · ลองอีกครั้งเมื่อเน็ตดีขึ้น`);
    } finally {
      setBusy(false);
    }
  }

  const when = attempt ? `กดเมื่อ ${timeText(new Date(attempt.createdAt).toISOString())}${attempt.byName ? ` โดย${attempt.byName}` : ''}` : '';
  const box = { flexDirection: 'column', alignItems: 'flex-start', gap: 6 } as const;
  const offlineNote = !online && (
    <span id="extend-offline" className="muted" role="status" style={{ fontSize: 13 }}>
      ต่อเวลาและยกเลิกต้องต่ออินเทอร์เน็ต · สองอย่างนี้เก็บรอส่งไม่ได้ เพราะเกี่ยวกับค่าบริการและการจอง · ปล่อยรถ รับคืน และรับเงิน ยังทำได้ตอนไม่มีเน็ต
    </span>
  );

  return (
    <section className="card" aria-labelledby="extend-title">
      <div className="card-head">
        <h2 id="extend-title">ต่อวัน</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          เช่าไปแล้ว {used} วัน{maxDays ? ` · สูงสุด ${maxDays}` : ''}
        </span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {attempt && phase !== 'entry' ? (
          <>
            {(phase === 'unsure' || phase === 'remembered') && (
              <div className="alert alert-warn" role="status" style={box}>
                <b>{phase === 'unsure' ? 'ไม่แน่ใจว่าต่อเวลาสำเร็จหรือยัง' : 'ยังไม่รู้ผลการต่อเวลา'}</b>
                <span>
                  {phase === 'unsure'
                    ? 'กด “ตรวจผล” ก่อน · ระบบใช้รหัสคำขอเดิม จะไม่ต่อซ้ำ · เครื่องนี้จำคำขอไว้แม้ออกจากหน้า'
                    : 'เน็ตหลุดตอนกด · เครื่องนี้จำคำขอไว้แม้ออกจากหน้า รีเฟรช หรือปิดแอป · ตรวจผลก่อน จึงจะต่อเวลาใหม่ได้'}
                </span>
              </div>
            )}
            {phase === 'notyet' && (
              <div className="alert alert-warn" role="status" style={box}>
                <b>ระบบยังไม่มีคำขอนี้ · วันคืนยังเป็น {dateTimeText(attempt.dueBefore)}</b>
                <span>เลือกอย่างใดอย่างหนึ่ง · ทั้งสองทางไม่ทำให้ต่อซ้ำ</span>
              </div>
            )}
            {phase === 'other' && (
              <div className="alert alert-warn" role="status" style={box}>
                <b>มีการต่อเวลาจากเครื่องอื่นแล้ว</b>
                <span>
                  {other ? `+${other.days} วัน โดย${other.by} ${timeText(other.createdAt)} · ` : ''}คืนใหม่ {dateTimeText(rental.dueAt)} · คำขอของเครื่องนี้ (+{attempt.days} วัน) ยังไม่ถึงระบบ
                </span>
              </div>
            )}
            <div className={styles.pending}>
              <b>
                +{attempt.days} วัน · จากคืน {dateTimeText(attempt.dueBefore)}
              </b>
              <span className="muted">{when}</span>
            </div>
            {(phase === 'unsure' || phase === 'remembered') && (
              <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void check()}>
                {busy ? <Busy>กำลังตรวจ…</Busy> : 'ตรวจผล'}
              </button>
            )}
            {phase === 'notyet' && (
              <>
                <button type="button" className="btn btn-primary btn-block" disabled={busy || !online} aria-describedby={!online ? 'extend-offline' : undefined} onClick={() => void submit()}>
                  {busy ? <Busy>กำลังบันทึก…</Busy> : `ส่งอีกครั้ง (คำขอเดิม · +${attempt.days} วัน)`}
                </button>
                <button type="button" className="btn btn-block" disabled={busy || !online} onClick={() => void voidAttempt()}>
                  ไม่ต่อแล้ว (ยกเลิกคำขอนี้)
                </button>
              </>
            )}
            {phase === 'other' && (
              <>
                <span style={{ fontSize: 13 }}>ถ้าลูกค้าขอแค่ครั้งเดียว ให้กด “ไม่ต่อเพิ่ม” · ถ้าขอเพิ่มจริง ให้ส่งคำขอนี้</span>
                <button type="button" className="btn btn-primary btn-block" disabled={busy || !online} onClick={() => void voidAttempt()}>
                  ไม่ต่อเพิ่ม (ยกเลิกคำขอนี้)
                </button>
                <button
                  type="button"
                  className="btn btn-block"
                  style={{ whiteSpace: 'normal', height: 'auto', minHeight: 48, textAlign: 'center' }}
                  disabled={busy || !online}
                  aria-describedby={!online ? 'extend-offline' : undefined}
                  onClick={() => void submit()}
                >
                  {`ส่งคำขอนี้ · ต่ออีก ${attempt.days} วัน → คืน ${dateTimeText(newDue)}`}
                </button>
              </>
            )}
            {checked && <span style={{ fontSize: 13 }}>{checked}</span>}
            {offlineNote}
          </>
        ) : max < 1 ? (
          <p className="muted">ครบจำนวนวันเช่าสูงสุดของร้านแล้ว</p>
        ) : (
          <>
            {voidedNote && (
              <div className="alert alert-ok" role="status" style={box}>
                <b>ยกเลิกคำขอต่อเวลาแล้ว</b>
                <span>{voidedNote}</span>
              </div>
            )}
            <Stepper label="จำนวนวันที่ต่อ" value={days} min={1} max={max} unit="วัน" onChange={setDays} />
            <div className={styles.kv}>
              <span className="muted">คืนใหม่</span>
              <b>{dateTimeText(newDue)}</b>
              <span className="muted">เพิ่มในบิล</span>
              <b>{baht(perDay * showDays)}</b>
            </div>
            {offlineNote}
            <button type="button" className="btn btn-primary btn-block" disabled={busy || !online} aria-describedby={!online ? 'extend-offline' : undefined} onClick={() => void submit()}>
              {busy ? <Busy>กำลังบันทึก…</Busy> : `ยืนยันต่อ ${showDays} วัน`}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
