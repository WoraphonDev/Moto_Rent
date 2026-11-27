'use client';

import Link from 'next/link';
import { useMe } from '@/components/shell';
import { PageHeader } from '@/components/ui';
import { ROLE_LABEL } from '@/lib/messages';
import { ICONS, NAV_GROUP_LABEL, navFor, settingsFor, type NavItem } from '@/lib/nav';
import { useBookingOn } from '@/lib/use-booking';
import styles from './more.module.css';

/** เมนูทั้งหมดบนมือถือ (แถบล่างมีที่แค่ 5 ช่อง) · จัดกลุ่มเดียวกับแถบเมนูบนคอม */
export default function MorePage() {
  const { me, logout } = useMe();
  const items = navFor(me.role, { booking: useBookingOn(me.org.id) });
  const groups: Array<{ label: string | null; items: NavItem[] }> = [];
  for (const n of items) {
    const label = NAV_GROUP_LABEL[n.group];
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  const link = (href: string, label: string, icon: React.ReactNode) => (
    <Link key={href} href={href} className={styles.row}>
      <span className={styles.icon}>{icon}</span>
      {label}
    </Link>
  );
  return (
    <div className={styles.page}>
      <PageHeader kicker={`${me.user.displayName} · ${ROLE_LABEL[me.role]}`} title="เมนู" />
      {groups.map((g) => (
        <section key={g.label ?? 'top'} className={styles.group}>
          {g.label && <h2 className={styles.gh}>{g.label}</h2>}
          <nav className="card motion-list" aria-label={g.label ?? 'เมนูหลัก'}>
            {g.items.map((n) => link(n.href, n.label, n.icon))}
          </nav>
        </section>
      ))}
      <nav className="card" aria-label="ตั้งค่าและช่วยเหลือ">
        {settingsFor(me.role).length > 0 && link('/settings', 'ตั้งค่า', ICONS.gear)}
        {link('/help', 'ขอความช่วยเหลือ', ICONS.help)}
      </nav>
      <button type="button" className="btn btn-block" onClick={logout}>
        ออกจากระบบ
      </button>
    </div>
  );
}
