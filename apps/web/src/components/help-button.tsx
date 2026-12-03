'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/motion';
import { HELP_ARTICLES } from '@/lib/help/articles';
import { articlesFor } from '@/lib/help/search';
import type { HelpScreen } from '@/lib/help/types';
import styles from './help-button.module.css';

/**
 * ปุ่ม ? มุมหน้าจอ: วิธีทำของหน้านี้ 3–5 ขั้น (mock "ร้านเปิดใช้เอง" ส่วนที่ 4)
 * บทความแรกกางให้อ่าน · เรื่องอื่นของหน้านี้เป็นลิงก์ · บนมือถือเป็นแผ่นเลื่อนขึ้นจากล่าง
 */
export function HelpButton({ screen, className }: { screen: HelpScreen; className?: string }) {
  const [open, setOpen] = useState(false);
  const list = articlesFor(HELP_ARTICLES, screen);
  if (!list.length) return null;
  const [first, ...rest] = list;
  return (
    <>
      <button
        type="button"
        className={`${styles.btn} ${className ?? ''}`}
        aria-label="วิธีใช้หน้านี้"
        title="วิธีใช้หน้านี้"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        ?
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={first!.title} labelledBy="help-sheet-title">
        <div className={`dialog-body ${styles.body}`}>
          {first!.draft && <span className={`badge badge-warn ${styles.draft}`}>ร่าง · รอเจ้าของระบบตรวจ</span>}
          <ol className={styles.steps}>
            {first!.steps.map((s, i) => (
              <li key={i}>
                <b aria-hidden="true">{i + 1}</b>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          {rest.length > 0 && (
            <div className={styles.more}>
              <span className="muted">เรื่องอื่นของหน้านี้</span>
              {rest.map((a) => (
                <Link key={a.slug} href={`/help/guide/${a.slug}`} onClick={() => setOpen(false)}>
                  {a.title}
                </Link>
              ))}
            </div>
          )}
          <div className={styles.actions}>
            <Link className="btn" href={`/help/guide/${first!.slug}`} onClick={() => setOpen(false)}>
              อ่านทั้งเรื่อง
            </Link>
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>
              ปิด
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
