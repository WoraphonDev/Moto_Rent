'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { dateTimeText } from '@/lib/format';
import styles from './shell.module.css';

const BELL = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 0 0 4 0" />
  </svg>
);

export interface InboxItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  createdAt: string;
  readAt: string | null;
}

/** NTF-02 · กระดิ่งด้านบน (เจ้าของ/ผู้จัดการ) · ใช้ได้แม้ช่องทางภายนอกล้ม · ดึงใหม่ทุก 60 วินาที */
export function NotifyBell() {
  const [data, setData] = useState<{ unread: number; rows: InboxItem[] } | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try {
      setData((await api.get<{ unread: number; rows: InboxItem[] }>('/v1/notifications')).data);
    } catch {
      // กระดิ่งโหลดไม่ได้ ไม่ขวางการใช้งาน · รอบหน้าลองใหม่
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function readAll() {
    try {
      await api.post('/v1/notifications/read', { all: true });
      await load();
    } catch {
      /* ไม่สำเร็จ = ยังไม่อ่าน (ลองใหม่ได้) */
    }
  }

  const unread = data?.unread ?? 0;
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button type="button" className={styles.iconBtn} aria-label={unread ? `การแจ้งเตือน ยังไม่อ่าน ${unread}` : 'การแจ้งเตือน'} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {BELL}
        {unread > 0 && (
          <span className={styles.count} aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="การแจ้งเตือน"
          className="card"
          style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 'min(340px, calc(100vw - 32px))', zIndex: 50, color: 'var(--ink)', maxHeight: '70vh', overflow: 'auto' }}
        >
          <div className="card-head">
            <h2 style={{ fontSize: 15 }}>การแจ้งเตือน</h2>
            {unread > 0 && (
              <button type="button" className="btn btn-sm" onClick={() => void readAll()}>
                อ่านทั้งหมดแล้ว
              </button>
            )}
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {!data?.rows.length && <li style={{ padding: '10px 16px' }} className="muted">ยังไม่มีการแจ้งเตือน</li>}
            {data?.rows.slice(0, 8).map((n) => (
              <li key={n.id} style={{ padding: '8px 16px', borderTop: '1px solid var(--line-subtle)' }}>
                {!n.readAt && <span className="badge badge-warn" style={{ marginRight: 6 }}>ใหม่</span>}
                <b>{n.title}</b>
                <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                  {n.body} · {dateTimeText(n.createdAt)}
                </span>
                {n.href && (
                  <Link href={n.href} onClick={() => setOpen(false)} style={{ fontSize: 13 }}>
                    ดูรายละเอียด
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <div className="card-body">
            <Link href="/settings/notifications" onClick={() => setOpen(false)}>
              ตั้งค่าและประวัติการส่ง
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
