import { LEGAL_VERSION, RETENTION } from '@/lib/legal';
import styles from './sign.module.css';

/**
 * B9 · DAY-10 ข้อความความเป็นส่วนตัวในหน้าที่ลูกค้าเซ็น (Q8) · ตัวเลขมาจาก RETENTION (ตรงกับงานลบ/ปิดข้อมูลจริง)
 * เนื้อหาเป็นร่างจนกว่า Zo ตรวจ → แสดงเลขฉบับร่าง · ฉบับไทย (ช่วง 5) เป็นคำแปลร่างของฉบับอังกฤษ รอตรวจเช่นกัน
 */
export function PrivacyNote({ lang = 'en' }: { lang?: 'en' | 'th' }) {
  if (lang === 'th') {
    return (
      <details className={styles.muted} style={{ fontSize: 13 }} lang="th">
        <summary>ร้านใช้ข้อมูลส่วนตัวของคุณอย่างไร</summary>
        <p style={{ margin: '6px 0 0' }}>
          ร้านเก็บชื่อ ช่องทางติดต่อ ข้อมูลเอกสาร และรูปถ่าย เพื่อจัดการการเช่าครั้งนี้ มัดจำ ความเสียหาย และค่าปรับจราจรเท่านั้น รูปเอกสารลบ {RETENTION.passportPhotoDays} วันหลังคืนรถหรือยกเลิกสัญญา
          และเลขเอกสารกับชื่อจะเหลือ 4 ตัวท้ายหลัง {RETENTION.passportMaskDays} วัน ผู้ให้บริการระบบดูแลระบบให้ร้านและไม่เปิดดูข้อมูลลูกค้า ขอดูหรือแก้ข้อมูลได้ที่พนักงานร้าน
        </p>
        <p style={{ margin: '4px 0 0' }}>ฉบับ {LEGAL_VERSION} (ร่าง · คำแปลรอตรวจ)</p>
      </details>
    );
  }
  return (
    <details className={styles.muted} style={{ fontSize: 13 }} lang="en">
      <summary>How the shop uses your personal data</summary>
      <p style={{ margin: '6px 0 0' }}>
        The rental shop keeps your name, contact details, passport details and photos only to manage this rental, deposits, damage and traffic fines. Passport photos are deleted{' '}
        {RETENTION.passportPhotoDays} days after the vehicle is returned or the rental is cancelled, and your passport number and name are shortened to the last 4 characters after{' '}
        {RETENTION.passportMaskDays} days. The software provider runs the system for the shop and does not look at customer or passport data. Ask the shop staff to see or correct
        your data.
      </p>
      <p style={{ margin: '4px 0 0' }}>Notice version: {LEGAL_VERSION} (draft)</p>
    </details>
  );
}
