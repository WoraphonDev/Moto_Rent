'use client';

import { useState, type FormEvent } from 'react';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { dateText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Busy } from '@/components/busy';

interface EmailState {
  email: string | null;
  masked: string | null;
  verified: boolean;
  changedAt: string | null;
  pendingChange: string | null;
  mailEnabled: boolean;
}

/** ตั้งค่า · บัญชีของฉัน · อีเมลสำหรับกู้บัญชี (mock V2SETEmail · Q1-B) · เจ้าของเท่านั้น */
export default function AccountPage() {
  const { me } = useMe();
  const st = useLoad(() => api.get<EmailState>('/v1/auth/email').then((r) => r.data));
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'danger'; text: string } | null>(null);
  const [changing, setChanging] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ email?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  if (me.role !== 'owner') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้าน · พนักงานและผู้จัดการขอให้เจ้าของส่งลิงก์ตั้งรหัสใหม่' }} />;
  if (st.error) return <Notice notice={{ kind: 'danger', text: st.error }} />;
  if (!st.data) return <PageSkeleton />;
  const s = st.data;

  async function resend() {
    setBusy(true);
    try {
      const { data } = await api.post<{ sent: boolean }>('/v1/auth/email/resend');
      setNotice(data.sent ? { kind: 'ok', text: `ส่งลิงก์ยืนยันไปที่ ${s.masked} แล้ว · ลิงก์ใช้ได้ 24 ชม.` } : { kind: 'warn', text: 'ส่งอีเมลไม่สำเร็จ · ลองใหม่ภายหลัง' });
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  async function change(e: FormEvent) {
    e.preventDefault();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setErrors({ email: 'ใส่อีเมลให้ถูกรูปแบบ' });
    setBusy(true);
    setErrors({});
    try {
      const { data } = await api.post<{ to: string }>('/v1/auth/email/change', { email: email.trim(), password, code: code.trim() });
      setChanging(false);
      setPassword('');
      setCode('');
      setNotice({ kind: 'ok', text: `ส่งลิงก์ยืนยันไปที่ ${data.to} แล้ว · กดลิงก์ในอีเมลใหม่ภายใน 24 ชม. · อีเมลเดิมจะได้รับแจ้งพร้อมลิงก์ยกเลิก` });
      void st.reload();
    } catch (err) {
      const msg = messageFor(err);
      setErrors((err as { code?: string }).code === 'email_taken' ? { email: msg } : { form: msg });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 640 }}>
      <PageHeader kicker="ตั้งค่า · เจ้าของ" title="บัญชีของฉัน" />
      <Notice notice={notice} />
      {!s.mailEnabled && <Notice notice={{ kind: 'warn', text: 'ระบบยังไม่ได้ตั้งค่าการส่งอีเมล · ยืนยัน/กู้บัญชีด้วยอีเมลยังใช้ไม่ได้' }} />}
      <section className="card">
        <div className="card-head">
          <h2>อีเมลสำหรับกู้บัญชี</h2>
          <span className={`badge ${s.verified ? 'badge-ok' : 'badge-warn'}`}>{s.verified ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'}</span>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span>
            {s.masked ?? 'ยังไม่มีอีเมล'}
            {s.changedAt ? ` · เปลี่ยนเมื่อ ${dateText(s.changedAt)}` : ''}
          </span>
          {s.pendingChange && <span className="muted">รอยืนยันอีเมลใหม่ {s.pendingChange}</span>}
          {!s.verified && <span className="muted" style={{ fontSize: 13 }}>ถ้าลืมรหัสผ่านหรือมือถือหาย จะกู้บัญชีเองไม่ได้จนกว่าจะยืนยันอีเมล</span>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!s.verified && s.email && (
              <button className="btn btn-primary" disabled={busy} onClick={() => void resend()}>
                ส่งลิงก์ยืนยัน
              </button>
            )}
            <button className="btn" onClick={() => setChanging((v) => !v)}>
              เปลี่ยนอีเมล
            </button>
          </div>
          {changing && (
            <form onSubmit={change} style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--line-subtle)', paddingTop: 10 }}>
              <div className="field">
                <label htmlFor="ac-email">อีเมลใหม่</label>
                <input id="ac-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'ac-email-err' : undefined} />
                {errors.email && (
                  <span id="ac-email-err" className="field-error">
                    {errors.email}
                  </span>
                )}
              </div>
              <div className="field">
                <label htmlFor="ac-pw">รหัสผ่านปัจจุบัน</label>
                <input id="ac-pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="ac-code">รหัส 6 หลักจากแอป</label>
                <input id="ac-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </div>
              <div className="alert alert-info">
                <span>ระบบแจ้งไปที่อีเมลเดิมพร้อมลิงก์ยกเลิก (72 ชม.) · ระหว่างนั้นขอกู้บัญชีไม่ได้</span>
              </div>
              {errors.form && <div className="alert alert-danger">{errors.form}</div>}
              <button className="btn btn-primary" disabled={busy || !password || code.length !== 6}>
                {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งลิงก์ยืนยันไปอีเมลใหม่'}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
