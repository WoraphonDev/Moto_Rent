'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Segmented } from '@/components/motion';
import { useMe } from '@/components/shell';
import { LoadFailed, Notice, useLoad } from '@/components/ui';
import { api, ApiError, type CustomerSummary } from '@/lib/api';
import {
  CHANNEL_NAME,
  DRAFT_REASON,
  SEND_ERROR,
  chatApi,
  type ChatMessage,
  type ChatSummary,
  type ConversationDetail,
  type ConversationRow,
  type DraftResult,
  type QuickReply,
} from '@/lib/api-chat';
import { resizeImage } from '@/lib/api-p1';
import { dateTimeText, newId, timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './inbox.module.css';
import { countryName } from '@rental/core';

type Filter = 'waiting' | 'all' | 'mine' | 'done';
const TABS: Array<[Filter, string]> = [
  ['waiting', 'ยังไม่ตอบ'],
  ['all', 'ทั้งหมด'],
  ['mine', 'ที่ฉันดูแล'],
  ['done', 'ปิดเรื่องแล้ว'],
];
/** รอตอบนานเท่าไร (ป้ายในรายการ ตาม mock) */
function waitText(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `รอ ${min} นาที`;
  const h = Math.floor(min / 60);
  return h < 24 ? `รอ ${h} ชม.` : `รอ ${Math.floor(h / 24)} วัน`;
}
const isMobile = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
const THAI = /[ก-๛]/;
const initials = (name: string | null) => (name?.trim() ? [...name.trim()][0]!.toUpperCase() : '?');

/** ADR 0003 · กล่องแชตรวม LINE OA + Messenger (ทุกคนในร้านเห็น/ตอบได้) */
export default function InboxPage() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}

function Inbox() {
  const params = useSearchParams();
  const router = useRouter();
  const { me } = useMe();
  const selected = params.get('c');
  const [filter, setFilter] = useState<Filter>('waiting');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const list = useLoad(() => chatApi.list(filter, term), [filter, term], `chat-list:${filter}:${term}`);
  const summary = useLoad(() => chatApi.summary(), []);
  const reloadList = list.reload;
  const reloadSummary = summary.reload;
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void reloadList();
        void reloadSummary();
      }
    }, 15_000);
    return () => clearInterval(t);
  }, [reloadList, reloadSummary]);

  const open = (id: string | null) => router.replace(id ? `/inbox?c=${id}` : '/inbox', { scroll: false });
  // คอม: ยังไม่ได้เลือก = เปิดแชตแรกให้เลย (กลางจอไม่โล่ง) · มือถือ: แสดงรายการก่อน
  const first = list.data?.rows[0]?.id;
  useEffect(() => {
    if (!selected && first && !isMobile()) open(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, first]);
  const s = summary.data;
  const noChannels = s && !s.channels.line && !s.channels.messenger;
  // ร้านที่ใช้ช่องทางเดียว (เช่น LINE อย่างเดียว) ไม่ต้องมีป้าย L/M ทุกแชต
  const oneChannel = !!s && Object.keys(s.channels).length === 1;

  // ยังไม่เคยเชื่อมช่องทางไหนเลย = ยังไม่มีแชตให้ดู · แสดงการ์ดเดียวแทนกล่องค้นหา/แท็บ/ช่องว่างกลางจอ
  if (noChannels)
    return (
      <div className={`card card-body ${styles.setup}`}>
        <h1>แชตลูกค้า</h1>
        <p className="muted">รวมแชต LINE OA และ Facebook Messenger ของร้านไว้ที่เดียว ทุกคนในร้านเห็นและตอบได้ · ยังไม่ได้เชื่อมช่องทาง</p>
        {me.role === 'owner' ? (
          <Link href="/settings/chat" className="btn btn-primary">
            เชื่อมช่องทางแชต
          </Link>
        ) : (
          <p className="muted">ให้เจ้าของร้านเชื่อมที่ ตั้งค่า › ช่องทางแชต</p>
        )}
      </div>
    );

  return (
    <div className={styles.page} data-open={selected ? '' : undefined}>
      <section className={styles.listCol} aria-label="รายการแชต">
        <div className={styles.listHead}>
          <h1>
            แชตลูกค้า {s && s.waiting > 0 && <span className="badge badge-warn">{s.waiting} รอตอบ</span>}
          </h1>
          {s?.channels.line && <QuotaMeter s={s} />}
          <input className="input" type="search" placeholder="ค้นชื่อลูกค้า" aria-label="ค้นชื่อลูกค้า" value={q} onChange={(e) => setQ(e.target.value)} />
          <Segmented label="กรองแชต" value={filter} onChange={setFilter} options={TABS.map(([value, label]) => ({ value, label }))} />
        </div>
        {list.error && !list.data ? (
          <div style={{ padding: 12 }}>
            <LoadFailed what="แชต" error={list.error} onRetry={() => void list.reload()} />
          </div>
        ) : (
          <ul className={styles.list}>
            {list.data?.rows.length === 0 && (
              <li style={{ padding: 16 }} className="muted">
                ไม่มีแชตในกลุ่มนี้
              </li>
            )}
            {list.data?.rows.map((c) => (
              <li key={c.id}>
                <ConvItem c={c} current={c.id === selected} showChannel={!oneChannel} onOpen={() => open(c.id)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {selected ? (
        <Thread
          key={selected}
          id={selected}
          summary={s}
          onBack={() => open(null)}
          onChanged={() => {
            void list.reload();
            void summary.reload();
          }}
        />
      ) : (
        <section className={styles.thread} aria-label="แชต">
          <div className={styles.emptyThread}>เลือกแชตทางซ้ายเพื่อเปิดอ่านและตอบ</div>
        </section>
      )}
    </div>
  );
}

function QuotaMeter({ s }: { s: ChatSummary }) {
  const pct = s.line.quota > 0 ? Math.min(100, Math.round((s.line.used / s.line.quota) * 100)) : 100;
  return (
    <div className={styles.meter}>
      <span>
        LINE ใช้ไป {s.line.used}/{s.line.quota} เดือนนี้
      </span>
      <span className={styles.bar} data-level={s.line.level} role="img" aria-label={`ใช้ไป ${pct}%`}>
        <span style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

function ConvItem({ c, current, showChannel = true, onOpen }: { c: ConversationRow; current: boolean; showChannel?: boolean; onOpen: () => void }) {
  const name = c.customer?.fullName ?? c.displayName ?? 'ลูกค้า';
  return (
    <button type="button" className={styles.conv} aria-current={current} data-unread={c.unread > 0 || undefined} onClick={onOpen}>
      <span className={styles.pic} aria-hidden="true">
        {initials(name)}
        {showChannel && (
          <span className={styles.ch} data-p={c.provider}>
            {c.provider === 'line' ? 'L' : 'M'}
          </span>
        )}
      </span>
      <span style={{ minWidth: 0 }}>
        <span className={styles.name} style={{ display: 'block' }}>
          {name}
          <span className="sr-only"> · {CHANNEL_NAME[c.provider]}</span>
        </span>
        <span className={styles.preview} style={{ display: 'block' }}>
          {c.lastDirection === 'out' ? 'คุณ: ' : ''}
          {c.preview || '…'}
        </span>
        {(c.assignedTo || c.disputeOpen || c.rental?.status === 'active') && (
          <span className={styles.tags}>
            {c.assignedTo && <span className="badge badge-info">{c.assignedTo.displayName} ดูแล</span>}
            {c.disputeOpen && <span className="badge badge-danger">ข้อพิพาท</span>}
            {c.rental?.status === 'active' && <span className="badge badge-ok">มีสัญญาเปิดอยู่</span>}
          </span>
        )}
      </span>
      <span className={styles.end}>
        <span>{timeText(c.lastMessageAt)}</span>
        {c.status === 'open' && c.lastDirection === 'in' && c.lastInboundAt && <span className="badge badge-warn">{waitText(c.lastInboundAt)}</span>}
        {c.unread > 0 && (
          <span className={styles.unread} aria-label={`ยังไม่อ่าน ${c.unread}`}>
            {c.unread > 99 ? '99+' : c.unread}
          </span>
        )}
      </span>
    </button>
  );
}

function Thread({ id, summary, onBack, onChanged }: { id: string; summary: ChatSummary | null; onBack: () => void; onChanged: () => void }) {
  const { me } = useMe();
  const d = useLoad(() => chatApi.detail(id), [id]);
  // สวิตช์ "แปลเป็นไทย": ตั้งต้นตามค่าตั้งร้าน (เปิด) · เปิด = แปลข้อความลูกค้าต่างชาติให้ทันที
  const [showTr, setShowTr] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'danger'; text: string } | null>(null);
  const msgsRef = useRef<HTMLDivElement>(null);
  const reload = d.reload;
  const lastCount = useRef(0);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 8_000);
    return () => clearInterval(t);
  }, [reload]);

  // มือถือ: เปิดแชตแล้วซ่อนแถบเมนูล่าง (ไม่ทับช่องพิมพ์ · เหมือนหน้าปล่อยเช่า)
  useEffect(() => {
    document.body.dataset.chatThread = '';
    return () => {
      delete document.body.dataset.chatThread;
    };
  }, []);

  // เปิดแชต = อ่านแล้ว
  const unread = d.data?.conversation.unread ?? 0;
  useEffect(() => {
    if (unread > 0) void chatApi.read(id).then(onChanged, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread]);

  // ข้อความใหม่ = เลื่อนลงล่างสุด
  const count = d.data?.messages.length ?? 0;
  useEffect(() => {
    if (count !== lastCount.current && msgsRef.current) msgsRef.current.scrollTop = msgsRef.current.scrollHeight;
    lastCount.current = count;
  }, [count]);

  // ตั้ง "แปลอัตโนมัติ" ไว้ = แปลข้อความลูกค้าที่ยังไม่แปลให้ (สูงสุด 5 ข้อความล่าสุดต่อครั้ง)
  const data = d.data;
  const trOn = showTr ?? data?.translate.autoIncoming ?? true;
  const autoKey = data ? `${data.conversation.id}:${data.messages.length}:${trOn}` : '';
  useEffect(() => {
    if (!data?.translate.available || !trOn || !data.conversation.foreign) return;
    const todo = data.messages.filter((m) => m.direction === 'in' && m.kind === 'text' && !m.translatedText && m.body && !THAI.test(m.body)).slice(-10);
    if (!todo.length) return;
    let stop = false;
    (async () => {
      for (const m of todo) {
        if (stop) return;
        try {
          const r = await chatApi.translateMessage(m.id);
          d.setData((prev) => (prev ? { ...prev, messages: prev.messages.map((x) => (x.id === r.id ? { ...x, translatedText: r.translatedText } : x)) } : prev));
        } catch {
          return;
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey]);

  if (d.error && !data) {
    return (
      <section className={styles.thread}>
        <div style={{ padding: 12 }}>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            ‹ กลับ
          </button>
          <LoadFailed what="แชต" error={d.error} onRetry={() => void d.reload()} />
        </div>
      </section>
    );
  }
  if (!data) {
    return (
      <section className={styles.thread}>
        <div className={styles.emptyThread}>กำลังโหลด…</div>
      </section>
    );
  }
  const c = data.conversation;
  const name = c.customer?.fullName ?? c.displayName ?? 'ลูกค้า';
  const mine = c.assignedTo === me.user.id;

  async function patch(p: Record<string, unknown>, ok?: string) {
    setNotice(null);
    try {
      await chatApi.update(id, p);
      await d.reload();
      onChanged();
      if (ok) setNotice({ kind: 'ok', text: ok });
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  async function translateOne(m: ChatMessage) {
    try {
      const r = await chatApi.translateMessage(m.id);
      d.setData((prev) => (prev ? { ...prev, messages: prev.messages.map((x) => (x.id === r.id ? { ...x, translatedText: r.translatedText } : x)) } : prev));
    } catch (e) {
      setNotice({ kind: 'warn', text: messageFor(e) });
    }
  }

  return (
    <>
      <section className={styles.thread} aria-label={`แชตกับ ${name}`}>
        <div className={styles.threadHead}>
          <button type="button" className={`btn btn-sm ${styles.back}`} onClick={onBack} aria-label="กลับไปรายการแชต">
            ‹
          </button>
          <span className={styles.pic} aria-hidden="true">
            {initials(name)}
          </span>
          <div className={styles.who}>
            <b>{name}</b>
            <span>
              {CHANNEL_NAME[c.provider]}
              {c.displayName && c.customer ? ` · ชื่อในแชต ${c.displayName}` : ''}
              {c.foreign ? ' · ลูกค้าต่างชาติ' : ''}
            </span>
          </div>
          <div className={styles.acts}>
            {c.foreign && data.translate.available && (
              <label className="check" style={{ fontSize: 13 }}>
                <input type="checkbox" checked={trOn} onChange={(e) => setShowTr(e.target.checked)} />
                แปลเป็นไทย
              </label>
            )}
            <button type="button" className={`btn btn-sm ${mine ? '' : 'btn-primary'}`} onClick={() => void patch({ assignedTo: mine ? null : me.user.id })}>
              {mine ? 'ฉันดูแลอยู่ · ปล่อย' : 'รับเรื่อง'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void patch({ status: c.status === 'open' ? 'done' : 'open' }, c.status === 'open' ? 'ปิดเรื่องแล้ว' : 'เปิดเรื่องอีกครั้งแล้ว')}>
              {c.status === 'open' ? 'ปิดเรื่อง' : 'เปิดเรื่องอีกครั้ง'}
            </button>
          </div>
        </div>
        {notice && (
          <div style={{ padding: '8px 12px 0' }}>
            <Notice notice={notice} />
          </div>
        )}
        <div className={styles.msgs} ref={msgsRef} aria-live="polite">
          <span className={styles.retention}>เก็บข้อความ 3 เดือน · แชตที่ผูกกับสัญญาที่ยังเปิดหรือมีข้อพิพาท เก็บจนปิดแล้วนับ 3 เดือน</span>
          {data.messages.map((m) => (
            <Message key={m.id} m={m} foreign={c.foreign} showTr={trOn} canTranslate={data.translate.available} onTranslate={() => {
                setShowTr(true);
                void translateOne(m);
              }} />
          ))}
        </div>
        <Composer detail={data} summary={summary} onSent={() => void d.reload().then(onChanged)} />
      </section>
      <Side detail={data} onPatch={patch} />
    </>
  );
}

function Message({ m, foreign, showTr, canTranslate, onTranslate }: { m: ChatMessage; foreign: boolean; showTr: boolean; canTranslate: boolean; onTranslate: () => void }) {
  const failed = m.status === 'failed';
  const body =
    m.kind === 'text' ? (
      m.body
    ) : m.kind === 'image' && m.hasContent ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className={styles.img} src={`/api/v1/chat/messages/${m.id}/content`} alt={m.direction === 'in' ? 'รูปจากลูกค้า' : 'รูปที่ร้านส่ง'} loading="lazy" />
    ) : m.kind === 'sticker' ? (
      '[สติกเกอร์]'
    ) : m.kind === 'image' ? (
      '[รูปภาพ · เปิดดูในแอปของช่องทาง]'
    ) : (
      '[ข้อความชนิดที่ยังแสดงไม่ได้ · เปิดดูในแอปของช่องทาง]'
    );
  const needsTr = m.direction === 'in' && m.kind === 'text' && foreign && !THAI.test(m.body);
  return (
    <div className={styles.m} data-dir={m.direction} data-failed={failed || undefined}>
      <div className={styles.bub}>
        {body}
        {needsTr && showTr && m.translatedText && (
          <span className={styles.tr}>
            <i>แปลเป็นไทย</i>
            {m.translatedText}
          </span>
        )}
      </div>
      {m.direction === 'out' && m.originalText && <span className={styles.orig}>พิมพ์ไว้ว่า: {m.originalText}</span>}
      <span className={styles.meta}>
        {timeText(m.createdAt)}
        {m.direction === 'auto' && ' · ตอบรับอัตโนมัติ (ฟรี)'}
        {m.direction === 'out' && m.lang === 'en' && m.originalText && ' · แปลจากไทย'}
        {m.direction === 'out' && m.status === 'sent' && (m.via === 'reply' ? ' · ส่งแล้ว (ฟรี)' : m.via === 'push' ? ' · ส่งแล้ว (ใช้โควตา 1)' : ' · ส่งแล้ว')}
        {m.status === 'sending' && ' · กำลังส่ง…'}
        {needsTr && canTranslate && !m.translatedText && (
          <>
            {' · '}
            <button type="button" className={styles.linkBtn} onClick={onTranslate}>
              แปล
            </button>
          </>
        )}
      </span>
      {failed && <span className={styles.err}>{SEND_ERROR[m.errorCode ?? ''] ?? 'ไม่ได้ส่ง ลองใหม่'}</span>}
    </div>
  );
}

function Composer({ detail, summary, onSent }: { detail: ConversationDetail; summary: ChatSummary | null; onSent: () => void }) {
  const c = detail.conversation;
  const [text, setText] = useState('');
  const [lang, setLang] = useState<'th' | 'en'>(c.foreign ? 'en' : 'th');
  const [draft, setDraft] = useState<DraftResult | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [editEn, setEditEn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // clientId เดิมจนกว่าส่งสำเร็จหรือแก้ข้อความ (กดซ้ำตอนเน็ตหลุด = ไม่ส่งซ้ำ)
  const clientId = useRef(newId());
  const seq = useRef(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  // ปุ่มด่วน (ยอดบิล · เวลาคืน · ตำแหน่งร้าน · รถว่าง + ราคา) · ระบบเติมข้อความให้ พนักงานแก้แล้วกดส่งเอง
  const [quick, setQuick] = useState<{ lang: 'th' | 'en'; items: QuickReply[] } | null>(null);
  // ข้อความจากปุ่มด่วนเป็นภาษาของลูกค้าอยู่แล้ว = ส่งตามนั้น ไม่ร่างคำแปลซ้ำ (ชื่อร้าน/ที่อยู่ภาษาไทยปนได้)
  const [quickLang, setQuickLang] = useState<'th' | 'en' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // ส่งรูป: ย่อที่เครื่องก่อน (LINE รับรูปตัวอย่างไม่เกิน 1 MB) · ย่อแล้วยังใหญ่ = ลดอีกขั้น
  async function sendPhoto(file: File) {
    setBusy(true);
    setError(null);
    const id = newId();
    try {
      let blob = await resizeImage(file, 1600, 0.8);
      if (blob.size > 1_000_000) blob = await resizeImage(file, 1200, 0.7);
      if (blob.size > 1_000_000) throw new ApiError(413, 'image_too_large');
      const r = await chatApi.sendImage(c.id, blob, id);
      if (r.status === 'failed') setError(SEND_ERROR[r.errorCode ?? ''] ?? 'ส่งรูปไม่ได้ ลองใหม่');
      onSent();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'image_unreadable' ? 'เปิดรูปนี้ไม่ได้ · ลองถ่ายใหม่หรือเลือกรูป JPG/PNG' : e instanceof ApiError && e.code === 'image_too_large' ? 'รูปใหญ่เกินไป · ลองรูปอื่น' : messageFor(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let alive = true;
    setQuick(null);
    chatApi
      .quick(c.id)
      .then((r) => alive && setQuick(r))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [c.id, c.rental?.id, c.customer?.id, c.foreign]);
  // ช่องพิมพ์ขยายตามข้อความ (สูงสุดประมาณ 6 บรรทัด)
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`;
  }, [text]);

  // พนักงานสลับไทย/ต่างชาติ = เปลี่ยนภาษาตั้งต้นของปุ่มส่งตาม
  useEffect(() => setLang(c.foreign ? 'en' : 'th'), [c.foreign]);

  const typedThai = quickLang ? quickLang === 'th' : THAI.test(text);
  const wantsDraft = c.foreign && detail.translate.available && typedThai && !quickLang;

  useEffect(() => {
    setEditEn(null);
    if (!wantsDraft) {
      setDraft(null);
      return;
    }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setDrafting(true);
      try {
        const r = await chatApi.draft(c.id, text);
        if (mine === seq.current) setDraft(r);
      } catch (e) {
        if (mine === seq.current) setDraft({ translated: null, defaultSend: 'th', reason: e instanceof ApiError ? e.code : 'translate_unavailable' });
      } finally {
        if (mine === seq.current) setDrafting(false);
      }
    }, 700);
    return () => clearTimeout(t);
  }, [text, wantsDraft, c.id]);

  const english = editEn ?? draft?.translated ?? null;
  const foreignMode = c.foreign;
  // ลูกค้าต่างชาติ + พิมพ์ไทย + เลือกส่งอังกฤษ = ต้องมีคำแปลก่อน
  const sendEnglishTranslated = foreignMode && lang === 'en' && typedThai;
  const canSendNow = !!text.trim() && !busy && c.canSend && (!sendEnglishTranslated || !!english?.trim());

  async function submit() {
    if (!canSendNow) return;
    setBusy(true);
    setError(null);
    try {
      const body = sendEnglishTranslated ? { clientId: clientId.current, text: english!.trim(), lang: 'en' as const, originalText: text.trim() } : { clientId: clientId.current, text: text.trim(), lang: (typedThai ? 'th' : 'en') as 'th' | 'en' };
      const r = await chatApi.send(c.id, body);
      if (r.status === 'failed') {
        setError(SEND_ERROR[r.errorCode ?? ''] ?? 'ไม่ได้ส่ง ลองใหม่');
        clientId.current = newId();
      } else {
        setText('');
        setQuickLang(null);
        setDraft(null);
        setEditEn(null);
        clientId.current = newId();
      }
      onSent();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  // แถบสถานะช่องทาง (mock): LINE = โควตา/ตอบฟรี · Messenger = กรอบ 24 ชม.
  let bar: { level: 'ok' | 'warn' | 'full' | 'closed'; text: string } | null = null;
  if (detail.channel.status !== 'active') bar = { level: 'closed', text: 'ช่องทางนี้เลิกเชื่อมแล้ว · ส่งจากที่นี่ไม่ได้' };
  else if (c.provider === 'messenger') {
    bar = c.canSend
      ? { level: 'ok', text: `Messenger: ตอบได้ถึง ${c.messengerWindowUntil ? dateTimeText(c.messengerWindowUntil) : '-'} (24 ชม. หลังลูกค้าทักล่าสุด)` }
      : { level: 'closed', text: 'Messenger: เกิน 24 ชม. หลังลูกค้าทักล่าสุด · ส่งไม่ได้จนกว่าลูกค้าจะทักใหม่ · โทรหรือติดต่อทางอื่นแทน' };
  } else if (summary) {
    const left = Math.max(0, summary.line.quota - summary.line.used);
    bar = c.freeReplyUntil
      ? { level: 'ok', text: 'LINE: ลูกค้าเพิ่งทัก · ตอบตอนนี้ฟรี ไม่ใช้โควตา' }
      : summary.line.level === 'full'
        ? { level: 'full', text: `LINE: โควตาเดือนนี้หมด (${summary.line.used}/${summary.line.quota}) · ตอบฟรีในแอป LINE OA แทน` }
        : { level: summary.line.level, text: `LINE: ส่งจากที่นี่ใช้โควตา 1 · ใช้ไป ${summary.line.used}/${summary.line.quota} เดือนนี้ (เหลือ ${left})` };
  }
  const lineFull = c.provider === 'line' && !c.freeReplyUntil && summary?.line.level === 'full';

  return (
    <div className={styles.dock}>
      {bar && (
        <div className={styles.win} data-level={bar.level} role="status">
          <span style={{ flex: 1 }}>{bar.text}</span>
          {c.provider === 'line' && (
            <a href="https://chat.line.biz/" target="_blank" rel="noopener noreferrer">
              ตอบฟรีในแอป LINE OA ↗
            </a>
          )}
        </div>
      )}
      {c.canSend && !lineFull && (
        <form
          className={styles.compose}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {quick && quick.items.length > 0 && (
            <div className={styles.quick} role="group" aria-label="ปุ่มด่วน">
              {quick.items.map((q) => (
                <button
                  key={q.key}
                  type="button"
                  className={styles.qbtn}
                  onClick={() => {
                    // ช่องว่าง = ใส่แทน · มีข้อความอยู่แล้ว = ต่อท้ายบรรทัดใหม่
                    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${q.text}` : q.text).slice(0, 2000));
                    setQuickLang((cur) => (text.trim() && !cur ? null : quick.lang));
                    clientId.current = newId();
                    ta.current?.focus();
                  }}
                >
                  {q.label}
                </button>
              ))}
            </div>
          )}
          <div className={styles.box}>
            <textarea
              ref={ta}
              rows={1}
              className="input"
              aria-label="พิมพ์ข้อความตอบลูกค้า"
              placeholder={foreignMode ? 'พิมพ์ภาษาไทยได้เลย ระบบร่างอังกฤษให้' : 'พิมพ์ตอบ'}
              value={text}
              maxLength={2000}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value.trim()) setQuickLang(null);
                clientId.current = newId();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/heic,image/webp"
              hidden
              aria-label="เลือกรูปที่จะส่ง"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void sendPhoto(f);
              }}
            />
            <button type="button" className={`btn ${styles.attach}`} disabled={busy} onClick={() => fileRef.current?.click()} aria-label="ส่งรูป" title="ส่งรูป">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <circle cx="9" cy="10" r="1.6" />
                <path d="m21 16-5-5-8 8" />
              </svg>
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSendNow} aria-busy={busy || undefined}>
              {busy ? 'กำลังส่ง…' : foreignMode && typedThai ? (lang === 'en' ? 'ส่งอังกฤษ' : 'ส่งไทย') : 'ส่ง'}
            </button>
          </div>
          {foreignMode && typedThai && (
            <>
              <div className={styles.lang}>
                <Segmented
                  label="ภาษาที่จะส่ง"
                  value={lang}
                  onChange={setLang}
                  options={[
                    { value: 'en', label: 'ส่งอังกฤษ' },
                    { value: 'th', label: 'ส่งไทย' },
                  ]}
                />
              </div>
              {lang === 'en' ? (
                <div className={styles.previewBox}>
                  <span className={styles.k}>
                    <span>ลูกค้าจะได้รับ (แปลอัตโนมัติ)</span>
                    {english && editEn === null && (
                      <button type="button" className={styles.linkBtn} onClick={() => setEditEn(english)}>
                        แก้คำแปล
                      </button>
                    )}
                  </span>
                  {editEn !== null ? (
                    <textarea className="input" aria-label="แก้คำแปลภาษาอังกฤษ" value={editEn} maxLength={2000} onChange={(e) => setEditEn(e.target.value)} style={{ width: '100%', minHeight: 60 }} />
                  ) : drafting && !english ? (
                    <span className="muted">กำลังแปล…</span>
                  ) : english ? (
                    english
                  ) : (
                    <span className="muted">{DRAFT_REASON[draft?.reason ?? ''] ?? (detail.translate.available ? 'กำลังแปล…' : 'ยังไม่ได้เปิดบริการแปล')} · เลือก “ส่งไทย” ได้</span>
                  )}
                </div>
              ) : (
                <div className={styles.previewBox} data-th="">
                  <span className={styles.k}>
                    <span>ลูกค้าจะได้รับภาษาไทยตามที่พิมพ์ · ไม่แปล</span>
                  </span>
                  {text}
                </div>
              )}
            </>
          )}
          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function Side({ detail, onPatch }: { detail: ConversationDetail; onPatch: (p: Record<string, unknown>, ok?: string) => Promise<void> }) {
  const c = detail.conversation;
  const [picking, setPicking] = useState(false);
  const [term, setTerm] = useState(c.displayName ?? '');
  const [found, setFound] = useState<CustomerSummary[] | null>(null);
  const search = useCallback(async (q: string) => {
    if (q.trim().length < 2) return setFound(null);
    try {
      setFound((await api.get<CustomerSummary[]>(`/v1/customers?q=${encodeURIComponent(q.trim())}`)).data.slice(0, 8));
    } catch {
      setFound([]);
    }
  }, []);
  useEffect(() => {
    if (!picking) return;
    const t = setTimeout(() => void search(term), 250);
    return () => clearTimeout(t);
  }, [term, picking, search]);
  const langLabel = useMemo(() => (c.langOverride === 'thai' ? 'ไทย (ตั้งเอง)' : c.langOverride === 'foreign' ? 'ต่างชาติ (ตั้งเอง)' : c.foreign ? 'ต่างชาติ (ดูจากข้อความ)' : 'ไทย (ดูจากข้อความ)'), [c.langOverride, c.foreign]);

  return (
    <aside className={styles.side} aria-label="ข้อมูลลูกค้า">
      <div className={styles.sec}>
        <h3>ลูกค้า</h3>
        {c.customer ? (
          <>
            <b>{c.customer.fullName}</b>
            <dl className={styles.kv}>
              {c.customer.phone && (
                <>
                  <dt>โทร</dt>
                  <dd>
                    <a href={`tel:${c.customer.phone}`}>{c.customer.phone}</a>
                  </dd>
                </>
              )}
              <dt>ช่องทาง</dt>
              <dd>{CHANNEL_NAME[c.provider]}</dd>
            </dl>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Link className="btn btn-sm" href={`/customers/${c.customer.id}`}>
                ดูโปรไฟล์
              </Link>
              <button type="button" className="btn btn-sm" onClick={() => void onPatch({ customerId: null }, 'เลิกผูกลูกค้าแล้ว')}>
                เลิกผูก
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="muted" style={{ fontSize: 13.5 }}>
              ยังไม่รู้ว่าเป็นลูกค้าคนไหน · {c.provider === 'line' ? 'LINE ไม่ส่งเบอร์โทรมาให้ ' : ''}จับคู่เองจากชื่อ
            </span>
            {!picking ? (
              <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setPicking(true)}>
                เลือกลูกค้าเดิม
              </button>
            ) : (
              <>
                <input className="input" aria-label="ค้นลูกค้า" placeholder="ชื่อ เบอร์ ห้อง" value={term} onChange={(e) => setTerm(e.target.value)} autoFocus />
                {found && (
                  <ul className={styles.pick}>
                    {found.length === 0 && <li style={{ padding: 8 }} className="muted">ไม่พบ</li>}
                    {found.map((x) => (
                      <li key={x.id}>
                        <button
                          type="button"
                          onClick={async () => {
                            await onPatch({ customerId: x.id }, `ผูกกับ ${x.fullName} แล้ว`);
                            setPicking(false);
                          }}
                        >
                          {x.fullName}
                          <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                            {[x.phone, x.hotelRoom && `ห้อง ${x.hotelRoom}`, countryName(x.nationality)].filter(Boolean).join(' · ') || '—'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <Link className="btn btn-sm" href="/customers" style={{ alignSelf: 'flex-start' }}>
                  สร้างลูกค้าใหม่ในหน้าลูกค้า
                </Link>
              </>
            )}
          </>
        )}
      </div>
      <div className={styles.sec}>
        <h3>ภาษา</h3>
        <span style={{ fontSize: 13.5 }}>{langLabel}</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" aria-pressed={c.langOverride === 'thai'} onClick={() => void onPatch({ langOverride: c.langOverride === 'thai' ? null : 'thai' })}>
            ลูกค้าไทย
          </button>
          <button type="button" className="btn btn-sm" aria-pressed={c.langOverride === 'foreign'} onClick={() => void onPatch({ langOverride: c.langOverride === 'foreign' ? null : 'foreign' })}>
            ลูกค้าต่างชาติ
          </button>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          ต่างชาติ = พิมพ์ไทยได้ ระบบร่างอังกฤษให้ แล้วเลือกเองว่าจะส่งไทยหรืออังกฤษ
        </span>
      </div>
      <div className={styles.sec}>
        <h3>สัญญา</h3>
        {c.rental ? (
          <>
            <span style={{ fontSize: 13.5 }}>
              {c.rental.status === 'active' ? 'เปิดอยู่' : c.rental.status === 'returned' ? 'คืนแล้ว' : 'ยกเลิก'} · กำหนดคืน {dateTimeText(c.rental.dueAt)}
            </span>
            <Link className="btn btn-sm" href={`/rentals/${c.rental.id}`} style={{ alignSelf: 'flex-start' }}>
              ดูสัญญา
            </Link>
          </>
        ) : (
          <span className="muted" style={{ fontSize: 13.5 }}>
            ยังไม่ผูกกับสัญญา
          </span>
        )}
      </div>
      <div className={styles.sec}>
        <h3>ข้อพิพาท</h3>
        <span className="muted" style={{ fontSize: 12.5 }}>
          มีข้อพิพาท = เก็บแชตนี้ไว้จนปิด แล้วค่อยนับ 3 เดือน
        </span>
        <button type="button" className={`btn btn-sm ${c.disputeOpen ? 'btn-danger' : ''}`} style={{ alignSelf: 'flex-start' }} onClick={() => void onPatch({ disputeOpen: !c.disputeOpen }, c.disputeOpen ? 'ปิดข้อพิพาทแล้ว' : 'ทำเครื่องหมายข้อพิพาทแล้ว')}>
          {c.disputeOpen ? 'ปิดข้อพิพาท' : 'มีข้อพิพาท'}
        </button>
      </div>
    </aside>
  );
}
