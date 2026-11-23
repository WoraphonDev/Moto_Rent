'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';

/**
 * แถบบนทุกหน้า (เจ้าของ) · B8 Q1-B
 * แดง: มีคำขอกู้บัญชีเจ้าของรออยู่ (ยกเลิกได้ถ้าไม่ใช่ตัวเอง) · เหลือง: ยังไม่ยืนยันอีเมล (กู้เองไม่ได้)
 */
export function AccountBanners() {
  const [pending, setPending] = useState<{ requestedAt: string; waitUntil: string | null } | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [mine, setMine] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ pending: { requestedAt: string; waitUntil: string | null } | null }>('/v1/auth/recovery-pending').then((r) => setPending(r.data.pending)).catch(() => undefined);
    api.get<{ verified: boolean; email: string | null }>('/v1/auth/email').then((r) => setUnverified(!r.data.verified)).catch(() => undefined);
  }, []);

  async function cancel() {
    try {
      await api.post('/v1/auth/recovery-pending/cancel');
      setPending(null);
      setMsg('ยกเลิกคำขอกู้บัญชีแล้ว · ควรเปลี่ยนรหัสผ่านอีเมลของคุณด้วย');
    } catch (e) {
      setMsg(messageFor(e));
    }
  }

  const fmt = (iso: string) => new Date(iso).toLocaleString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      {pending && !mine && (
        <div className="alert alert-danger" role="alert" style={{ margin: '8px 16px 0', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, minWidth: 220 }}>
            <b>มีคำขอกู้บัญชีเจ้าของ</b> ขอเมื่อ {fmt(pending.requestedAt)}
            {pending.waitUntil ? ` · จะตั้งรหัสและ 2 ชั้นใหม่ได้ ${fmt(pending.waitUntil)}` : ''} · ถ้าไม่ใช่คุณ ยกเลิกทันที
          </span>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => void cancel()}>
            ยกเลิกคำขอ (ไม่ใช่ฉัน)
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setMine(true)}>
            เป็นฉันเอง
          </button>
        </div>
      )}
      {msg && (
        <div className="alert alert-ok" role="status" style={{ margin: '8px 16px 0' }}>
          {msg}
        </div>
      )}
      {unverified && !pending && (
        <div className="alert alert-warn" role="status" style={{ margin: '8px 16px 0', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, minWidth: 220 }}>
            <b>ยังไม่ได้ยืนยันอีเมล</b> ถ้าลืมรหัสผ่านหรือมือถือหาย จะกู้บัญชีเองไม่ได้
          </span>
          <Link className="btn btn-sm" href="/settings/account">
            ยืนยันอีเมล
          </Link>
        </div>
      )}
    </>
  );
}
