'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { practiceHiddenKey, type PracticeProgress } from '@/lib/practice';
import { readLocal, writeLocal } from '@/lib/storage';
import styles from './shop-setup.module.css';

/**
 * การ์ดชวนพนักงานฝึกปล่อยรถบนหน้าหลัก (ร้านเปิดใช้เอง ส่วนที่ 3) · ไม่บังคับ
 * ไม่แสดงเมื่อฝึกครบแล้ว หรือกดซ่อนในเครื่องนี้ · โหลดไม่ได้ = ไม่แสดง (ไม่บังหน้าหลัก)
 */
export function PracticeCard({ userId }: { userId: string }) {
  const [p, setP] = useState<PracticeProgress | null>(null);
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (readLocal(practiceHiddenKey(userId)) === '1') return;
    setHidden(false);
    api
      .get<PracticeProgress>('/v1/practice')
      .then((r) => setP(Array.isArray(r.data?.done) ? r.data : null))
      .catch(() => {});
  }, [userId]);
  if (hidden || !p || p.complete) return null;
  const started = p.done.length > 0;
  return (
    <section className={`card ${styles.slim}`} aria-label="ฝึกปล่อยรถ">
      <span>
        <b>{started ? `ฝึกปล่อยรถต่อ · ทำแล้ว ${p.done.length}/5 ขั้น` : 'ฝึกปล่อยรถ 1 รอบ · ประมาณ 10 นาที'}</b>
        <span className="muted"> · ใช้รถฝึกและลูกค้าตัวอย่าง ไม่คิดเงิน ไม่บันทึกสัญญาจริง</span>
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => {
          setHidden(true);
          writeLocal(practiceHiddenKey(userId), '1');
        }}
      >
        ไม่ใช่ตอนนี้
      </button>
      <Link href="/practice" className="btn btn-primary btn-sm">
        {started ? 'ฝึกต่อ' : 'เริ่มฝึก'}
      </Link>
    </section>
  );
}
