'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { SettingsMenu } from '@/components/settings-nav';
import { useMe } from '@/components/shell';
import { useLoad } from '@/components/ui';
import { api, onDataChanged } from '@/lib/api';
import type { SettingsResponse } from '@/lib/api-p2';
import { baht } from '@/lib/format';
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
  // ค่าปัจจุบันใต้ชื่อเมนู (mock settings แบบ 1) · เจ้าของเท่านั้น (หน้าที่แสดงค่าเป็นหน้าเจ้าของ) · บันทึกที่ไหนก็โหลดใหม่
  const isOwner = me.role === 'owner';
  const shop = useLoad(() => (isOwner ? api.get<SettingsResponse>('/v1/settings').then((r) => r.data) : Promise.resolve(null)), [isOwner]);
  const reloadShop = shop.reload;
  useEffect(() => onDataChanged(() => void reloadShop()), [reloadShop]);
  const s = shop.data?.settings;
  const values: Record<string, string> | undefined = s
    ? {
        '/settings/shop': [shop.data!.org.name, s.openTime && s.closeTime ? `เปิด ${s.openTime}–${s.closeTime}` : null].filter(Boolean).join(' · '),
        '/settings/rules': [`ผ่อนผัน ${s.lateGraceMinutes} นาที`, s.depositNonGuest !== null ? `มัดจำ ${baht(s.depositNonGuest)}` : null, `ส่วนลด ${baht(s.staffDiscountCap)}`].filter(Boolean).join(' · '),
        '/settings/security': `ลบเอกสาร ${s.docRetentionDays} วัน · ล็อก ${s.idleLockMinutes} นาที`,
      }
    : undefined;
  return (
    <div className={styles.wrap} data-index={atIndex || undefined}>
      {settingsFor(me.role).length > 0 && (
        <div className={`${styles.menu} no-print`}>
          <SettingsMenu role={me.role} variant="side" values={values} />
        </div>
      )}
      <div className={styles.content}>
        {!atIndex && (
          <Link href="/settings" className={`${styles.back} tap no-print`}>
            ‹ ตั้งค่า
          </Link>
        )}
        {/* เปลี่ยนหน้าย่อยตั้งค่า = เฉพาะเนื้อหาจางเข้า 140ms · เมนูซ้ายอยู่นิ่ง */}
        <div key={pathname} className="motion-swap">
          {children}
        </div>
      </div>
    </div>
  );
}
