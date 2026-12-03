'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { PageSkeleton } from '@/components/motion';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { SAFETY_NOTE, STATUS_BADGE, STATUS_LABEL, TOPIC_LABEL, type SupportStatus, type SupportTopic } from '@/lib/support';
import { Busy } from '@/components/busy';
import { HELP_ARTICLES } from '@/lib/help/articles';
import { hasQuery, searchHelp } from '@/lib/help/search';
import { HELP_GROUPS } from '@/lib/help/types';
import styles from './help.module.css';

interface CaseRow {
  id: string;
  number: string;
  topic: SupportTopic;
  status: SupportStatus;
  updatedAt: string;
  openedBy: string;
  lastFrom: string | null;
}

const TOPICS: SupportTopic[] = ['usage', 'billing', 'account', 'other'];

/**
 * SUP-01 · ขอความช่วยเหลือ (ทุกบทบาท · Q10 LINE เวลาทำการ) · โต้แย้งบิลเปิดจากหน้าบิล (BIL-04)
 * ร้านเปิดใช้เอง ส่วนที่ 4: ช่องค้นและบทความขึ้นก่อน · ยังไม่เจอคำตอบค่อยส่งเรื่อง (ย้ายไปล่าง)
 */
export default function HelpPage() {
  const router = useRouter();
  const contact = useLoad(() => api.get<{ line: string | null; hours: string }>('/v1/support/contact').then((r) => r.data));
  const cases = useLoad(() => api.get<{ rows: CaseRow[] }>('/v1/support/cases').then((r) => r.data.rows));
  const [topic, setTopic] = useState<SupportTopic>('usage');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const found = useMemo(() => searchHelp(HELP_ARTICLES, q), [q]);
  const anyDraft = HELP_ARTICLES.some((a) => a.draft);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (body.trim().length < 10) return setError('เล่าปัญหาอย่างน้อย 10 ตัวอักษร');
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<{ id: string }>('/v1/support/cases', { topic, body: body.trim() });
      router.push(`/help/${data.id}`);
    } catch (err) {
      setError(messageFor(err));
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <PageHeader kicker="ตั้งค่า" title="ช่วยเหลือ" />
      <div className={styles.search}>
        <input
          id="help-search"
          type="search"
          className="input"
          placeholder="พิมพ์สิ่งที่อยากทำ เช่น ต่อเวลา ปิดกะ ลืมรหัส"
          aria-label="ค้นวิธีใช้"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {hasQuery(q) && <span className="muted">{found.length ? `พบ ${found.length} เรื่อง` : 'ไม่พบ'}</span>}
      </div>
      {anyDraft && <span className="muted" style={{ fontSize: 12.5 }}>บทความที่ติดป้าย “ร่าง” ยังรอเจ้าของระบบตรวจ · ถ้าไม่ตรงกับที่ระบบทำจริง ส่งเรื่องบอกทีมงานได้</span>}

      {hasQuery(q) ? (
        <section className="card" aria-label="ผลค้นหา">
          {found.length === 0 ? (
            <Empty>ไม่พบเรื่องที่ค้น · ลองคำอื่น หรือส่งเรื่องหาทีมงานด้านล่าง</Empty>
          ) : (
            <ul className={styles.results}>
              {found.map((a) => (
                <li key={a.slug}>
                  <Link href={`/help/guide/${a.slug}`}>
                    <b>{a.title}</b>
                    <span className="muted">{a.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className={styles.groups}>
          {HELP_GROUPS.map((g) => (
            <section key={g.key} className={`card ${styles.group}`} aria-labelledby={`hg-${g.key}`}>
              <h2 id={`hg-${g.key}`}>{g.title}</h2>
              <div className={styles.links}>
                {HELP_ARTICLES.filter((a) => a.group === g.key).map((a) => (
                  <Link key={a.slug} href={`/help/guide/${a.slug}`}>
                    {a.title}
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <h2 className={styles.sendH} id="send">
        ยังไม่เจอคำตอบ? ส่งเรื่องหาทีมงาน
      </h2>
      <section className="card">
        <div className="card-head">
          <h2>ติดต่อทีมผู้ให้บริการ</h2>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {contact.data ? (
            <>
              {/* ยังไม่ได้ตั้ง LINE ทีมงาน = ไม่ต้องโชว์ "ยังไม่ได้ตั้ง" (เหมือนหน้า landing) */}
              <span>
                {contact.data.line ? (
                  <>
                    LINE: <b>{contact.data.line}</b> ·{' '}
                  </>
                ) : null}
                เวลาทำการ {contact.data.hours} น.
              </span>
              <span className="muted" style={{ fontSize: 13 }}>
                {contact.data.line ? 'เรื่องด่วนทักทาง LINE · ' : ''}ส่งเรื่องจากหน้านี้จะมีประวัติให้ทั้งร้านเห็น
              </span>
            </>
          ) : (
            <span className="muted">กำลังโหลด…</span>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>ส่งเรื่องใหม่</h2>
        </div>
        <form className="card-body" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field">
            <label htmlFor="sup-topic">เรื่อง</label>
            <select id="sup-topic" className="input" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)}>
              {TOPICS.map((t) => (
                <option key={t} value={t}>
                  {TOPIC_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sup-body">เล่าปัญหา</label>
            <textarea id="sup-body" className="input" rows={5} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} aria-describedby="sup-safe" />
            <span className="muted" style={{ fontSize: 12, textAlign: 'right' }}>
              {body.length}/2000
            </span>
          </div>
          <div id="sup-safe" className="alert alert-warn">
            <span>{SAFETY_NOTE}</span>
          </div>
          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}
          <span className="muted" style={{ fontSize: 13 }}>
            โต้แย้งยอดค่าบริการ: เปิดจากหน้าใบแจ้งค่าบริการ (<Link href="/settings/billing">ค่าบริการระบบ</Link>)
          </span>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <Busy>กำลังส่ง…</Busy> : 'ส่งเรื่อง'}
          </button>
        </form>
      </section>

      {/* ยังไม่เคยส่งเรื่อง = ไม่ต้องมีการ์ดว่าง */}
      {!(cases.data && cases.data.length === 0) && (
      <section className="card">
        <div className="card-head">
          <h2>เรื่องที่ส่งแล้ว</h2>
        </div>
        {cases.error && <Notice notice={{ kind: 'danger', text: cases.error }} />}
        {!cases.data && !cases.error && <PageSkeleton />}
        {cases.data && cases.data.length === 0 && <Empty>ยังไม่มีเรื่อง</Empty>}
        {cases.data && cases.data.length > 0 && (
          <table className="table">
            <tbody>
              {cases.data.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/help/${c.id}`}>
                      <b>{c.number}</b> · {TOPIC_LABEL[c.topic] ?? c.topic}
                    </Link>
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {c.openedBy} · ล่าสุด {dateTimeText(c.updatedAt)}
                      {c.lastFrom === 'operator' && c.status !== 'closed' ? ' · ทีมงานตอบแล้ว' : ''}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <span className={`badge ${STATUS_BADGE[c.status]}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      )}
    </div>
  );
}
