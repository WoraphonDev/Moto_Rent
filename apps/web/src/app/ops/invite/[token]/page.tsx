'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { OPS_ROLE_LABEL, opsMessage, thaiDateTime, type OperatorRole } from '@/lib/api-ops';
import { OpsAuthArt } from '@/components/ops-ui';
import { passwordChecks } from '@/lib/messages';
import styles from '../../ops.module.css';
import { Busy } from '@/components/busy';

interface Invite {
  username: string;
  displayName: string;
  roles: OperatorRole[];
  expiresAt: string;
}

/** รับคำเชิญทีมงาน → ตั้งรหัสผ่าน → ไปเข้าระบบ (ต้องตั้ง 2 ชั้นตอนเข้าครั้งแรก) */
export default function OpsInvitePage() {
  const { token } = useParams<{ token: string }>();
  const [inv, setInv] = useState<Invite | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api
      .get<Invite>(`/v1/ops/auth/invite/${encodeURIComponent(token)}`)
      .then(({ data }) => setInv(data))
      .catch((e) => setLoadError(opsMessage(e)));
  }, [token]);

  const checks = inv ? passwordChecks(password, confirm, [inv.username, inv.displayName], 'ไม่มีชื่อผู้ใช้หรือชื่อที่แสดงอยู่ในรหัส') : [];
  const problems = checks.filter((c) => !c.ok);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problems.length) return setError(`ยังไม่ผ่าน: ${problems.map((p) => p.label).join(' · ')}`);
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/ops/auth/invite/${encodeURIComponent(token)}/accept`, { password });
      setDone(true);
    } catch (err) {
      setError(opsMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.authWrap}>
      <OpsAuthArt
        title="คุณได้รับเชิญเข้าทีม"
        sub="ตั้งรหัสผ่าน แล้วตั้งยืนยันตัวตน 2 ชั้นตอนเข้าครั้งแรก"
        points={[
          { mark: '1', text: 'ตั้งรหัสผ่าน' },
          { mark: '2', text: 'เข้าระบบ' },
          { mark: '3', text: 'ตั้ง 2 ชั้นด้วยแอปยืนยันตัวตน' },
        ]}
      />
      <div className={styles.authSide}>
      <main className={styles.authBox}>
        <h1>ตั้งรหัสผ่านทีมงาน</h1>
        {loadError && <div className="alert alert-danger">{loadError}</div>}
        {!inv && !loadError && <div className="skeleton" style={{ height: 160 }} />}
        {inv && !done && (
          <form className={styles.authForm} onSubmit={submit}>
            <div className="card card-body">
              <b>{inv.displayName}</b> <span className={styles.mono}>{inv.username}</span>
              <span className={styles.note} style={{ display: 'block' }}>
                บทบาท: {inv.roles.map((r) => OPS_ROLE_LABEL[r]).join(', ')} · ลิงก์หมดอายุ {thaiDateTime(inv.expiresAt)}
              </span>
            </div>
            <label className="field">
              <span>รหัสผ่าน (อย่างน้อย 8 ตัว)</span>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            <label className="field">
              <span>รหัสผ่านอีกครั้ง</span>
              <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </label>
            <ul className={styles.checks}>
              {checks.map((c) => (
                <li key={c.label} style={{ color: c.ok ? 'var(--ok-text)' : 'var(--muted)' }}>
                  {c.ok ? '✔ ' : '○ '}
                  {c.label}
                </li>
              ))}
            </ul>
            {error && <span className="field-error">{error}</span>}
            <button className="btn btn-primary btn-block" disabled={busy}>
              {busy ? <Busy>กำลังบันทึก…</Busy> : 'ตั้งรหัสผ่าน'}
            </button>
          </form>
        )}
        {done && (
          <div className="card card-body">
            <p style={{ marginTop: 0 }}>ตั้งรหัสผ่านแล้ว · เข้าระบบครั้งแรกต้องตั้งยืนยันตัวตน 2 ชั้นก่อนใช้งาน</p>
            <Link className="btn btn-primary" href="/ops/login">
              ไปหน้าเข้าระบบทีมแพลตฟอร์ม
            </Link>
          </div>
        )}
      </main>
      </div>
    </div>
  );
}
