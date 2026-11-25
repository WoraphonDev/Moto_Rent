'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui';
import { RentalsList } from './rentals-list';
import styles from './rentals.module.css';

/**
 * สัญญา / รับคืน (mock rentals แบบ 1): รายการซ้าย รายละเอียดขวา ไม่เปลี่ยนหน้า
 * มือถือ: /rentals = รายการ · /rentals/[id] = รายละเอียด (มี ← กลับ) · หน้าถ่ายรูปปล่อยรถเต็มจอ ไม่มีรายการ
 */
export default function RentalsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (/^\/rentals\/[^/]+\/release/.test(pathname)) return <>{children}</>;
  const atIndex = pathname === '/rentals';
  return (
    <div className={styles.page}>
      {/* มือถือ: หน้ารายละเอียดไม่ต้องมีหัวรายการ (มี ← กลับอยู่แล้ว) */}
      <div className={styles.head} data-index={atIndex || undefined}>
        <PageHeader
          title="สัญญา / รับคืน"
          actions={
            <Link className="btn btn-primary" href="/checkout">
              + ปล่อยเช่า
            </Link>
          }
        />
      </div>
      <div className={styles.md} data-index={atIndex || undefined}>
        <div className={styles.masterCol}>
          <RentalsList />
        </div>
        <div className={styles.detailCol}>{children}</div>
      </div>
    </div>
  );
}
