'use client';

import QRCode from 'qrcode';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { messageFor, passwordChecks } from '@/lib/messages';
import styles from '../../login/login.module.css';
import { Busy } from '@/components/busy';

type Stage = { kind: 'loading' } | { kind: 'bad' } | { kind: 'choose' } | { kind: 'pw' } | { kind: 'waiting'; until: string } | { kind: 'ready' } | { kind: 'codes'; codes: string[] } | { kind: 'done_pw' };

/**
 * AUTH-07 · ลิงก์กู้บัญชีจากอีเมล (Q1-B)
 * ลืมรหัสผ่าน → ตั้งใหม่ (2 ชั้นยังเปิด) · มือถือหาย → รอ 72 ชม. → ลิงก์ใหม่ → ตั้งรหัส + 2 ชั้น + รหัสสำรองใหม่
 */
export default function RecoverLinkPage() {
  const { token } = useParams<{ token: string }>();
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [qr, setQr] = useState<{ svg: string; secret: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<{ stage: 'choose' | 'waiting' | 'ready'; username: string; waitUntil: string | null }>(`/v1/auth/recovery/${encodeURIComponent(token)}`)
      .then(({ data }) => {
        setUsername(data.username);
        setStage(data.stage === 'waiting' ? { kind: 'waiting', until: data.waitUntil! } : { kind: data.stage });
      })
      .catch(() => setStage({ kind: 'bad' }));
  }, [token]);

  const checks = passwordChecks(password, confirm, [username], 'ไม่มีชื่อผู้ใช้อยู่ในรหัส');
  const pwOk = checks.every((c) => c.ok);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'link_invalid') setStage({ kind: 'bad' });
      else setErr(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    if (!pwOk) return setErr('รหัสผ่านยังไม่ผ่านเงื่อนไข');
    return run(async () => {
      await api.post(`/v1/auth/recovery/${encodeURIComponent(token)}/password`, { password });
      setStage({ kind: 'done_pw' });
    });
  };
  const startWait = () =>
    run(async () => {
      const { data } = await api.post<{ waitUntil: string }>(`/v1/auth/recovery/${encodeURIComponent(token)}/wait`);
      setStage({ kind: 'waiting', until: data.waitUntil });
    });
  const begin = () =>
    run(async () => {
      const { data } = await api.post<{ secret: string; uri: string }>(`/v1/auth/recovery/${encodeURIComponent(token)}/begin`);
      setQr({ svg: await QRCode.toString(data.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }), secret: data.secret });
    });
  const complete = (e: FormEvent) => {
    e.preventDefault();
    if (!pwOk) return setErr('รหัสผ่านยังไม่ผ่านเงื่อนไข');
    if (!/^\d{6}$/.test(code.trim())) return setErr('ใส่รหัส 6 หลักจากแอป');
    return run(async () => {
      const { data } = await api.post<{ backupCodes: string[] }>(`/v1/auth/recovery/${encodeURIComponent(token)}/complete`, { password, code: code.trim() });
      setStage({ kind: 'codes', codes: data.backupCodes });
    });
  };

  const pwFields = (
    <>
      <div className="field">
        <label htmlFor="rp-pw">รหัสผ่านใหม่</label>
        <input id="rp-pw" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="rp-pw2">ใส่อีกครั้ง</label>
        <input id="rp-pw2" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      <ul className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
        {checks.map((c) => (
          <li key={c.label} style={{ color: c.ok ? 'var(--ok-text)' : undefined }}>
            {c.ok ? '✓ ' : ''}
            {c.label}
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <main className={styles.wrap}>
      <section className={styles.formSide} style={{ flex: '1 1 100%' }}>
        <div className={styles.box}>
          <h1 className={styles.title}>กู้บัญชี{username ? ` · ${username}` : ''}</h1>
          {err && (
            <div className="alert alert-danger" role="alert">
              {err}
            </div>
          )}
          {stage.kind === 'loading' && <div className="skeleton" style={{ height: 120 }} />}
          {stage.kind === 'bad' && (
            <>
              <div className="alert alert-danger" role="alert">
                <span>
                  <b>ลิงก์นี้ใช้ไม่ได้</b> หมดอายุ ถูกใช้ไปแล้ว หรือคำขอถูกยกเลิก
                </span>
              </div>
              <Link className="btn btn-block" href="/recover">
                ขอลิงก์ใหม่
              </Link>
            </>
          )}
          {stage.kind === 'choose' && (
            <>
              <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>ลืมรหัสผ่าน · ยังมีมือถือยืนยันตัวตน หรือรหัสสำรอง</b>
                <span className="muted" style={{ fontSize: 13 }}>
                  ตั้งรหัสใหม่ได้ทันที · เข้าระบบยังต้องใส่รหัส 6 หลักเหมือนเดิม
                </span>
                <button type="button" className="btn btn-primary" onClick={() => setStage({ kind: 'pw' })}>
                  ตั้งรหัสผ่านใหม่
                </button>
              </section>
              <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>มือถือยืนยันตัวตนและรหัสสำรองหายหมด</b>
                <span className="muted" style={{ fontSize: 13 }}>
                  เพื่อกันคนได้อีเมลไปยึดร้าน ต้องรอ 72 ชม. ก่อนตั้งใหม่ · ระหว่างรอแจ้งทุกเครื่องของเจ้าของ และยกเลิกได้
                </span>
                <button type="button" className="btn" disabled={busy} onClick={() => void startWait()}>
                  เริ่มรอ 72 ชม.
                </button>
              </section>
            </>
          )}
          {stage.kind === 'pw' && (
            <form className={`card ${styles.form}`} onSubmit={savePassword}>
              {pwFields}
              <div className="alert alert-info">
                <span>ทุกเครื่องของบัญชีเจ้าของจะออกจากระบบ · ยืนยัน 2 ชั้นยังเปิดอยู่</span>
              </div>
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกรหัสผ่าน'}
              </button>
            </form>
          )}
          {stage.kind === 'done_pw' && (
            <>
              <div className="alert alert-ok" role="status">
                <span>
                  <b>ตั้งรหัสผ่านใหม่แล้ว</b> เข้าระบบด้วยรหัสใหม่ และรหัส 6 หลักจากแอปเดิม
                </span>
              </div>
              <Link className="btn btn-primary btn-block" href="/login">
                ไปหน้าเข้าระบบ
              </Link>
            </>
          )}
          {stage.kind === 'waiting' && (
            <>
              <div className="alert alert-warn" role="status">
                <span>
                  <b>คำขอกู้บัญชีกำลังรอ</b> ตั้งรหัสและ 2 ชั้นใหม่ได้ตั้งแต่ {new Date(stage.until).toLocaleString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <p style={{ margin: 0 }}>เราจะส่งอีเมลอีกครั้งเมื่อครบเวลา พร้อมลิงก์ใหม่ · เปิดลิงก์นี้ซ้ำได้เพื่อดูเวลาที่เหลือ</p>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                ถ้าไม่ใช่คุณที่ขอ: เข้าระบบจากเครื่องที่ยังใช้อยู่แล้วกด “ยกเลิกคำขอ” หรือกดลิงก์ยกเลิกในอีเมล
              </p>
            </>
          )}
          {stage.kind === 'ready' && (
            <form className={`card ${styles.form}`} onSubmit={complete}>
              <b>ตั้งรหัสผ่านใหม่ + ยืนยันตัวตน 2 ชั้นใหม่</b>
              {pwFields}
              {!qr ? (
                <button type="button" className="btn" disabled={busy} onClick={() => void begin()}>
                  สร้าง QR สำหรับแอปยืนยันตัวตน
                </button>
              ) : (
                <>
                  <div style={{ width: 160, height: 160, background: '#fff', borderRadius: 4, padding: 6 }} role="img" aria-label="QR สำหรับแอปยืนยันตัวตน" dangerouslySetInnerHTML={{ __html: qr.svg }} />
                  <details>
                    <summary className="muted" style={{ fontSize: 13 }}>
                      สแกนไม่ได้? พิมพ์รหัสนี้ในแอป
                    </summary>
                    <code style={{ wordBreak: 'break-all' }}>{qr.secret}</code>
                  </details>
                  <div className="field">
                    <label htmlFor="rp-code">รหัส 6 หลักจากแอป</label>
                    <input id="rp-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                  </div>
                </>
              )}
              <div className="alert alert-warn">
                <span>รหัสสำรองเดิม แอปในมือถือเครื่องเก่า และทุกเครื่องของเจ้าของ ใช้ไม่ได้อีก · เครื่องพนักงานไม่ได้รับผล</span>
              </div>
              <button className="btn btn-primary btn-block" disabled={busy || !qr}>
                {busy ? <Busy>กำลังบันทึก…</Busy> : 'เสร็จ · บันทึก'}
              </button>
            </form>
          )}
          {stage.kind === 'codes' && (
            <>
              <div className="alert alert-ok" role="status">
                <span>
                  <b>กู้บัญชีสำเร็จ</b> บันทึกในประวัติของร้านแล้ว (รายการเสี่ยง)
                </span>
              </div>
              <section className="card card-body">
                <b>รหัสสำรองชุดใหม่ · แสดงครั้งเดียว</b>
                <span className="muted" style={{ fontSize: 13 }}>
                  ใช้แทนรหัส 6 หลักเมื่อมือถือหาย · แต่ละชุดใช้ได้ครั้งเดียว · เก็บไว้ในที่ปลอดภัย
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, marginTop: 8, fontFamily: 'ui-monospace, monospace' }}>
                  {stage.codes.map((c) => (
                    <span key={c} style={{ background: 'var(--sunk)', borderRadius: 3, padding: '6px 8px', textAlign: 'center' }}>
                      {c}
                    </span>
                  ))}
                </div>
              </section>
              <Link className="btn btn-primary btn-block" href="/login">
                เก็บแล้ว · ไปเข้าระบบ
              </Link>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
