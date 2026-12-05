'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type LoginResponse } from '@/lib/api';
import { messageFor, ROLE_LABEL } from '@/lib/messages';
import { readLocal, REMEMBERED_USERNAME, resetIdleLock, writeLocal } from '@/lib/storage';
import { safeNext } from '@/lib/safe-next';
import styles from './login.module.css';
import { Busy } from '@/components/busy';

type Step =
  | { kind: 'form' }
  | { kind: 'choose_org'; orgs: Extract<LoginResponse, { status: 'choose_org' }>['orgs'] }
  | { kind: 'pending'; approvalCode: string; expiresAt: number }
  | { kind: 'totp' };

const POLL_MS = 3000;

/** หน้าเข้าระบบ (mock 1.01 / 1.W0) · ไม่มีรายชื่อพนักงานให้เลือก */
export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const passwordRef = useRef<HTMLInputElement>(null);

  // ชื่อที่จำไว้ในเครื่องนี้ → แสดงเป็นการ์ดชื่อ + ช่องรหัสผ่านช่องเดียว (mock login-soft)
  const [remembered, setRemembered] = useState<string | null>(null);
  useEffect(() => {
    const saved = readLocal(REMEMBERED_USERNAME);
    if (saved) {
      setIdentifier(saved);
      setRemembered(saved);
      passwordRef.current?.focus();
    }
  }, []);

  function done() {
    writeLocal(REMEMBERED_USERNAME, remember ? identifier.trim() : null);
    // ล็อกจอที่จำไว้จาก session ก่อน ไม่เกี่ยวกับการเข้าระบบครั้งนี้ (เดิมเข้าแล้วล็อกทันทีและหลุดอีกรอบ)
    resetIdleLock();
    router.replace(safeNext(new URLSearchParams(window.location.search).get('next')));
  }

  function handle(r: LoginResponse) {
    if (r.status === 'ok') return done();
    if (r.status === 'choose_org') return setStep({ kind: 'choose_org', orgs: r.orgs });
    if (r.status === 'device_pending') {
      return setStep({ kind: 'pending', approvalCode: r.approvalCode, expiresAt: Date.now() + r.expiresInSeconds * 1000 });
    }
    if (r.status === 'totp_required') return setStep({ kind: 'totp' });
    setStep({ kind: 'form' });
    setError('คำขอหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง');
  }

  async function submit(e: FormEvent, orgId?: string) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<LoginResponse>('/v1/auth/login', {
        identifier: identifier.trim(),
        password,
        ...(orgId ? { orgId } : {}),
        ...(deviceName.trim() ? { deviceName: deviceName.trim() } : {}),
      });
      handle(data);
    } catch (err) {
      setStep({ kind: 'form' });
      setError(messageFor(err));
      if (err instanceof ApiError && err.code === 'invalid_credentials') setPassword('');
    } finally {
      setBusy(false);
    }
  }

  // รอเจ้าของอนุมัติ: ถามซ้ำทุก 3 วินาที อนุมัติแล้วเข้าระบบเอง
  useEffect(() => {
    if (step.kind !== 'pending') return;
    const t = setInterval(async () => {
      setNow(Date.now());
      try {
        const { data } = await api.get<LoginResponse>('/v1/auth/pending');
        if (data.status !== 'device_pending') handle(data);
      } catch (err) {
        setStep({ kind: 'form' });
        setError(messageFor(err));
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [step.kind]);

  const showWho = !!remembered && remembered === identifier && step.kind === 'form';

  return (
    <main className={styles.wrap}>
      <BrandPanel />

      <section className={styles.formSide}>
        <p className={styles.topLink}>
          ยังไม่มีร้าน?{' '}
          <Link href="/signup" className={styles.pill}>
            สมัครร้านใหม่
          </Link>
        </p>
        <div className={styles.box}>
          {step.kind === 'pending' ? (
            <PendingDevice code={step.approvalCode} secondsLeft={Math.max(0, Math.round((step.expiresAt - now) / 1000))} onCancel={() => setStep({ kind: 'form' })} />
          ) : step.kind === 'totp' ? (
            <TotpStep
              username={identifier.trim()}
              onDone={handle}
              onBack={(msg) => {
                setStep({ kind: 'form' });
                setPassword('');
                setError(msg ?? null);
              }}
            />
          ) : (
            <>
              <div className={styles.head}>
                <span className={styles.hello}>{showWho ? 'ยินดีต้อนรับกลับ' : 'ยินดีต้อนรับ'}</span>
                <h1 className={styles.title}>เข้าสู่ระบบร้าน</h1>
                {!showWho && <p className={styles.sub}>ใช้ชื่อผู้ใช้หรือเบอร์โทรที่ร้านลงทะเบียนให้</p>}
              </div>

              {error && (
                <div className={`alert alert-danger shake ${styles.alert}`} role="alert">
                  {error}
                </div>
              )}

              {step.kind === 'choose_org' ? (
                <div className={styles.orgList} role="group" aria-label="เลือกร้าน">
                  <p className="muted">บัญชีนี้อยู่หลายร้าน เลือกร้านที่จะทำงาน</p>
                  {step.orgs.map((o) => (
                    <button key={o.orgId} type="button" className="btn btn-block" disabled={busy} onClick={(e) => submit(e, o.orgId)}>
                      <span style={{ flex: 1, textAlign: 'left' }}>{o.name}</span>
                      <span className="badge badge-neutral">{ROLE_LABEL[o.role]}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <form className={styles.form} onSubmit={(e) => submit(e)}>
                  {showWho ? (
                    // เครื่องที่จำชื่อไว้: เหลือช่องรหัสผ่านช่องเดียว · "ไม่ใช่ฉัน" = กลับไปกรอกชื่อ (ไม่มีรายชื่อพนักงานให้เลือก)
                    <div className={styles.who}>
                      <span className={styles.whoAv} aria-hidden="true">
                        {identifier.slice(0, 2).toUpperCase()}
                      </span>
                      <span className={styles.whoName}>
                        <b>{identifier}</b>
                        <span>จำชื่อไว้ในเครื่องนี้</span>
                      </span>
                      <button
                        type="button"
                        className={styles.whoSwitch}
                        onClick={() => {
                          setRemembered(null);
                          setIdentifier('');
                          setPassword('');
                          setError(null);
                          requestAnimationFrame(() => document.getElementById('login-id')?.focus());
                        }}
                      >
                        ไม่ใช่ฉัน
                      </button>
                      {/* ให้ตัวจัดการรหัสผ่านจับคู่บัญชีได้ (ไม่มีช่องชื่อให้เห็น) */}
                      <input type="text" className="sr-only" name="username" autoComplete="username" value={identifier} readOnly tabIndex={-1} aria-hidden="true" />
                    </div>
                  ) : (
                    <label className="field">
                      ชื่อผู้ใช้ หรือ เบอร์โทร
                      <span className={styles.inWrap}>
                        <Icon d={I.user} />
                        <input
                          id="login-id"
                          className="input"
                          name="username"
                          autoComplete="username"
                          autoCapitalize="none"
                          placeholder="เช่น nok.front หรือ 081…"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                        />
                      </span>
                    </label>
                  )}
                  <div className="field">
                    <span className={styles.labelRow}>
                      <label htmlFor="login-pw">รหัสผ่าน</label>
                      {/* ทุกขั้นของการเข้าระบบมีทางไปหน้า "เข้าไม่ได้?" (FIX-AUTH-01) */}
                      <Link href="/login/help">เข้าไม่ได้? ลืมรหัส</Link>
                    </span>
                    <span className={styles.inWrap}>
                      <Icon d={I.lock} />
                      <input
                        id="login-pw"
                        ref={passwordRef}
                        className="input"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        aria-invalid={error ? true : undefined}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button type="button" className={styles.pwToggle} onClick={() => setShowPassword((v) => !v)}>
                        {showPassword ? 'ซ่อน' : 'แสดง'}
                      </button>
                    </span>
                  </div>
                  <div className={styles.opts}>
                    <label className="check">
                      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                      จำชื่อผู้ใช้ในเครื่องนี้ <span className="muted">(ไม่จำรหัสผ่าน)</span>
                    </label>
                    <details className={styles.more}>
                      <summary>ตั้งชื่อเครื่องนี้</summary>
                      <input
                        className="input"
                        placeholder="เช่น iPad หน้าร้าน, มือถือ Nok"
                        maxLength={60}
                        value={deviceName}
                        onChange={(e) => setDeviceName(e.target.value)}
                        aria-label="ชื่อเครื่อง"
                      />
                    </details>
                  </div>
                  <button className={`btn btn-primary btn-block ${styles.cta}`} disabled={busy}>
                    {busy ? <Busy>กำลังตรวจสอบ…</Busy> : 'เข้าสู่ระบบ'}
                    {!busy && <Icon d={I.arrow} />}
                  </button>
                  <p className={styles.note}>
                    <Icon d={I.info} />
                    <span>เครื่องใหม่ของพนักงานต้องให้เจ้าของอนุมัติก่อน · เจ้าของเข้าจากเครื่องใหม่จะถามรหัส 6 หลักต่อ</span>
                  </p>
                </form>
              )}
              {step.kind === 'choose_org' && <HelpLink />}
            </>
          )}
        </div>
      </section>
    </main>
  );
}

/** ลิงก์ "เข้าไม่ได้?" ของขั้นที่ไม่มีช่องรหัสผ่าน (เลือกร้าน · รออนุมัติ · รหัส 6 หลัก) */
function HelpLink() {
  return (
    <p className={styles.help}>
      <Link href="/login/help">เข้าไม่ได้? ลืมรหัส / เปลี่ยนมือถือ</Link>
    </p>
  );
}

const I = {
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a1 1 0 0 1 1-1z',
  arrow: 'M5 12h13M13 6l6 6-6 6',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  bike: 'M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 16h5l2-6h-4M14 10l-2-3H9',
  device: 'M9 3h6a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM11 17h2',
  key: 'M8 18a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM11 11l8-8M16 6l3 3',
};

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** แผงกรมท่าซ้าย (mock login-soft ชุดสี 2): บอกว่าระบบทำอะไร ด้วยกระดานรถตัวอย่าง (ภาพประกอบ ไม่ใช่ข้อมูลร้านจริง) · มือถือย่อเหลือแถบหัว */
const SAMPLE: Array<[string, 'out' | 'free' | 'late' | 'fix', string]> = [
  ['C-01', 'out', 'ออก'],
  ['C-02', 'free', 'ว่าง'],
  ['C-03', 'out', 'ออก'],
  ['C-04', 'late', 'เลย 1 ชม.'],
  ['C-05', 'free', 'ว่าง'],
  ['C-06', 'out', 'ออก'],
  ['C-07', 'out', 'คืน 17:00'],
  ['C-08', 'free', 'ว่าง'],
  ['C-09', 'fix', 'ซ่อม'],
  ['A-01', 'out', 'ออก'],
  ['A-02', 'free', 'ว่าง'],
  ['A-03', 'out', 'ออก'],
];
function BrandPanel() {
  return (
    <section className={styles.brand} aria-label="ระบบหลังร้าน">
      <svg className={styles.dots} aria-hidden="true">
        <defs>
          <pattern id="login-dots" width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="rgb(255 255 255 / 0.1)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#login-dots)" />
      </svg>
      <div className={styles.logo}>
        <span className="sun" aria-hidden="true" />
        ระบบหลังร้าน
      </div>
      <div className={styles.pitchBox}>
        <p className={styles.eyebrow}>ร้านเช่ารถและอุปกรณ์</p>
        <h2 className={styles.pitch}>
          ทุกคัน ทุกสัญญา{' '}
          <br />
          <em>ตรงกันทุกเครื่อง</em>
        </h2>
      </div>
      <div className={styles.showcase} aria-hidden="true">
        <div className={styles.board}>
          {SAMPLE.map(([code, st, label]) => (
            <span key={code} className={styles.tile} data-s={st}>
              <b>{code}</b>
              {label}
            </span>
          ))}
        </div>
        <span className={`${styles.float} ${styles.floatA}`}>
          <span className={styles.floatIc}>
            <Icon d={I.bike} size={16} />
          </span>
          <span>
            <b>ออกอยู่ 7 คัน</b>
            คืนวันนี้ 3 · เลยกำหนด 1
          </span>
        </span>
        <span className={`${styles.float} ${styles.floatB}`}>
          <span className={styles.floatIc}>
            <Icon d={I.check} size={16} />
          </span>
          <span>
            <b>ปล่อยรถแล้ว</b>
            09:41 · C-07 · ถ่ายรูปครบ 4 ด้าน
          </span>
        </span>
      </div>
      <ul className={styles.trust}>
        <li>
          <Icon d={I.device} size={14} />
          เข้าได้เฉพาะเครื่องที่อนุมัติ
        </li>
        <li>
          <Icon d={I.key} size={14} />
          ทุกคนใช้บัญชีของตัวเอง
        </li>
        <li>
          <Icon d={I.lock} size={14} />
          ไม่แตะนานจะล็อกเอง
        </li>
      </ul>
    </section>
  );
}

function PendingDevice({ code, secondsLeft, onCancel }: { code: string; secondsLeft: number; onCancel: () => void }) {
  const m = Math.floor(secondsLeft / 60);
  const s = String(secondsLeft % 60).padStart(2, '0');
  return (
    <>
      <div className={styles.head}>
        <span className={styles.hello}>รหัสผ่านถูกต้อง</span>
        <h1 className={styles.title}>รอเจ้าของร้านอนุมัติเครื่องนี้</h1>
        <p className={styles.sub}>เครื่องนี้ยังไม่เคยใช้กับร้านนี้</p>
      </div>
      <section className={styles.codeBox} aria-live="polite">
        <span className={styles.codeLabel}>รหัสเครื่อง</span>
        <span className={styles.code}>{code}</span>
      </section>
      <ol className={styles.steps}>
        <li>
          <b>1</b>บอกรหัสนี้กับเจ้าของร้าน
        </li>
        <li>
          <b>2</b>เจ้าของเปิดหน้า “พนักงานและเครื่อง” แล้วพิมพ์รหัสนี้เพื่ออนุมัติ
        </li>
        <li>
          <b>3</b>อนุมัติแล้วหน้านี้จะเข้าระบบให้เอง ไม่ต้องกดอะไร
        </li>
      </ol>
      <p className={styles.wait} role="status">
        <i aria-hidden="true" />
        กำลังรอ · คำขอหมดอายุใน {m}:{s} นาที
      </p>
      <button type="button" className="btn btn-block" onClick={onCancel}>
        ยกเลิก
      </button>
      <HelpLink />
    </>
  );
}

/** เจ้าของร้านเข้าจากเครื่องใหม่: ใส่รหัส 6 หลักจากแอป หรือรหัสสำรอง (mock 7.01) */
function TotpStep({ username, onDone, onBack }: { username: string; onDone: (r: LoginResponse) => void; onBack: (msg?: string) => void }) {
  const [useBackup, setUseBackup] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // ใส่ครบ 6 หลัก = ส่งเอง (mock login-soft) · ผิดแล้วช่องว่างให้ใส่ใหม่
  useEffect(() => {
    if (!useBackup && value.length === 6 && !busy) formRef.current?.requestSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, useBackup]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = useBackup ? { backupCode: value.trim() } : { code: value.replace(/\s/g, '') };
      const { data } = await api.post<LoginResponse>('/v1/auth/login/totp', body);
      onDone(data);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'totp_expired') return onBack(messageFor(err));
      setError(messageFor(err));
      setValue('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={styles.head}>
        <span className={styles.hello}>เครื่องใหม่ · {username}</span>
        <h1 className={styles.title}>ยืนยันว่าเป็นคุณ</h1>
        <p className={styles.sub}>{useBackup ? 'ใส่รหัสสำรองที่เก็บไว้ (ใช้ได้รหัสละครั้ง)' : 'เปิดแอปยืนยันตัวตนในมือถือ แล้วใส่รหัส 6 หลัก'}</p>
      </div>
      {error && (
        <div className={`alert alert-danger shake ${styles.alert}`} role="alert">
          {error}
        </div>
      )}
      <form ref={formRef} className={styles.form} onSubmit={submit}>
        {useBackup ? (
          <label className="field">
            รหัสสำรอง (ใช้ได้รหัสละครั้ง)
            <input className="input" autoCapitalize="characters" autoComplete="off" placeholder="XXXX-XXXX" maxLength={12} required value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        ) : (
          <label className="field">
            รหัส 6 หลักจากแอปยืนยันตัวตน
            {/* ช่องจริงช่องเดียว (วาง/เติมรหัสอัตโนมัติได้) วางทับกล่อง 6 ช่องที่แสดงตัวเลข · ครบ 6 หลักส่งเอง */}
            <span className={styles.otp}>
              {Array.from({ length: 6 }, (_, k) => (
                <span key={k} className={styles.otpBox} data-on={k === Math.min(value.length, 5) || undefined} aria-hidden="true">
                  {value[k] ?? ''}
                </span>
              ))}
              <input
                className={styles.otpInput}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                // ไม่จำกัดความยาวที่ช่อง: วาง "123 456" ได้ (ตัดเหลือตัวเลข 6 ตัวตอนพิมพ์)
                maxLength={12}
                required
                autoFocus
                aria-invalid={error ? true : undefined}
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </span>
          </label>
        )}
        <button className={`btn btn-primary btn-block ${styles.cta}`} disabled={busy}>
          {busy ? <Busy>กำลังตรวจสอบ…</Busy> : 'ยืนยัน'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={() => {
            setUseBackup((v) => !v);
            setValue('');
            setError(null);
          }}
        >
          {useBackup ? 'ใช้รหัส 6 หลักจากแอปแทน' : 'มือถือไม่อยู่? ใช้รหัสสำรองแทน'}
        </button>
      </form>
      <p className={styles.note}>
        <Icon d={I.check} />
        <span>ยืนยันแล้วเครื่องนี้จะถูกจำไว้ ครั้งหน้าไม่ต้องใส่อีก · ใส่ผิด 5 ครั้ง ระบบพักไว้ 15 นาที และบันทึกในประวัติการใช้งาน</span>
      </p>
      <button type="button" className="btn btn-block" onClick={() => onBack()}>
        กลับไปหน้าเข้าระบบ
      </button>
      <HelpLink />
    </>
  );
}
