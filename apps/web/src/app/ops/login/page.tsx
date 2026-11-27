'use client';

import QRCode from 'qrcode';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { opsMessage, type OpsMe } from '@/lib/api-ops';
import { Modal } from '@/components/motion';
import { OpsAuthArt, OpsStepper } from '@/components/ops-ui';
import styles from '../ops.module.css';
import { Busy } from '@/components/busy';

type Step = { kind: 'form' } | { kind: 'totp' } | { kind: 'enroll'; secret: string | null; svg: string | null } | { kind: 'done' };

/** ปลายทางหลังเข้าระบบ: เฉพาะหน้าใน /ops เท่านั้น (กันลิงก์พาไปเว็บอื่น) */
function nextPath(): string {
  const n = new URLSearchParams(window.location.search).get('next');
  return n && /^\/ops(\/[A-Za-z0-9/_-]*)?$/.test(n) ? n : '/ops';
}

/** PLT-01 · เข้าระบบทีมแพลตฟอร์ม · ไม่ใช่หน้าเข้าระบบของร้าน · ใส่รหัส 6 หลักทุกครั้ง */
export default function OpsLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  // เปิดหน้ามาระหว่างค้างขั้น 2 ชั้น (เช่น รีเฟรช) → ไปขั้นนั้นต่อ · เข้าครบแล้ว → ไปหน้าหลัก
  useEffect(() => {
    api
      .get<OpsMe>('/v1/ops/auth/me')
      .then(({ data }) => {
        if (data.stage === 'full') router.replace(nextPath());
        else if (data.stage === 'totp') setStep({ kind: 'totp' });
        else setStep({ kind: 'enroll', secret: null, svg: null });
      })
      .catch(() => undefined);
  }, [router]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(opsMessage(e));
      if (e instanceof ApiError && (e.code === 'unauthenticated' || e.status === 401) && step.kind !== 'form') setStep({ kind: 'form' });
    } finally {
      setBusy(false);
    }
  }

  const login = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      try {
        const { data } = await api.post<{ status: 'totp_required' | 'enroll_required' }>('/v1/ops/auth/login', { username: username.trim(), password });
        setPassword('');
        setStep(data.status === 'totp_required' ? { kind: 'totp' } : { kind: 'enroll', secret: null, svg: null });
      } catch (err) {
        setPassword('');
        throw err;
      }
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await api.post('/v1/ops/auth/totp', { code: code.trim() });
      setStep({ kind: 'done' });
      router.replace(nextPath());
    });
  };

  const startEnroll = () =>
    run(async () => {
      const { data } = await api.post<{ secret: string; uri: string }>('/v1/ops/auth/enroll/start');
      const svg = await QRCode.toString(data.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      setStep({ kind: 'enroll', secret: data.secret, svg });
    });

  const confirmEnroll = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await api.post('/v1/ops/auth/enroll/confirm', { code: code.trim() });
      setStep({ kind: 'done' });
      router.replace(nextPath());
    });
  };

  return (
    <div className={styles.authWrap}>
      <OpsAuthArt
        title="หลังบ้านสำหรับทีมแพลตฟอร์มเท่านั้น"
        sub="ดูแลร้าน ออกบิลค่าระบบ ตรวจรับเงิน และตอบเรื่องช่วยเหลือ"
        points={[
          { mark: '✓', text: 'เห็นเฉพาะข้อมูลระดับร้าน ไม่เห็นลูกค้า สัญญา หรือพาสปอร์ต' },
          { mark: '✓', text: 'ใส่รหัส 6 หลักทุกครั้งที่เข้า' },
          { mark: '✓', text: 'ทุกการเปิดดูถูกบันทึกในประวัติการกระทำ' },
        ]}
      />
      <div className={styles.authSide}>
      <main className={styles.authBox}>
        <OpsStepper steps={step.kind === 'enroll' ? ['รหัสผ่าน', 'ตั้ง 2 ชั้น'] : ['รหัสผ่าน', 'รหัส 6 หลัก']} at={step.kind === 'form' ? 0 : step.kind === 'done' ? 2 : 1} />
        <div>
          <h1>{step.kind === 'enroll' ? 'ตั้งยืนยันตัวตน 2 ชั้น' : step.kind === 'totp' ? 'ยืนยันตัวตน 2 ชั้น' : 'เข้าระบบทีมแพลตฟอร์ม'}</h1>
          <p className={styles.note} style={{ margin: '4px 0 0' }}>
            ไม่ใช่หน้าเข้าระบบของร้าน
          </p>
        </div>
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        {step.kind === 'form' && (
          <form className={styles.authForm} onSubmit={login}>
            <label className="field">
              <span>ชื่อผู้ใช้ทีมงาน</span>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
            </label>
            <label className="field">
              <span>รหัสผ่าน</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
            <button className="btn btn-primary btn-block" disabled={busy || !username.trim() || !password}>
              {busy ? <Busy>กำลังตรวจ…</Busy> : 'ต่อไป'}
            </button>
          </form>
        )}

        {step.kind === 'totp' && (
          <form className={styles.authForm} onSubmit={verify}>
            <p style={{ margin: 0 }}>ใส่รหัส 6 หลักจากแอปยืนยันตัวตน · ทีมงานต้องใส่ทุกครั้งที่เข้าระบบ</p>
            <label className="field">
              <span>รหัส 6 หลัก</span>
              <input className={`input ${styles.otp}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
            </label>
            <button className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>
              {busy ? <Busy>กำลังตรวจ…</Busy> : 'เข้าระบบ'}
            </button>
            <p className={styles.note}>เข้าแล้วใช้ได้ 8 ชม. · ไม่ได้ใช้งาน 30 นาทีต้องเข้าใหม่</p>
          </form>
        )}

        {step.kind === 'enroll' && (
          <form className={styles.authForm} onSubmit={confirmEnroll}>
            <div className="alert alert-warn">
              <div>
                <b>ต้องตั้งยืนยันตัวตน 2 ชั้นก่อนใช้งาน</b>
                <br />
                บัญชีทีมงานทุกบัญชีใช้งานไม่ได้จนกว่าจะตั้ง
              </div>
            </div>
            {!step.secret ? (
              <button type="button" className="btn btn-primary btn-block" onClick={startEnroll} disabled={busy}>
                {busy ? <Busy>กำลังสร้าง…</Busy> : 'เริ่มตั้ง 2 ชั้น'}
              </button>
            ) : (
              <>
                <p style={{ margin: 0 }}>สแกนด้วยแอปยืนยันตัวตน แล้วใส่รหัส 6 หลัก</p>
                {step.svg && <div className={styles.qr} role="img" aria-label="QR สำหรับสแกนด้วยแอปยืนยันตัวตน" dangerouslySetInnerHTML={{ __html: step.svg }} />}
                {/* เจ้าของ 27 พ.ย.: ดูรายละเอียด = popup (เดิมกางลง) */}
                <button type="button" className="btn btn-sm" style={{ alignSelf: 'center' }} aria-haspopup="dialog" onClick={() => setShowSecret(true)}>
                  สแกนไม่ได้? พิมพ์รหัสนี้ในแอป
                </button>
                <label className="field">
                  <span>รหัส 6 หลัก</span>
                  <input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
                </label>
                <button className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>
                  {busy ? <Busy>กำลังตรวจ…</Busy> : 'เปิดใช้'}
                </button>
              </>
            )}
          </form>
        )}

        {step.kind === 'done' && <div className="alert alert-ok">เข้าระบบแล้ว · บันทึกในประวัติการกระทำของทีมงาน</div>}
      </main>
      </div>
      <Modal open={showSecret && step.kind === 'enroll' && !!step.secret} onClose={() => setShowSecret(false)} title="รหัสสำหรับพิมพ์ในแอป" labelledBy="ops-secret">
        <div className="dialog-body">
          <div className={styles.secret}>{step.kind === 'enroll' ? step.secret : ''}</div>
          <p className={styles.note}>พิมพ์รหัสนี้ในแอปยืนยันตัวตนแทนการสแกน · อย่าส่งรหัสนี้ให้ใคร</p>
        </div>
      </Modal>
    </div>
  );
}
