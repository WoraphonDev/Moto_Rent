'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SettingsMenu } from '@/components/settings-nav';
import { useMe } from '@/components/shell';
import { settingsFor } from '@/lib/nav';
import styles from './settings.module.css';

/**
 * ตั้งค่ารวมเป็นปุ่มเดียว (mock settings แบบ 1 · ช่วง 1)
 * คอม: เมนูย่อยซ้าย เนื้อหาขวา · มือถือ: /settings เป็นรายการ หน้าย่อยมี ‹ ตั้งค่า กลับ
 * ลิงก์ /settings/* เดิมใช้ได้เหมือนเดิม (หน้าเดิมอยู่ที่เดิม แค่มีเมนูย่อยครอบ)
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { me } = useMe();
  const pathname = usePathname();
  const atIndex = pathname === '/settings';
  return (
    <div className={styles.wrap} data-index={atIndex || undefined}>
      {settingsFor(me.role).length > 0 && (
        <div className={`${styles.menu} no-print`}>
          <SettingsMenu role={me.role} variant="side" />
        </div>
      )}
      <div className={styles.content}>
        {!atIndex && (
          <Link href="/settings" className={`${styles.back} no-print`}>
            ‹ ตั้งค่า
          </Link>
        )}
        {children}
      </div>
    </div>
  );
}
