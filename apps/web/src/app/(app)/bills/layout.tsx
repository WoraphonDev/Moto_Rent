'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui';
import { BillsList } from './bills-list';
import styles from './bills.module.css';

/**
 * บิล (mock bills · คอมแบบ 1): รายการซ้าย บิลขวา · มือถือ: รายการ หรือบิล (แบบ 2 ใบเสร็จ + แผงจ่าย)
 * หน้าใบรับเงินพิมพ์ (/receipt) ไม่มีรายการ
 */
export default function BillsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname.includes('/receipt')) return <>{children}</>;
  const atIndex = pathname === '/bills';
  return (
    <div className={styles.page}>
      {/* มือถือ: หน้ารายละเอียดไม่ต้องมีหัวรายการ (มี ← กลับอยู่แล้ว) */}
      <div className={styles.head} data-index={atIndex || undefined}>
        <PageHeader title="บิล" />
      </div>
      <div className={styles.md} data-index={atIndex || undefined}>
        <div className={styles.masterCol}>
          <section className="card">
            <BillsList />
          </section>
        </div>
        <div className={styles.detailCol}>{children}</div>
      </div>
    </div>
  );
}
