'use client';

/**
 * เปิดยืนยันตัวตน 2 ชั้นทีละขั้น (mock ฐ–ฒ อนุมัติ 4 ธ.ค. 2569)
 * 1 เพิ่มร้านเข้าแอป: มือถือ = ปุ่ม "เปิดในแอปยืนยันตัวตน" (otpauth://) · คอม = QR ใหญ่ · สำรอง: สแกนจากอีกเครื่อง / คัดลอกรหัสตั้งค่า
 * 2 รหัส 6 ช่อง ครบแล้วตรวจทันที · 3 รหัสสำรอง (คัดลอก / บันทึกเป็นไฟล์ / พิมพ์) ติ๊กเก็บแล้วก่อนเสร็จ
 * กติกาความปลอดภัยเดิมทั้งหมด (API setup / enable เดิม · ผิด 5 ครั้งพัก 15 นาทีที่เซิร์ฟเวอร์)
 * รหัสสำรองและรหัสตั้งค่าเก็บที่การ์ด (ผู้เรียก) ไม่ใช่ในตัวนี้: ปิด popup เผลอ ๆ รหัสไม่หาย · เปิดใหม่ไม่ขอรหัสตั้งค่าใหม่
 */
import Link from 'next/link';
import QRCode from 'qrcode';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { onlyDigits } from '@rental/core';
import { Busy } from '@/components/busy';
import { SetupProgress, useSetupProgress } from '@/components/setup-progress';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from './totp-setup.module.css';

type Step = 1 | 2 | 3;
export interface PendingSetup {
  secret: string;
  uri: string;
  svg: string;
}

/** มือถือ/แท็บเล็ต (แตะจอ หรือ UA มือถือ) · หน้าต่างคอมที่แคบไม่นับ (ปุ่มเปิดในแอปกดแล้วไม่มีอะไรเกิด) */
const isPhone = () => {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  return !!window.matchMedia?.('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
};
const isIos = () => typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

const APPS = [
  { name: 'Google Authenticator', ios: 'https://apps.apple.com/app/google-authenticator/id388497605', android: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2' },
  { name: 'Microsoft Authenticator', ios: 'https://apps.apple.com/app/microsoft-authenticator/id983156458', android: 'https://play.google.com/store/apps/details?id=com.azure.authenticator' },
];

/** พิมพ์เฉพาะกล่องรหัสสำรอง (ไม่พิมพ์หน้าพนักงานข้างหลัง · popup ไม่ถูกตัด) */
const PRINT_CODES_CSS = `
@media print {
  body[data-printing-codes] * { visibility: hidden !important; }
  body[data-printing-codes] [data-codes-print], body[data-printing-codes] [data-codes-print] * { visibility: visible !important; }
  body[data-printing-codes] .overlay, body[data-printing-codes] .dialog { position: static !important; max-height: none !important; overflow: visible !important; animation: none !important; box-shadow: none !important; }
  body[data-printing-codes] [data-codes-print] { position: absolute; left: 0; top: 0; width: 100%; }
}`;
export function printCodes() {
  document.body.setAttribute('data-printing-codes', '');
  const off = () => {
    document.body.removeAttribute('data-printing-codes');
    window.removeEventListener('afterprint', off);
  };
  window.addEventListener('afterprint', off);
  window.print();
  // บางเบราว์เซอร์ไม่ยิง afterprint
  setTimeout(off, 60_000);
}
export function PrintCodesStyle() {
  return <style>{PRINT_CODES_CSS}</style>;
}

/** คัดลอก · คืน false ถ้าคัดลอกไม่ได้ (ไม่ใช่ https / ไม่อนุญาต) */
async function copy(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function TotpSetup({
  pending,
  onPending,
  codes,
  onEnabled,
  onFinish,
  onClose,
}: {
  /** รหัสตั้งค่าที่ขอไว้แล้ว (เปิด popup ใหม่ใช้ชุดเดิม) */
  pending: PendingSetup | null;
  onPending: (p: PendingSetup) => void;
  /** รหัสสำรองที่ได้ตอนเปิดสำเร็จ (เก็บที่การ์ด) */
  codes: string[] | null;
  onEnabled: (codes: string[]) => void;
  /** ติ๊กเก็บแล้วกดเสร็จ */
  onFinish: () => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(codes ? 3 : 1);
  const [dir, setDir] = useState<'in' | 'back'>('in');
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const go = (s: Step) => {
    setDir(s > step ? 'in' : 'back');
    setStep(s);
  };

  const begin = async () => {
    setError(null);
    try {
      const { data } = await api.post<{ secret: string; uri: string }>('/v1/auth/2fa/setup');
      const svg = await QRCode.toString(data.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      onPending({ ...data, svg });
    } catch (e) {
      setError(messageFor(e));
    }
  };
  useEffect(() => {
    // ขอรหัสตั้งค่าครั้งเดียว (StrictMode รัน effect สองรอบ · ขอซ้ำ = รหัสในแอปไม่ตรงกับในระบบ)
    if (pending || codes || started.current) return;
    started.current = true;
    void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`dialog-body ${styles.wrap}`}>
      <PrintCodesStyle />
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
        {step === 1 && <Install setup={pending} error={error} onRetry={() => void begin()} onNext={() => go(2)} />}
        {step === 2 && (
          <Verify
            onBack={() => go(1)}
            onOk={(c) => {
              onEnabled(c);
              go(3);
            }}
          />
        )}
        {step === 3 && codes && <Backup codes={codes} onFinish={onFinish} onClose={onClose} />}
      </div>
    </div>
  );
}

/** หัวข้อของขั้น: เปลี่ยนขั้นแล้วโฟกัสหัวข้อ (โปรแกรมอ่านจอรู้ว่าขึ้นขั้นใหม่ · Tab ยังอยู่ใน popup) */
function StepTitle({ children, focus }: { children: ReactNode; focus: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focus) return;
    const id = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [focus]);
  return (
    <h3 ref={ref} tabIndex={-1} className={styles.title}>
      {children}
    </h3>
  );
}

function Install({ setup, error, onRetry, onNext }: { setup: PendingSetup | null; error: string | null; onRetry: () => void; onNext: () => void }) {
  const phone = isPhone();
  const [showQr, setShowQr] = useState(!phone);
  const [copied, setCopied] = useState<boolean | null>(null);
  const store = isIos() ? 'ios' : 'android';
  const secret = setup?.secret.replace(/(.{4})/g, '$1 ').trim() ?? '';
  return (
    <>
      <div className={styles.intro}>
        <StepTitle focus={false}>{phone ? 'เพิ่มร้านเข้าแอปยืนยันตัวตน' : 'สแกน QR ด้วยแอปยืนยันตัวตนในมือถือ'}</StepTitle>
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
              <button type="button" className="btn" onClick={() => void copy(setup.secret).then(setCopied)}>
                {copied ? 'คัดลอกแล้ว ✓' : 'คัดลอกรหัสตั้งค่า'}
              </button>
            </div>
            <code className={styles.secret} aria-label="รหัสตั้งค่า">
              {secret}
            </code>
            {copied === false && (
              <span className={styles.bad} role="alert">
                คัดลอกไม่ได้ · พิมพ์รหัสด้านบนในแอปเอง
              </span>
            )}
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

/** รหัส 6 หลัก: ช่องเดียว (โปรแกรมอ่านจอ/วางรหัส/เติมอัตโนมัติทำงานปกติ) แสดงเป็น 6 กล่อง · ครบ 6 ตัวส่งเอง */
function Verify({ onBack, onOk }: { onBack: () => void; onOk: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  useEffect(() => {
    input.current?.focus();
  }, []);

  async function check(value: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<{ backupCodes: string[] }>('/v1/auth/2fa/enable', { code: value });
      // เรียกแม้ popup ถูกปิดระหว่างรอ: รหัสสำรองไปอยู่ที่การ์ด ไม่หาย
      onOk(data.backupCodes);
    } catch (e) {
      setError(messageFor(e));
      setCode('');
      setShake((s) => s + 1);
      // readOnly (ไม่ใช่ disabled) ระหว่างตรวจ → โฟกัสไม่หลุด แป้นพิมพ์มือถือไม่หุบ
      input.current?.focus();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <div className={`${styles.intro} ${styles.center}`}>
        <StepTitle focus={false}>ใส่รหัส 6 หลักจากแอป</StepTitle>
        <p className="muted">เปิดแอปยืนยันตัวตน ดูรหัสของร้าน · รหัสเปลี่ยนทุก 30 วินาที</p>
      </div>
      <label className={styles.otp} data-bad={error ? true : undefined}>
        <span className="sr-only">รหัส 6 หลักจากแอป</span>
        <input
          ref={input}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          readOnly={busy}
          aria-busy={busy || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby="tfa-otp-help"
          onChange={(e) => {
            // ไม่ใส่ maxLength: วาง "123 456" ต้องได้ครบ 6 ตัว (เบราว์เซอร์ตัดก่อนเราเอาช่องว่างออก)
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
        <button type="button" className="btn btn-ghost" onClick={onBack} disabled={busy}>
          ‹ ย้อน
        </button>
      </div>
    </>
  );
}

/** ไฟล์รหัสสำรอง · ใส่ลิงก์ในหน้าก่อนกด · คืน URL ช้า (Safari ถามก่อนโหลด ถ้าคืนเร็วโหลดไม่สำเร็จ) */
function saveFile(codes: string[]) {
  const blob = new Blob([`รหัสสำรอง ยืนยันตัวตน 2 ชั้น (ใช้ได้รหัสละครั้ง)\n\n${codes.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'backup-codes.txt';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

function Backup({ codes, onFinish, onClose }: { codes: string[]; onFinish: () => void; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const progress = useSetupProgress(0, saved);
  const next = progress?.next;
  // ขั้นต่อไปอยู่หน้าเดียวกัน (เชิญพนักงาน = หน้านี้) → แค่ปิด popup · หน้าอื่น → ลิงก์ไป
  const samePage = typeof window !== 'undefined' && !!next?.href && window.location.pathname.startsWith(next.href.split('?')[0]!);
  const link = saved && next?.href && next.key !== 'totp' && !samePage ? next : null;
  // มือถือ: ไม่มีปุ่มบันทึกเป็นไฟล์ (ไฟล์อยู่ในเครื่องเดียวกับแอปยืนยันตัวตน = ขัดกับคำแนะนำ)
  const phone = isPhone();
  return (
    <>
      <div className={styles.intro}>
        <StepTitle focus>เก็บรหัสสำรองไว้ {codes.length} ชุด</StepTitle>
        <p className="muted">
          ใช้แทนรหัส 6 หลักเมื่อมือถือหายหรือเปลี่ยนเครื่อง · ชุดละครั้งเดียว · <b>แสดงครั้งเดียว</b>
        </p>
      </div>
      <div className={styles.codes} data-codes-print>
        {codes.map((c) => (
          <code key={c}>{c}</code>
        ))}
      </div>
      <div className={styles.otherBtns}>
        <button type="button" className="btn" onClick={() => void copy(codes.join('\n')).then(setCopied)}>
          {copied ? 'คัดลอกแล้ว ✓' : 'คัดลอก'}
        </button>
        {!phone && (
          <button type="button" className="btn" onClick={() => saveFile(codes)}>
            บันทึกเป็นไฟล์
          </button>
        )}
        <button type="button" className="btn" onClick={printCodes}>
          พิมพ์
        </button>
      </div>
      {copied === false && (
        <span className={styles.bad} role="alert">
          คัดลอกไม่ได้ · จดรหัสด้านบนเอง
        </span>
      )}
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
          <Link className="btn btn-primary" href={link.href!} onClick={onFinish}>
            ไปขั้นต่อไป: {link.title}
          </Link>
        )}
        <button
          type="button"
          className={`btn ${link ? 'btn-ghost' : 'btn-primary'}`}
          disabled={!saved}
          onClick={() => {
            onFinish();
            onClose();
          }}
        >
          {saved && next?.key === 'staff' ? 'เสร็จ · ไปเชิญพนักงานด้านล่าง' : 'เสร็จ'}
        </button>
      </div>
    </>
  );
}
