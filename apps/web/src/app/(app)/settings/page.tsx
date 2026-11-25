'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { SettingsMenu } from '@/components/settings-nav';
import { useMe } from '@/components/shell';
import { PageHeader } from '@/components/ui';
import { settingsFor } from '@/lib/nav';
import styles from './settings.module.css';

/** /settings · มือถือ = รายการหน้าย่อย · คอม = เปิดหน้าแรกที่สิทธิ์นี้เห็นให้เลย (เมนูย่อยอยู่ซ้ายแล้ว) */
export default function SettingsIndexPage() {
  const { me } = useMe();
  const router = useRouter();
  const items = settingsFor(me.role);
  const first = items[0]?.href;
  useEffect(() => {
    if (!first || typeof window === 'undefined' || !window.matchMedia) return;
    if (window.matchMedia('(min-width: 901px)').matches) router.replace(first);
  }, [first, router]);

  if (!items.length) return <p className="muted">สิทธิ์นี้ไม่มีหน้าตั้งค่า · ติดต่อเจ้าของร้านถ้าต้องการเปลี่ยนข้อมูลร้าน</p>;
  return (
    <>
      <PageHeader title="ตั้งค่า" />
      <div className={styles.indexList}>
        <SettingsMenu role={me.role} variant="list" />
      </div>
      <p className={styles.indexNote}>เลือกหัวข้อจากเมนูด้านซ้าย</p>
    </>
  );
}
