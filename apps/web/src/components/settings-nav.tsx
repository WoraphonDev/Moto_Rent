'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Role } from '@/lib/api';
import { isActivePath, SETTINGS_GROUP_LABEL, settingsFor, type SettingsItem } from '@/lib/nav';
import { useBookingOn } from '@/lib/use-booking';
import { useMe } from './shell';
import styles from './settings-nav.module.css';

/** กลุ่มที่มีหน้าให้สิทธิ์นี้ เรียงตาม SETTINGS_NAV · เมนูของฟีเจอร์ที่ร้านไม่ได้ใช้ (หน้าจองปิด) ไม่แสดง */
export function settingsGroups(role: Role, opts: { booking?: boolean } = {}): Array<{ key: SettingsItem['group']; label: string; items: SettingsItem[] }> {
  const out: Array<{ key: SettingsItem['group']; label: string; items: SettingsItem[] }> = [];
  for (const s of settingsFor(role, opts)) {
    const g = out.find((x) => x.key === s.group);
    if (g) g.items.push(s);
    else out.push({ key: s.group, label: SETTINGS_GROUP_LABEL[s.group], items: [s] });
  }
  return out;
}

/** เมนูย่อยของตั้งค่า (mock settings แบบ 1): คอม = แถบซ้ายของหน้า · มือถือ = รายการในหน้า /settings */
export function SettingsMenu({ role, variant, values }: { role: Role; variant: 'side' | 'list'; /** ค่าปัจจุบันย่อๆ ใต้ชื่อเมนู (แทนคำอธิบาย) */ values?: Record<string, string> }) {
  const pathname = usePathname();
  const { me } = useMe();
  const booking = useBookingOn(me.org.id);
  const main = settingsGroups(role, { booking });
  const row = (s: SettingsItem) => (
    <Link key={s.href} href={s.href} className={styles.item} aria-current={isActivePath(pathname, s.href) ? 'page' : undefined}>
      <span className={styles.t}>
        {s.label}
        <small>{values?.[s.href] ?? s.hint}</small>
      </span>
      {s.ownerOnly && <span className={styles.own}>เจ้าของ</span>}
      {variant === 'list' && <span className={styles.chev} aria-hidden="true">›</span>}
    </Link>
  );
  return (
    <nav className={variant === 'side' ? styles.side : styles.list} aria-label="เมนูตั้งค่า">
      {variant === 'side' && <h2 className={styles.title}>ตั้งค่า</h2>}
      {main.map((g) => (
        <div key={g.key} className={styles.group}>
          <div className={styles.gh}>{g.label}</div>
          {g.items.map(row)}
        </div>
      ))}
    </nav>
  );
}
