'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { LEGAL_DRAFTED_AT, LEGAL_IS_DRAFT, legalVersionLabel } from '@/lib/legal';
import styles from './legal-doc.module.css';

export interface LegalSection {
  id: string;
  title: string;
  body: ReactNode;
}

/** ช่องทางติดต่อ (Q10) · ไม่ต้องเข้าระบบ */
export function useSupportContact() {
  const [c, setC] = useState<{ line: string | null; hours: string } | null>(null);
  useEffect(() => {
    api.get<{ line: string | null; hours: string }>('/v1/support/contact').then((r) => setC(r.data)).catch(() => undefined);
  }, []);
  return c;
}

/** PUB-02 · โครงหน้าข้อกำหนด/ความเป็นส่วนตัว · สารบัญ + เนื้อหา · ป้าย "ร่าง" จนกว่า Zo ตรวจ (Q8) */
export function LegalDoc({ title, other, sections }: { title: string; other: { href: string; label: string }; sections: LegalSection[] }) {
  return (
    <main className={styles.wrap}>
      <header className={styles.top}>
        <Link href="/" className={styles.brand}>
          <span className="sun" aria-hidden="true" /> ระบบหลังร้าน
        </Link>
        <nav className={styles.links} aria-label="เอกสาร">
          <Link href={other.href}>{other.label}</Link>
          <Link href="/login">เข้าสู่ระบบ</Link>
        </nav>
      </header>
      <article className={styles.doc}>
        <h1>{title}</h1>
        <p className="muted">
          {legalVersionLabel()} · {LEGAL_IS_DRAFT ? `ร่างเมื่อ ${LEGAL_DRAFTED_AT} · ยังไม่มีผลบังคับจนกว่าจะประกาศฉบับจริง` : `มีผลตั้งแต่ ${LEGAL_DRAFTED_AT}`}
        </p>
        {LEGAL_IS_DRAFT && (
          <div className="alert alert-warn" role="note">
            <span>
              <b>ร่าง</b> · ข้อความนี้ยังรอเจ้าของระบบตรวจ และควรให้ผู้รู้กฎหมายอ่านก่อนใช้จริง · ตัวเลขระยะเก็บข้อมูลตรงกับที่ระบบทำอยู่จริง
            </span>
          </div>
        )}
        <nav className={`card ${styles.toc}`} aria-label="สารบัญ">
          <ol>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className={styles.section}>
            <h2>
              {i + 1}. {s.title}
            </h2>
            {s.body}
          </section>
        ))}
      </article>
    </main>
  );
}
