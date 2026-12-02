'use client';

import { useRef, useState } from 'react';
import { useMe } from '@/components/shell';
import { Skeleton, Tabs } from '@/components/motion';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { SettingsResponse } from '@/lib/api-p2';
import type { MessageLang, MessageTemplate, TemplateKey } from '@/lib/api-p3';
import { messageFor } from '@/lib/messages';
import styles from './messages.module.css';

const LABEL: Record<TemplateKey, { title: string; when: string }> = {
  booking_confirmed: { title: 'ยืนยันการจอง', when: 'ส่งหลังกดยืนยันคำขอจอง' },
  booking_rejected: { title: 'ปฏิเสธการจอง', when: 'ส่งหลังปฏิเสธคำขอ' },
  return_reminder: { title: 'เตือนคืนรถ', when: 'กด “เตือน” ที่หน้าแรก หรือ “ส่งเตือนคืนรถ” ในสัญญา' },
  receipt: { title: 'ใบเสร็จ', when: 'กด “ส่งใบเสร็จถึงลูกค้า” ในบิลที่จ่ายครบ · ส่งทางอีเมลได้ด้วย' },
  thank_you: { title: 'ขอบคุณ + ขอรีวิว', when: 'ส่งหลังคืนรถ' },
};

/** ตัวอย่างค่าที่ใช้แสดงในกล่องข้อความ */
function sample(shop: string, lang: MessageLang): Record<string, string> {
  return lang === 'th'
    ? { name: 'สมชาย ใจดี', code: 'KR-7Q4M', vehicle: 'Honda Click 125 C-05', pickup: 'ส. 22 พ.ย. 10:00 น.', return_time: 'พ. 26 พ.ย. 10:00 น.', total: '1,000 บาท', shop }
    : { name: 'Anna Schmidt', code: 'KR-7Q4M', vehicle: 'Honda Click 125 (C-05)', pickup: 'Sat 22 Nov, 10:00', return_time: 'Wed 26 Nov, 10:00', total: 'THB 1,000', shop };
}

/**
 * ข้อความถึงลูกค้า (mock 3.W3 → ADR 0004 ขั้น 3 mock "ContactLine")
 * 1 ข้อความมี 2 ภาษา ใช้ร่วมกันทุกช่องทาง · ลูกค้าไทยได้ไทย ต่างชาติได้อังกฤษ (เปลี่ยนได้ตอนส่ง)
 */
export default function MessagesSettingsPage() {
  const { me } = useMe();
  const canEdit = me.role !== 'staff';
  const list = useLoad(() => api.get<MessageTemplate[]>('/v1/message-templates').then((r) => r.data));
  const [notice, setNotice] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  // แก้ทีละข้อความ (เดิมเรียง 5 การ์ดต่อกันยาว) · แท็บเลือกข้อความ
  const shop = useLoad(() => api.get<SettingsResponse>('/v1/settings').then((r) => r.data));
  // หน้าจองออนไลน์ยังไม่เปิด (ADR 0002) = ข้อความยืนยัน/ปฏิเสธการจองไม่ได้ใช้ · ซ่อนไว้ (เจ้าของ 27 พ.ย.)
  const bookingOn = shop.data?.settings.publicBookingEnabled ?? false;
  const shown = list.data?.filter((t) => bookingOn || !t.key.startsWith('booking_'));
  const [selected, setSelected] = useState<TemplateKey | null>(null);
  const [lang, setLang] = useState<MessageLang>('th');
  const current = shown?.find((t) => t.key === selected) ?? shown?.[0];

  return (
    <div className={styles.page}>
      <PageHeader kicker="ตั้งค่า · ไทยสำหรับลูกค้าไทย อังกฤษสำหรับลูกค้าต่างชาติ" title="ข้อความถึงลูกค้า" />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        ใช้ร่วมกันทุกช่องทาง: LINE (ส่งจากระบบ เมื่อลูกค้าเชื่อม LINE แล้ว) · อีเมล (ใบเสร็จ) · WhatsApp (เปิดแอปบนเครื่อง ฟรี)
      </p>
      <Notice notice={notice} />
      {list.error && <Notice notice={{ kind: 'danger', text: list.error }} />}
      {(!list.data || !(shop.data || shop.error)) && !list.error && <Skeleton h={360} />}
      {(shop.data || shop.error) && shown && shown.length > 0 && (
        <div className={styles.list}>
          <Tabs<TemplateKey>
            label="เลือกข้อความ"
            value={current?.key ?? 'return_reminder'}
            onChange={setSelected}
            tabs={shown.map((t) => ({ value: t.key, label: LABEL[t.key].title }))}
          />
          <Tabs<MessageLang>
            label="ภาษาข้อความ"
            value={lang}
            onChange={setLang}
            tabs={[
              { value: 'th', label: 'ไทย' },
              { value: 'en', label: 'English' },
            ]}
          />
          {current && (
            <div className="motion-swap" key={`${current.key}-${lang}`}>
              <TemplateCard
                t={current}
                lang={lang}
                shop={me.org.name}
                canEdit={canEdit}
                onSaved={(text) => {
                  setNotice({ kind: 'ok', text });
                  void list.reload();
                }}
                onError={(text) => setNotice({ kind: 'danger', text })}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TemplateCard({ t, lang, shop, canEdit, onSaved, onError }: { t: MessageTemplate; lang: MessageLang; shop: string; canEdit: boolean; onSaved: (s: string) => void; onError: (s: string) => void }) {
  const th = lang === 'th';
  const saved = th ? t.bodyTh : t.body;
  const isDefault = th ? t.isDefaultTh : t.isDefault;
  const defaultBody = th ? t.defaultBodyTh : t.defaultBody;
  const [body, setBody] = useState(saved);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const vars = sample(shop, lang);
  const preview = body.replace(/\{(name|code|vehicle|pickup|return_time|total|shop)\}/g, (_, k: string) => vars[k] ?? '');

  function insert(v: string) {
    const el = area.current;
    if (!el) return setBody((b) => b + v);
    const s = el.selectionStart ?? body.length;
    const e = el.selectionEnd ?? body.length;
    const next = body.slice(0, s) + v + body.slice(e);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + v.length, s + v.length);
    });
  }

  async function save(value: string) {
    setBusy(true);
    try {
      await api.patch(`/v1/message-templates/${t.key}`, { body: value, lang });
      onSaved(`บันทึก “${LABEL[t.key].title}” (${th ? 'ไทย' : 'อังกฤษ'}) แล้ว`);
    } catch (e) {
      onError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`card ${styles.card}`} aria-labelledby={`t-${t.key}`}>
      <div className={styles.head}>
        <div>
          <h2 id={`t-${t.key}`}>{LABEL[t.key].title}</h2>
          <span className="muted" style={{ fontSize: 13 }}>{LABEL[t.key].when}</span>
        </div>
        <span className={`badge ${isDefault ? 'badge-neutral' : 'badge-info'}`}>{isDefault ? 'ค่าเริ่มต้น' : 'แก้แล้ว'}</span>
      </div>
      <div className={styles.cols}>
        <div className={styles.editor}>
          <label className="field">
            ข้อความ{th ? 'ภาษาไทย' : 'ภาษาอังกฤษ'}
            <textarea ref={area} className={`input ${styles.textarea}`} rows={6} maxLength={1000} value={body} readOnly={!canEdit} onChange={(e) => setBody(e.target.value)} />
          </label>
          {canEdit && (
            <>
              <div className={styles.chips} role="group" aria-label="ใส่ตัวแปร">
                {t.variables.map((v) => (
                  <button key={v} type="button" className="btn btn-sm" onClick={() => insert(v)}>
                    {v}
                  </button>
                ))}
              </div>
              <div className={styles.actions}>
                <button type="button" className="btn btn-primary" disabled={busy || body.trim().length < 5 || body === saved} onClick={() => save(body)}>
                  บันทึก
                </button>
                {!isDefault && (
                  <button type="button" className="btn" disabled={busy} onClick={() => { setBody(defaultBody); void save(defaultBody); }}>
                    ใช้ข้อความเริ่มต้น
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <div className={styles.preview} aria-label="ตัวอย่างข้อความที่ลูกค้าเห็น">
          <span className="muted" style={{ fontSize: 12 }}>ตัวอย่างที่ลูกค้าเห็น</span>
          <div className={styles.bubble}>{preview}</div>
        </div>
      </div>
    </section>
  );
}
