'use client';

/**
 * ADR 0004 ขั้น 3 · ช่องทางติดต่อลูกค้า (mock "ContactLine" · เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * - LineLinkDialog: QR + รหัส "เชื่อม 482913" (ครั้งเดียว 15 นาที) · ถามสถานะซ้ำทุก 3 วิ · เชื่อมแล้วปิดเอง
 * - SendToCustomer: ใบเสร็จ / เตือนคืนรถ · เลือก LINE / อีเมล / WhatsApp · ภาษาตามลูกค้า เปลี่ยนได้ · ดูข้อความก่อนส่ง
 */
import Link from 'next/link';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/components/motion';
import { api, ApiError, type Customer } from '@/lib/api';
import type { LineLinkCode, MessageLang, RenderedMessage, TemplateKey } from '@/lib/api-p3';
import { messageFor } from '@/lib/messages';
import styles from './contact.module.css';

export type CustomerLine = { conversationId: string; displayName: string | null };

export function LineLinkDialog({ open, customerId, onClose, onLinked }: { open: boolean; customerId: string; onClose: () => void; onLinked: (line: CustomerLine) => void }) {
  const [link, setLink] = useState<LineLinkCode | null>(null);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const done = useRef(false);

  useEffect(() => {
    if (!open) return;
    done.current = false;
    setLink(null);
    setSvg('');
    setError(null);
    let alive = true;
    api
      .post<LineLinkCode>(`/v1/customers/${customerId}/line/link`)
      .then(async (r) => {
        if (!alive) return;
        setLink(r.data);
        setSvg(await QRCode.toString(r.data.url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
      })
      .catch((e: unknown) => alive && setError({ code: e instanceof ApiError ? e.code : '', text: messageFor(e) }));
    return () => {
      alive = false;
    };
  }, [open, customerId]);

  // นับถอยหลัง + ถามสถานะทุก 3 วิ ระหว่างรอลูกค้ากดส่ง
  useEffect(() => {
    if (!open || !link) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      void api
        .get<Customer & { line?: CustomerLine | null }>(`/v1/customers/${customerId}`)
        .then((r) => {
          if (r.data.line && !done.current) {
            done.current = true;
            onLinked(r.data.line);
          }
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [open, link, customerId, onLinked]);

  const left = link ? Math.max(0, Math.round((new Date(link.expiresAt).getTime() - now) / 1000)) : 0;
  const mmss = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;

  return (
    <Modal open={open} onClose={onClose} title="เชื่อม LINE ของลูกค้า" width={460}>
      <div className="dialog-body">
      {error ? (
        <div className={styles.stack}>
          <div className="alert alert-warn">{error.text}</div>
          {error.code === 'line_not_connected' && (
            <Link className="btn btn-primary" href="/settings/chat">
              ไปที่ ตั้งค่า › ช่องทางแชต
            </Link>
          )}
        </div>
      ) : !link ? (
        <div className="skeleton" style={{ height: 180 }} />
      ) : left === 0 ? (
        <div className={styles.stack}>
          <div className="alert alert-warn">รหัสหมดอายุแล้ว · ปิดแล้วกด “เชื่อม LINE” ใหม่</div>
        </div>
      ) : (
        <div className={styles.stack}>
          <div className={styles.linkRow}>
            <div className={styles.qr} role="img" aria-label="QR เปิดแชต LINE ของร้าน" dangerouslySetInnerHTML={{ __html: svg }} />
            <div className={styles.stack} style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 13 }}>
                1. ให้ลูกค้าสแกนด้วยกล้องมือถือ
                <br />
                2. LINE เปิดแชต{link.oaName ? ` ${link.oaName}` : 'ร้าน'} พร้อมข้อความนี้
                <br />
                3. ลูกค้ากดส่ง จบ
              </span>
              <b className={styles.code}>{link.text}</b>
              <span className="muted" style={{ fontSize: 12.5 }}>
                ใช้ได้ครั้งเดียว · หมดอายุใน {mmss}
              </span>
            </div>
          </div>
          <span className={styles.wait} role="status">
            <span className={styles.dot} aria-hidden="true" />
            รอลูกค้ากดส่ง… หน้านี้เปลี่ยนเองเมื่อเชื่อมสำเร็จ
          </span>
          <a className="btn btn-sm" href={link.url} target="_blank" rel="noreferrer">
            เปิดลิงก์บนเครื่องนี้ (ลูกค้าถือเครื่องนี้อยู่)
          </a>
        </div>
      )}
      </div>
    </Modal>
  );
}

type Target = { billId: string } | { rentalId: string };
type Channel = 'line' | 'email' | 'wa';

export function SendToCustomer({
  open,
  onClose,
  templateKey,
  target,
  title,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  templateKey: Extract<TemplateKey, 'receipt' | 'return_reminder'>;
  target: Target;
  title: string;
  onSent?: (text: string) => void;
}) {
  const [lang, setLang] = useState<MessageLang | null>(null);
  const [msg, setMsg] = useState<RenderedMessage | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const clientId = useRef<string>('');
  const targetKey = JSON.stringify(target);

  useEffect(() => {
    if (!open) return;
    setLang(null);
    setMsg(null);
    setChannel(null);
    setError(null);
    setResult(null);
    clientId.current = crypto.randomUUID();
  }, [open, templateKey, targetKey]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setRendering(true);
    api
      .post<RenderedMessage>(`/v1/message-templates/${templateKey}/render`, { ...target, ...(lang ? { lang } : {}) })
      .then((r) => {
        if (!alive) return;
        setMsg(r.data);
        setRendering(false);
        // ช่องทางเริ่มต้น: LINE (เชื่อมแล้ว) → อีเมล (ใบเสร็จ) → WhatsApp
        setChannel((c) => c ?? (r.data.channels.line ? 'line' : r.data.channels.email ? 'email' : r.data.channels.whatsapp ? 'wa' : null));
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(messageFor(e));
        setRendering(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, templateKey, targetKey, lang]);

  // ส่งภาษาเดียวกับข้อความที่เห็นในตัวอย่างเสมอ (msg.lang · ไม่ใช่ปุ่มที่เพิ่งกดแต่ข้อความยังไม่มา)
  async function send() {
    if (!msg || !channel || rendering || result) return;
    if (channel === 'wa') {
      window.open(msg.waUrl, '_blank', 'noopener');
      setResult('เปิด WhatsApp บนเครื่องนี้พร้อมข้อความแล้ว · กดส่งในแอป');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/message-templates/${templateKey}/send`, { ...target, lang: msg.lang, channel, clientId: clientId.current });
      const text = channel === 'line' ? `ส่งทาง LINE แล้ว${msg.channels.line?.displayName ? ` ถึง ${msg.channels.line.displayName}` : ''}` : `ส่งอีเมลถึง ${msg.channels.email} แล้ว`;
      setResult(text);
      onSent?.(text);
      clientId.current = crypto.randomUUID();
    } catch (e) {
      setError(messageFor(e));
      // LINE ที่ส่งไม่สำเร็จถูกบันทึกเป็น "ส่งไม่ได้" แล้ว · กดใหม่ = ข้อความใหม่ (อีเมลใช้รหัสเดิมได้ ระบบไม่นับว่าส่งแล้ว)
      if (channel === 'line') clientId.current = crypto.randomUUID();
    } finally {
      setBusy(false);
    }
  }
  const pick = (c: Channel) => {
    setChannel(c);
    setResult(null);
    setError(null);
  };
  const pickLang = (l: MessageLang) => {
    setLang(l);
    setResult(null);
    setError(null);
  };

  const ch = msg?.channels;
  const opts: Array<{ id: Channel; label: string; sub: string; off: boolean }> = ch
    ? [
        { id: 'line', label: 'LINE', sub: ch.line ? `${ch.line.displayName ?? 'เชื่อมแล้ว'} · นับโควตา` : 'ลูกค้ายังไม่เชื่อม', off: !ch.line },
        { id: 'email', label: 'อีเมล', sub: templateKey !== 'receipt' ? 'ใช้กับใบเสร็จเท่านั้น' : (ch.email ?? 'ยังไม่มีอีเมล'), off: !ch.email },
        { id: 'wa', label: 'WhatsApp', sub: ch.whatsapp ? 'เปิดแอปบนเครื่อง' : 'ไม่มีเบอร์', off: !ch.whatsapp },
      ]
    : [];

  return (
    <Modal open={open} onClose={onClose} title={title} width={520}>
      <div className={`dialog-body ${styles.stack}`}>
        {!msg && !error && <div className="skeleton" style={{ height: 200 }} />}
        {msg && (
          <>
            <div className={styles.seg} role="group" aria-label="ช่องทาง">
              {opts.map((o) => (
                <button key={o.id} type="button" className={styles.opt} aria-pressed={channel === o.id} disabled={o.off} onClick={() => pick(o.id)}>
                  <b>{o.label}</b>
                  <span>{o.sub}</span>
                </button>
              ))}
            </div>
            <div className={styles.langRow}>
              <span className="muted" style={{ fontSize: 13 }}>
                ภาษาข้อความ
              </span>
              <div className={styles.tabs} role="group" aria-label="ภาษาข้อความ">
                <button type="button" aria-pressed={msg.lang === 'th'} disabled={rendering} onClick={() => pickLang('th')}>
                  ไทย
                </button>
                <button type="button" aria-pressed={msg.lang === 'en'} disabled={rendering} onClick={() => pickLang('en')}>
                  English
                </button>
              </div>
            </div>
            <div className={styles.preview} aria-label="ตัวอย่างข้อความ">
              {msg.text}
            </div>
            {!ch?.line && (
              <span className="muted" style={{ fontSize: 12.5 }}>
                ส่งทาง LINE ได้เมื่อลูกค้าเชื่อม LINE แล้ว (หน้าลูกค้า › เชื่อม LINE)
              </span>
            )}
          </>
        )}
        {error && <div className="alert alert-danger">{error}</div>}
        {result && (
          <div className="alert alert-ok" role="status">
            {result}
          </div>
        )}
        <div className={styles.actions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {result ? 'ปิด' : 'ยกเลิก'}
          </button>
          <button type="button" className="btn btn-primary" disabled={!msg || !channel || busy || rendering || !!result} onClick={() => void send()}>
            {channel === 'line' ? 'ส่งทาง LINE' : channel === 'email' ? 'ส่งอีเมล' : 'เปิด WhatsApp พร้อมข้อความ'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
