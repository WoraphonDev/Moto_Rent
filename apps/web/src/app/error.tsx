'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import styles from './status-page.module.css';

/** หน้า error ของทั้งเว็บ (QA U10) · ลองใหม่ได้ · ไม่แสดงรายละเอียดภายในให้ผู้ใช้ */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className={styles.wrap}>
      <div className={styles.box} role="alert">
        <span className={styles.code}>เกิดข้อผิดพลาด</span>
        <h1>หน้านี้โหลดไม่สำเร็จ</h1>
        <p>ลองใหม่อีกครั้ง ถ้ายังไม่ได้ ให้กลับหน้าแรกแล้วเข้าใหม่</p>
        <p className={styles.en} lang="en">
          Something went wrong. Please try again.
        </p>
        {error.digest && <span className={styles.en}>รหัสอ้างอิง {error.digest}</span>}
        <div className={styles.actions}>
          <button type="button" className="btn btn-primary" onClick={() => reset()}>
            ลองใหม่
          </button>
          <Link href="/" className="btn">
            กลับหน้าแรก
          </Link>
        </div>
      </div>
    </main>
  );
}
