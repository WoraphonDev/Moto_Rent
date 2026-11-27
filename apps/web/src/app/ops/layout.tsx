import '@fontsource/ibm-plex-sans-thai/thai-400.css';
import '@fontsource/ibm-plex-sans-thai/latin-400.css';
import '@fontsource/ibm-plex-sans-thai/thai-500.css';
import '@fontsource/ibm-plex-sans-thai/latin-500.css';
import '@fontsource/ibm-plex-sans-thai/thai-600.css';
import '@fontsource/ibm-plex-sans-thai/latin-600.css';
import '@fontsource/ibm-plex-sans-thai/thai-700.css';
import '@fontsource/ibm-plex-sans-thai/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import type { ReactNode } from 'react';
import styles from './ops.module.css';

/**
 * หลังบ้านทีมแพลตฟอร์ม · หน้าตาใหม่แบบ A "Teal เข้ม" (เจ้าของเลือก 27 พ.ย. 2569)
 * สีและฟอนต์ตั้งเฉพาะใต้กล่องนี้ (ตัวแปรสีชุดเดียวกับหน้าร้าน แต่ค่าของ ops) · หน้าร้านไม่เปลี่ยน
 */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return <div className={styles.ops}>{children}</div>;
}
