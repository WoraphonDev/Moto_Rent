'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Modal } from '@/components/motion';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { CustomerForm, emptyCustomer, toPayload } from './customer-form';
import { CustomersList } from './customers-list';
import styles from './customers.module.css';

/**
 * ลูกค้า (mock customers แบบ 1): รายชื่อซ้าย โปรไฟล์ขวา ไม่เปลี่ยนหน้า
 * มือถือ: /customers = รายชื่อ · /customers/[id] = โปรไฟล์ (มี ← กลับ)
 */
export default function CustomersLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const atIndex = pathname === '/customers';
  return (
    <div className={styles.page}>
      <div className={styles.md} data-index={atIndex || undefined}>
        {/* หัวอยู่ในตาราง md (เต็มความกว้าง): จอแคบเปิดรายละเอียด = หัว+รายการหายพร้อมกัน ตารางไม่ขยับขึ้น (จอไม่กระโดด) */}
        <div className={styles.head} data-index={atIndex || undefined}>
          <PageHeader
            title="ลูกค้า"
            actions={
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                + เพิ่มลูกค้า
              </button>
            }
          />
        </div>
        <div className={styles.masterCol}>
          <CustomersList />
        </div>
        {/* เปลี่ยนรายการ = เฉพาะฝั่งรายละเอียดจางเข้า 140ms · รายการซ้ายอยู่นิ่ง (ตำแหน่งเลื่อน/คำค้นหาคงอยู่) */}
        <div key={pathname} className={`${styles.detailCol} motion-swap`}>
          {children}
        </div>
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} title="ลูกค้าใหม่" width={640}>
        <div className="dialog-body">
          <CustomerForm
            initial={emptyCustomer}
            submitLabel="บันทึกลูกค้า"
            onSubmit={async (v) => {
              const { data } = await api.post<{ id: string }>('/v1/customers', toPayload(v));
              setAdding(false);
              router.push(`/customers/${data.id}`);
            }}
          />
        </div>
      </Modal>
    </div>
  );
}
