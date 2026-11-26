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
      <div className={styles.md} data-index={atIndex || undefined}>
        {/* หัวอยู่ในตาราง md (เต็มความกว้าง): จอแคบเปิดรายละเอียด = หัว+รายการหายพร้อมกัน ตารางไม่ขยับขึ้น (จอไม่กระโดด) */}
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
        <div className={styles.masterCol}>
          <RentalsList />
        </div>
        {/* เปลี่ยนรายการ = เฉพาะฝั่งรายละเอียดจางเข้า 140ms · รายการซ้ายอยู่นิ่ง (ตำแหน่งเลื่อน/คำค้นหาคงอยู่) */}
        <div key={pathname} className={`${styles.detailCol} motion-swap`}>
          {children}
        </div>
      </div>
    </div>
  );
}
