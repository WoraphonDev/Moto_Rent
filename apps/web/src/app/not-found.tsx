import Link from 'next/link';
import styles from './status-page.module.css';

/** หน้า 404 ของทั้งเว็บ (QA U10) · เดิมเป็นข้อความอังกฤษของ Next.js และไม่มีทางกลับ */
export default function NotFound() {
  return (
    <main className={styles.wrap}>
      <div className={styles.box}>
        <span className={styles.code}>404</span>
        <h1>ไม่พบหน้านี้</h1>
        <p>ลิงก์อาจพิมพ์ผิด หมดอายุ หรือหน้านี้ถูกย้ายไปแล้ว</p>
        <p className={styles.en} lang="en">
          This page could not be found.
        </p>
        <div className={styles.actions}>
          <Link href="/" className="btn btn-primary">
            กลับหน้าแรก
          </Link>
        </div>
      </div>
    </main>
  );
}
