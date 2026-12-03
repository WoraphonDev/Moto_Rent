'use client';

/**
 * เปิดยืนยันตัวตน 2 ชั้นทีละขั้น (mock ฐ–ฒ อนุมัติ 4 ธ.ค. 2569)
 * 1 เพิ่มร้านเข้าแอป: มือถือ = ปุ่ม "เปิดในแอปยืนยันตัวตน" (otpauth://) · คอม = QR ใหญ่ · สำรอง: สแกนจากอีกเครื่อง / คัดลอกรหัสตั้งค่า
 * 2 รหัส 6 ช่อง ครบแล้วตรวจทันที · 3 รหัสสำรอง (คัดลอก / บันทึกเป็นไฟล์ / พิมพ์) ติ๊กเก็บแล้วก่อนเสร็จ
 * กติกาความปลอดภัยเดิมทั้งหมด (API setup / enable เดิม · ผิด 5 ครั้งพัก 15 นาทีที่เซิร์ฟเวอร์)
 */
import Link from 'next/link';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { onlyDigits } from '@rental/core';
import { Busy } from '@/components/busy';
import { SetupProgress, useSetupProgress } from '@/components/setup-progress';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from './totp-setup.module.css';

type Step = 1 | 2 | 3;

const narrow = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;
const ios = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

const APPS = [
  { name: 'Google Authenticator', ios: 'https://apps.apple.com/app/google-authenticator/id388497605', android: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2' },
  { name: 'Microsoft Authenticator', ios: 'https://apps.apple.com/app/microsoft-authenticator/id983156458', android: 'https://play.google.com/store/apps/details?id=com.azure.authenticator' },
];

export function TotpSetup({ onEnabled, onClose }: { onEnabled: () => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>(1);
  const [dir, setDir] = useState<'in' | 'back'>('in');
  const [setup, setSetup] = useState<{ secret: string; uri: string; svg: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const go = (s: Step) => {
    setDir(s > step ? 'in' : 'back');
    setStep(s);
  };

  const begin = async () => {
    setError(null);
    try {
      const { data } = await api.post<{ secret: string; uri: string }>('/v1/auth/2fa/setup');
      const svg = await QRCode.toString(data.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      setSetup({ ...data, svg });
    } catch (e) {
      setError(messageFor(e));
    }
  };
  useEffect(() => {
    void begin();
  }, []);

  return (
    <div className={`dialog-body ${styles.wrap}`}>
      <div className={styles.progressRow}>
        <span className={styles.dots} role="img" aria-label={`ขั้น ${step} จาก 3`}>
          {[1, 2, 3].map((n) => (
            <i key={n} data-on={n <= step || undefined} />
          ))}
        </span>
        <span className="muted">
          ขั้น {step} จาก 3{step === 1 ? ' · ราว 2 นาที' : ''}
        </span>
      </div>

      <div key={step} className={styles.step} data-dir={dir}>
        {step === 1 && <Install setup={setup} error={error} onRetry={() => void begin()} onNext={() => go(2)} />}
        {step === 2 && (
          <Verify
            onBack={() => go(1)}
            onOk={(c) => {
              setCodes(c);
              onEnabled();
              setTick((t) => t + 1);
              go(3);
            }}
          />
        )}
        {step === 3 && codes && <Backup codes={codes} tick={tick} onClose={onClose} />}
      </div>
    </div>
  );
}

function Install({ setup, error, onRetry, onNext }: { setup: { secret: string; uri: string; svg: string } | null; error: string | null; onRetry: () => void; onNext: () => void }) {
  const phone = narrow();
  const [showQr, setShowQr] = useState(!phone);
  const [copied, setCopied] = useState(false);
  const store = ios() ? 'ios' : 'android';
  const secret = setup?.secret.replace(/(.{4})/g, '$1 ').trim() ?? '';
  return (
    <>
      <div className={styles.intro}>
        <h3>{phone ? 'เพิ่มร้านเข้าแอปยืนยันตัวตน' : 'สแกน QR ด้วยแอปยืนยันตัวตนในมือถือ'}</h3>
        <p className="muted">รหัสผ่านหลุด คนอื่นก็เข้าไม่ได้ ต้องมีรหัส 6 หลักจากมือถือคุณด้วย · ต้องเปิดก่อนเชิญพนักงาน</p>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert" style={{ alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}>{error}</span>
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            ลองใหม่
          </button>
        </div>
      )}
      {!setup && !error && (
        <p className="muted">
          <Busy>กำลังเตรียม…</Busy>
        </p>
      )}
      {setup && (
        <>
          {phone && (
            <>
              <a className={`btn btn-primary ${styles.open}`} href={setup.uri}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="6" y="2" width="12" height="20" rx="2" />
                  <path d="M10 12l2 2 4-4" />
                </svg>
                เปิดในแอปยืนยันตัวตน
              </a>
              <span className={`muted ${styles.center}`}>แอปเปิดแล้วกด “บันทึก/เพิ่มบัญชี” แล้วกลับมาที่นี่</span>
            </>
          )}
          {showQr && (
            <div className={styles.qrRow}>
              <div className={styles.qr} role="img" aria-label="QR สำหรับสแกนด้วยแอปยืนยันตัวตน" dangerouslySetInnerHTML={{ __html: setup.svg }} />
              {!phone && <span className="muted">ใช้ Google Authenticator, Microsoft Authenticator หรือ 1Password ก็ได้ (ฟรี)</span>}
            </div>
          )}
          <section className={styles.apps} aria-labelledby="tfa-apps">
            <h4 id="tfa-apps">ยังไม่มีแอป (ฟรี)</h4>
            {APPS.map((a) => (
              <a key={a.name} className={styles.app} href={a[store]} target="_blank" rel="noopener noreferrer">
                <span>{a.name}</span>
                <b>โหลด</b>
              </a>
            ))}
          </section>
          <section className={styles.other} aria-label="ทางอื่น">
            {phone && <h4>ทางอื่น</h4>}
            <div className={styles.otherBtns}>
              {phone && (
                <button type="button" className="btn" onClick={() => setShowQr((v) => !v)} aria-expanded={showQr}>
                  ⌗ {showQr ? 'ซ่อน QR' : 'สแกน QR จากอีกเครื่อง'}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(setup.secret);
                  setCopied(true);
                }}
              >
                {copied ? 'คัดลอกแล้ว ✓' : 'คัดลอกรหัสตั้งค่า'}
              </button>
            </div>
            <code className={styles.secret} aria-label="รหัสตั้งค่า">
              {secret}
            </code>
          </section>
        </>
      )}
      <div className={styles.foot}>
        <button type="button" className="btn btn-primary" disabled={!setup} onClick={onNext}>
          {phone ? 'เพิ่มในแอปแล้ว · ต่อไป ›' : 'สแกนแล้ว · ต่อไป ›'}
        </button>
      </div>
    </>
  );
}

/** รหัส 6 หลัก: ช่องเดียว (โปรแกรมอ่านจอ/วางรหัส/เติมอัตโนมัติจาก SMS-OTP ทำงานปกติ) แสดงเป็น 6 กล่อง · ครบ 6 ตัวส่งเอง */
function Verify({ onBack, onOk }: { onBack: () => void; onOk: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);

  async function check(value: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<{ backupCodes: string[] }>('/v1/auth/2fa/enable', { code: value });
      onOk(data.backupCodes);
    } catch (e) {
      setError(messageFor(e));
      setCode('');
      setShake((s) => s + 1);
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={`${styles.intro} ${styles.center}`}>
        <h3>ใส่รหัส 6 หลักจากแอป</h3>
        <p className="muted">เปิดแอปยืนยันตัวตน ดูรหัสของร้าน · รหัสเปลี่ยนทุก 30 วินาที</p>
      </div>
      <label className={styles.otp} data-bad={error ? true : undefined}>
        <span className="sr-only">รหัส 6 หลักจากแอป</span>
        <input
          ref={input}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby="tfa-otp-help"
          onChange={(e) => {
            const v = onlyDigits(e.target.value).slice(0, 6);
            setCode(v);
            if (v.length === 6) void check(v);
          }}
        />
        {/* สั่นเฉพาะกล่อง (key ใหม่ = เล่นซ้ำ) · ช่องกรอกจริงไม่ถูกสร้างใหม่ โฟกัสไม่หาย */}
        <span key={shake} className={styles.boxes} data-shake={shake > 0 || undefined} aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={styles.box} data-cur={i === code.length || undefined}>
              {code[i] ?? ''}
            </span>
          ))}
        </span>
      </label>
      {error ? (
        <p id="tfa-otp-help" className={styles.bad} role="alert">
          {error} · ดูรหัสล่าสุดในแอปแล้วลองใหม่ (ผิด 5 ครั้งพัก 15 นาที)
        </p>
      ) : (
        <p id="tfa-otp-help" className={`muted ${styles.center}`}>
          {busy ? <Busy>กำลังตรวจ…</Busy> : 'ครบ 6 ตัวระบบตรวจให้ทันที · วางรหัสที่คัดลอกจากแอปได้'}
        </p>
      )}
      <div className={styles.foot}>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          ‹ ย้อน
        </button>
      </div>
    </>
  );
}

function Backup({ codes, tick, onClose }: { codes: string[]; tick: number; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const progress = useSetupProgress(tick, saved);
  const next = progress?.next;
  // ขั้นต่อไปอยู่หน้าเดียวกัน (เชิญพนักงาน = หน้านี้) → แค่ปิด popup · หน้าอื่น → ลิงก์ไป
  const samePage = typeof window !== 'undefined' && !!next?.href && window.location.pathname.startsWith(next.href.split('?')[0]!);
  const link = saved && next?.href && next.key !== 'totp' && !samePage ? next : null;
  const file = () => {
    const blob = new Blob([`รหัสสำรอง ยืนยันตัวตน 2 ชั้น (ใช้ได้รหัสละครั้ง)\n\n${codes.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'backup-codes.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <>
      <div className={styles.intro}>
        <h3>เก็บรหัสสำรองไว้ {codes.length} ชุด</h3>
        <p className="muted">
          ใช้แทนรหัส 6 หลักเมื่อมือถือหายหรือเปลี่ยนเครื่อง · ชุดละครั้งเดียว · <b>แสดงครั้งเดียว</b>
        </p>
      </div>
      <div className={styles.codes}>
        {codes.map((c) => (
          <code key={c}>{c}</code>
        ))}
      </div>
      <div className={styles.otherBtns}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void navigator.clipboard?.writeText(codes.join('\n'));
            setCopied(true);
          }}
        >
          {copied ? 'คัดลอกแล้ว ✓' : 'คัดลอก'}
        </button>
        <button type="button" className="btn" onClick={file}>
          บันทึกเป็นไฟล์
        </button>
        <button type="button" className="btn" onClick={() => window.print()}>
          พิมพ์
        </button>
      </div>
      <div className={styles.where}>
        <b>เก็บที่ไหนดี</b> · จดลงสมุดเก็บในตู้เซฟร้าน หรือแอปเก็บรหัสผ่าน · <b>อย่า</b>เก็บไว้ในมือถือเครื่องเดียวกับแอปยืนยันตัวตน และอย่าส่งให้ใคร
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        เก็บไว้ในที่ปลอดภัยแล้ว
      </label>
      {saved && (
        <>
          <div className={styles.done} role="status">
            <span className={styles.tick} aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12l5 5 9-10" />
              </svg>
            </span>
            <span>
              <b>เปิด 2 ชั้นแล้ว</b>
              <br />
              เข้าจากเครื่องใหม่ เชิญพนักงาน อนุมัติเครื่อง จะถามรหัส 6 หลัก
            </span>
          </div>
          {progress && <SetupProgress data={progress} />}
        </>
      )}
      <div className={styles.foot}>
        {link && (
          <Link className="btn btn-primary" href={link.href!}>
            ไปขั้นต่อไป: {link.title}
          </Link>
        )}
        <button type="button" className={`btn ${link ? 'btn-ghost' : 'btn-primary'}`} disabled={!saved} onClick={onClose}>
          {saved && next?.key === 'staff' ? 'เสร็จ · ไปเชิญพนักงานด้านล่าง' : 'เสร็จ'}
        </button>
      </div>
    </>
  );
}
