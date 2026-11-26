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
      <div className={styles.md} data-index={atIndex || undefined}>
        {/* หัวอยู่ในตาราง md (เต็มความกว้าง): จอแคบเปิดรายละเอียด = หัว+รายการหายพร้อมกัน ตารางไม่ขยับขึ้น (จอไม่กระโดด) */}
        {/* มือถือ: หน้ารายละเอียดไม่ต้องมีหัวรายการ (มี ← กลับอยู่แล้ว) */}
        <div className={styles.head} data-index={atIndex || undefined}>
          <PageHeader title="บิล" />
        </div>
        <div className={styles.masterCol}>
          <BillsList />
        </div>
        {/* เปลี่ยนรายการ = เฉพาะฝั่งรายละเอียดจางเข้า 140ms · รายการซ้ายอยู่นิ่ง (ตำแหน่งเลื่อน/คำค้นหาคงอยู่) */}
        <div key={pathname} className={`${styles.detailCol} motion-swap`}>
          {children}
        </div>
      </div>
    </div>
  );
}
