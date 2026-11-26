'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from '../login/login.module.css';
import { Busy } from '@/components/busy';

/** AUTH-06 · เจ้าของขอลิงก์กู้บัญชีทางอีเมล (Q1-B) · ตอบเหมือนกันเสมอ */
export default function RecoverRequestPage() {
  const [identifier, setIdentifier] = useState('');
  const [state, setState] = useState<'form' | 'sent'>('form');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [contact, setContact] = useState<{ line: string | null; hours: string } | null>(null);
  useEffect(() => {
    api.get<{ line: string | null; hours: string }>('/v1/support/contact').then((r) => setContact(r.data)).catch(() => undefined);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (identifier.trim().length < 3) return setErr('ใส่ชื่อผู้ใช้หรืออีเมลของเจ้าของร้าน');
    setBusy(true);
    setErr(null);
    try {
      await api.post('/v1/auth/recovery', { identifier: identifier.trim() });
      setState('sent');
    } catch (e2) {
      setErr(messageFor(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.wrap}>
      <section className={styles.formSide} style={{ flex: '1 1 100%' }}>
        <div className={styles.box}>
          <Link href="/login/help" style={{ fontSize: 13 }}>
            ‹ เข้าไม่ได้?
          </Link>
          <h1 className={styles.title}>กู้บัญชีเจ้าของร้าน</h1>
          {state === 'form' ? (
            <form className={`card ${styles.form}`} onSubmit={submit}>
              <div className="field">
                <label htmlFor="rc-id">ชื่อผู้ใช้ หรือ อีเมลเจ้าของ</label>
                <input id="rc-id" className="input" autoCapitalize="none" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'rc-err' : undefined} />
                {err && (
                  <span id="rc-err" className="field-error">
                    {err}
                  </span>
                )}
              </div>
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งลิงก์กู้บัญชีไปที่อีเมล'}
              </button>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                พนักงานลืมรหัส: ขอให้เจ้าของร้านส่งลิงก์ตั้งรหัสใหม่ (ไม่ใช่หน้านี้)
              </p>
            </form>
          ) : (
            <div className="alert alert-ok" role="status">
              <span>
                <b>ถ้ามีบัญชีเจ้าของที่ยืนยันอีเมลไว้ เราส่งลิงก์ไปแล้ว</b> ลิงก์ใช้ได้ครั้งเดียว ภายใน 30 นาที · ไม่ได้รับใน 10 นาที? ดูในถังขยะ แล้วลองอีกครั้ง (ขอได้ 3 ครั้งต่อชั่วโมง)
              </span>
            </div>
          )}
          <div className="card card-body" style={{ fontSize: 13 }}>
            <b>ไม่ได้ยืนยันอีเมลไว้?</b>
            <span className="muted">
              กู้เองในแอปไม่ได้ · ติดต่อทีมผู้ให้บริการทาง LINE {contact?.line ?? '(ยังไม่ได้ตั้ง LINE ID)'} · {contact?.hours ?? '08:30–20:00'} · เตรียมชื่อย่อร้านและชื่อผู้ใช้เจ้าของ
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
