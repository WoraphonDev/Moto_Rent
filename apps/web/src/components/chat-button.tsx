'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { chatApi } from '@/lib/api-chat';
import styles from './shell.module.css';

const CHAT = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />
  </svg>
);

/** ADR 0003 · ปุ่มแชตบนแถบบน (ข้างกระดิ่ง ตาม mock) · ทุกบทบาท · ตัวเลข = แชตที่รอตอบ (หน่วยเดียวกับหัวกล่องแชต) · ดึงใหม่ทุก 30 วินาที */
export function ChatButton() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let alive = true;
    // โหลดไม่ได้ (เน็ต/ยังไม่เปิดแชต) = ไม่แสดงตัวเลข ไม่ขวางแถบบน
    const load = () =>
      Promise.resolve()
        .then(() => chatApi.summary())
        .then((s) => alive && typeof s?.waiting === 'number' && setUnread(s.waiting))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 30_000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  return (
    <Link href="/inbox" className={styles.iconBtn} aria-label={unread ? `แชตลูกค้า รอตอบ ${unread}` : 'แชตลูกค้า'} title="แชตลูกค้า">
      {CHAT}
      {unread > 0 && (
        <span className={styles.count} aria-hidden="true">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  );
}
