'use client';

import { useState, type ReactNode } from 'react';
import s from './fold.module.css';

/**
 * การ์ด/แถวพับได้ของหน้าตั้งค่า · ของที่ร้านยังไม่ได้ใช้ให้หุบไว้ (defaultOpen=false) เหลือแค่หัว + สรุป 1 บรรทัด
 * ใช้ <details> ของเบราว์เซอร์ (แป้นพิมพ์/โปรแกรมอ่านหน้าจอใช้ได้เอง) · เนื้อหายังอยู่ในหน้า ค่าในฟอร์มไม่หายตอนพับ
 */
export function Fold({
  title,
  summary,
  status,
  defaultOpen = false,
  plain = false,
  children,
  className,
}: {
  title: ReactNode;
  summary?: ReactNode;
  status?: ReactNode;
  defaultOpen?: boolean;
  /** แถวในการ์ด (ไม่มีกรอบการ์ดของตัวเอง) */
  plain?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className={`${plain ? s.plain : `card ${s.fold}`} ${className ?? ''}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className={s.head}>
        <span className={s.t}>
          <b>{title}</b>
          {summary && <span className="muted">{summary}</span>}
        </span>
        {status}
        <svg className={s.chev} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className={s.body}>{children}</div>
    </details>
  );
}
