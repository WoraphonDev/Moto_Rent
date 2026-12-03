'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Empty, PageHeader } from '@/components/ui';
import { HELP_ARTICLES } from '@/lib/help/articles';
import { HELP_GROUPS } from '@/lib/help/types';
import styles from '../../help.module.css';

/** บทความช่วยเหลือเต็ม (mock "ร้านเปิดใช้เอง" ส่วนที่ 4) · เนื้อหาอยู่ในโค้ด ไม่ต้องโหลดจากระบบ */
export default function HelpArticlePage() {
  const { slug } = useParams<{ slug: string }>();
  const a = HELP_ARTICLES.find((x) => x.slug === slug);
  const back = (
    <Link href="/help" className="tap md-back" style={{ fontSize: 13 }}>
      ← ช่วยเหลือ
    </Link>
  );
  if (!a) {
    return (
      <div className={styles.page}>
        <PageHeader kicker={back} title="ไม่พบบทความ" />
        <section className="card">
          <Empty>บทความนี้อาจถูกย้ายแล้ว · ค้นจากหน้าช่วยเหลือได้</Empty>
        </section>
      </div>
    );
  }
  const group = HELP_GROUPS.find((g) => g.key === a.group)!;
  const related = HELP_ARTICLES.filter((x) => x.group === a.group && x.slug !== a.slug);
  return (
    <div className={styles.page}>
      <PageHeader kicker={back} title={a.title} />
      <article className={`card card-body ${styles.article}`}>
        <span className={styles.meta}>
          {group.title}
          {a.draft && <span className="badge badge-warn">ร่าง · รอเจ้าของระบบตรวจ</span>}
        </span>
        <p className={styles.summary}>{a.summary}</p>
        <h2 className={styles.h}>วิธีทำ</h2>
        <ol className={styles.steps}>
          {a.steps.map((s, i) => (
            <li key={i}>
              <b aria-hidden="true">{i + 1}</b>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        {a.notes && a.notes.length > 0 && (
          <>
            <h2 className={styles.h}>ควรรู้</h2>
            <ul className={styles.notes}>
              {a.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </>
        )}
      </article>
      {related.length > 0 && (
        <section className="card card-body">
          <h2 className={styles.h}>เรื่องอื่นใน {group.title}</h2>
          <div className={styles.links}>
            {related.map((r) => (
              <Link key={r.slug} href={`/help/guide/${r.slug}`}>
                {r.title}
              </Link>
            ))}
          </div>
        </section>
      )}
      <section className={`card ${styles.contact}`}>
        <span>
          <b>ยังไม่ได้คำตอบ?</b> <span className="muted">ส่งเรื่องหาทีมงานได้</span>
        </span>
        <Link className="btn" href="/help#send">
          ส่งเรื่อง
        </Link>
      </section>
    </div>
  );
}
