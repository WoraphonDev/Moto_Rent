'use client';

import { Empty } from '@/components/ui';

/** /customers บนจอกว้าง: ยังไม่เลือกลูกค้า (มือถือแสดงเฉพาะรายชื่อ) */
export default function CustomersIndex() {
  return (
    <section className="card">
      <Empty>เลือกลูกค้าจากรายชื่อทางซ้ายเพื่อดูโปรไฟล์ · หรือกด “+ เพิ่มลูกค้า”</Empty>
    </section>
  );
}
