'use client';

import { useEffect, useState } from 'react';
import { Stepper } from '@/components/ui';
import { api, isUncertainOutcome, type Rental } from '@/lib/api';
import { baht, dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './rental.module.css';

/** การกดต่อเวลาหนึ่งรอบ · requestId สร้างครั้งเดียว ใช้ซ้ำจนรู้ผลแน่นอน (ส่งซ้ำแล้วระบบไม่ต่อซ้ำ · FIX-DAY-05a) */
interface Attempt {
  requestId: string;
  days: number;
  dueBefore: string;
}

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
export function ExtendCard({ rental, maxDays, onDone, onError }: { rental: Rental; maxDays: number | null; onDone: (r: Rental, days: number) => void; onError: (t: string) => void }) {
  const [days, setDays] = useState(1);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const online = useOnline();
  const used = Math.round((new Date(rental.dueAt).getTime() - new Date(rental.startAt).getTime()) / 86_400_000);
  const max = Math.max(0, (maxDays ?? 60) - used);
  const showDays = attempt?.days ?? days;
  const newDue = new Date(new Date(attempt?.dueBefore ?? rental.dueAt).getTime() + showDays * 86_400_000).toISOString();
  const perDay = rental.items.reduce((s, i) => s + i.pricePerDay * i.quantity, 0);

  function finish(next: Rental, d: number) {
    setAttempt(null);
    setChecked(null);
    setDays(1);
    onDone(next, d);
  }

  async function submit() {
    const a = attempt ?? { requestId: crypto.randomUUID(), days, dueBefore: rental.dueAt };
    setAttempt(a);
    setBusy(true);
    setChecked(null);
    try {
      const { data } = await api.post<Rental>(`/v1/rentals/${rental.id}/extend`, { days: a.days, requestId: a.requestId });
      finish(data, a.days);
    } catch (e) {
      // ไม่รู้ผล (เน็ตขาดกลางทาง/คำตอบไม่ครบ/server ล้ม) = เก็บรหัสเดิมไว้ · ถูกปฏิเสธแน่นอน = เริ่มรอบใหม่ได้
      if (!isUncertainOutcome(e)) {
        setAttempt(null);
        onError(messageFor(e));
      }
    } finally {
      setBusy(false);
    }
  }

  /** โหลดสัญญาใหม่ · วันคืนเลื่อนจากก่อนกดแล้ว = ต่อสำเร็จ */
  async function check() {
    if (!attempt) return;
    setBusy(true);
    try {
      const { data } = await api.get<Rental>(`/v1/rentals/${rental.id}`);
      if (new Date(data.dueAt).getTime() !== new Date(attempt.dueBefore).getTime()) finish(data, attempt.days);
      else setChecked(`ผลตรวจ: วันคืนยังเป็น ${dateTimeText(data.dueAt)} = ยังไม่ต่อ · กดต่อเวลาอีกครั้งได้ (ใช้รหัสคำขอเดิม)`);
    } catch (e) {
      setChecked(`ตรวจผลไม่ได้: ${messageFor(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="extend-title">
      <div className="card-head">
        <h2 id="extend-title">ต่อวัน</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          เช่าไปแล้ว {used} วัน{maxDays ? ` · สูงสุด ${maxDays}` : ''}
        </span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {max < 1 && !attempt ? (
          <p className="muted">ครบจำนวนวันเช่าสูงสุดของร้านแล้ว</p>
        ) : (
          <>
            {attempt ? (
              <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                <b>ไม่แน่ใจว่าต่อเวลาสำเร็จหรือยัง</b>
                <span>กด “ตรวจผล” · ถ้ากดต่อเวลาใหม่ ระบบใช้รหัสคำขอเดิม จะไม่ต่อซ้ำ {attempt.days * 2} วัน</span>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void check()}>
                  ตรวจผล
                </button>
                {checked && <span style={{ fontSize: 13 }}>{checked}</span>}
              </div>
            ) : (
              <Stepper label="จำนวนวันที่ต่อ" value={days} min={1} max={max} unit="วัน" onChange={setDays} />
            )}
            <div className={styles.kv}>
              <span className="muted">คืนใหม่</span>
              <b>{dateTimeText(newDue)}</b>
              <span className="muted">เพิ่มในบิล</span>
              <b>{baht(perDay * showDays)}</b>
            </div>
            {!online && (
              <span id="extend-offline" className="muted" role="status" style={{ fontSize: 13 }}>
                ต่อเวลาและยกเลิกต้องต่ออินเทอร์เน็ต · สองอย่างนี้เก็บรอส่งไม่ได้ เพราะเกี่ยวกับค่าบริการและการจอง · ปล่อยรถ รับคืน และรับเงิน ยังทำได้ตอนไม่มีเน็ต
              </span>
            )}
            <button type="button" className="btn btn-primary btn-block" disabled={busy || !online} aria-describedby={!online ? 'extend-offline' : undefined} onClick={() => void submit()}>
              {busy ? 'กำลังบันทึก…' : `ยืนยันต่อ ${showDays} วัน`}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
