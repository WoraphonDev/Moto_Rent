'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type Me } from '@/lib/api';
import { messageFor } from '@/lib/messages';

/**
 * แถบในเนื้อหาทุกหน้า (เจ้าของ) · B8 Q1-B · ยืนยันอีเมลเป็นแถบบาง (mock home-layout)
 * แดง: มีคำขอกู้บัญชีเจ้าของรออยู่ (ยกเลิกได้ถ้าไม่ใช่ตัวเอง) · เหลือง: ยังไม่ยืนยันอีเมล (กู้เองไม่ได้)
 */
export function AccountBanners({ initial }: { initial?: Me['account'] }) {
  // เริ่มจากค่าที่มากับ me (แสดงพร้อมหน้า ไม่โผล่ทีหลังดันเนื้อหาลง) แล้วค่อยตรวจซ้ำ
  const [pending, setPending] = useState<{ requestedAt: string; waitUntil: string | null } | null>(initial?.recoveryPending ?? null);
  // เซิร์ฟเวอร์ยังส่งอีเมลไม่ได้ = ไม่แสดงแถบ (กด "ยืนยันอีเมล" แล้วจะเจอ "ส่งไม่สำเร็จ") · หน้าบัญชีของฉันยังบอกสถานะไว้
  const [unverified, setUnverified] = useState(initial ? !initial.emailVerified && initial.mailEnabled !== false : false);
  const [mine, setMine] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // me โหลดใหม่ทุกครั้งที่เปลี่ยนหน้า → ใช้ค่าจาก me (ไม่ยิงซ้ำ) · ไม่มี initial (เผื่อเรียกที่อื่น) ค่อยถามเอง
  useEffect(() => {
    if (initial) {
      setPending(initial.recoveryPending);
      setUnverified(!initial.emailVerified && initial.mailEnabled !== false);
      return;
    }
    api.get<{ pending: { requestedAt: string; waitUntil: string | null } | null }>('/v1/auth/recovery-pending').then((r) => setPending(r.data.pending)).catch(() => undefined);
    api.get<{ verified: boolean; email: string | null; mailEnabled?: boolean }>('/v1/auth/email').then((r) => setUnverified(!r.data.verified && r.data.mailEnabled !== false)).catch(() => undefined);
  }, [initial]);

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
        <div className="alert alert-danger" role="alert" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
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
        <div className="alert alert-ok" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </div>
      )}
      {unverified && !pending && (
        <div className="strip strip-warn" role="status">
          <span>
            <b>ยังไม่ได้ยืนยันอีเมล</b> · ถ้าลืมรหัสผ่านหรือมือถือหาย จะกู้บัญชีเองไม่ได้
          </span>
          <Link href="/settings/account" className="tap">
            ยืนยันอีเมล <span aria-hidden="true">›</span>
          </Link>
        </div>
      )}
    </>
  );
}
