'use client';

import { useEffect, useState } from 'react';
import { Fold } from '@/components/fold';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { useTotpPrompt } from '@/components/totp';
import { ConfirmButton, LoadFailed, Notice, PageHeader, useLoad } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { CHANNEL_NAME, chatApi, type ChatConnection, type ChatProvider, type ChatSettings } from '@/lib/api-chat';
import { dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Row } from '../form-row';

type Note = { kind: 'ok' | 'warn' | 'danger'; text: string } | null;

const STEPS: Record<ChatProvider, { secret: string; token: string; steps: string[] }> = {
  line: {
    secret: 'Channel secret',
    token: 'Channel access token (long-lived)',
    steps: [
      'เข้า LINE Developers (developers.line.biz) ด้วยบัญชีที่ดูแล LINE OA ของร้าน',
      'เลือก Provider ของร้าน › Channel ของ LINE OA (Messaging API) · ถ้ายังไม่มี ให้เปิด Messaging API จาก LINE OA Manager ก่อน',
      'แท็บ Basic settings: คัดลอก Channel secret · แท็บ Messaging API: กด Issue แล้วคัดลอก Channel access token',
      'วางทั้ง 2 ช่องด้านล่าง แล้วกด “เชื่อม” · ระบบตรวจกับ LINE ให้ทันที',
      'วาง Webhook URL ที่ได้ในแท็บ Messaging API › Webhook settings · เปิด Use webhook (ถ้าระบบตั้งให้ไม่ได้)',
      'ใน LINE OA Manager › ตั้งค่าการตอบกลับ: เปิดทั้ง “แชต” และ “Webhook” · ปิด “ข้อความตอบกลับอัตโนมัติ” ของ LINE (ระบบเราตอบรับให้แล้ว ไม่ให้ซ้อน)',
    ],
  },
  messenger: {
    secret: 'App secret (ของแอป Meta ของร้าน)',
    token: 'Page access token (ของเพจร้าน)',
    steps: [
      'เข้า developers.facebook.com ด้วยบัญชีที่เป็นแอดมินเพจร้าน › สร้างแอป (Business) ของร้านเอง · ไม่ต้องยื่น App Review',
      'เพิ่มผลิตภัณฑ์ Messenger › เชื่อมเพจร้าน › กด Generate token แล้วคัดลอก Page access token',
      'App settings › Basic: คัดลอก App secret',
      'วางทั้ง 2 ช่องด้านล่าง แล้วกด “เชื่อม” · ระบบตรวจกับ Meta และสมัครรับข้อความของเพจให้',
      'Messenger › Webhooks: วาง Callback URL และ Verify token ที่ได้ · เลือกฟิลด์ messages แล้วกด Verify and save',
      'เปลี่ยนแอปเป็นโหมด Live ให้ลูกค้าทั่วไปทักแล้วเข้าระบบ',
    ],
  },
};

function copy(text: string, done: (n: Note) => void) {
  navigator.clipboard?.writeText(text).then(
    () => done({ kind: 'ok', text: 'คัดลอกแล้ว' }),
    () => done({ kind: 'warn', text: 'คัดลอกไม่ได้ · เลือกข้อความแล้วคัดลอกเอง' }),
  );
}

/** ADR 0003 · ช่องทางแชต (เจ้าของ): ร้านเชื่อมบัญชีของตัวเอง · ฟรีช่วงแรก · แปลภาษา */
export default function ChatSettingsPage() {
  const { me } = useMe();
  const conns = useLoad(() => chatApi.connections(), []);
  const st = useLoad(() => chatApi.settings(), []);
  const { guard, dialog } = useTotpPrompt();
  const [notice, setNotice] = useState<Note>(null);
  // ช่องทางที่เจ้าของกด "+ เพิ่ม" ในรอบนี้ (ยังไม่ได้เชื่อม)
  const [adding, setAdding] = useState<ChatProvider[]>([]);

  if (me.role !== 'owner') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้าน' }} />;
  if (conns.error && !conns.data) return <LoadFailed what="ช่องทางแชต" error={conns.error} onRetry={() => void conns.reload()} />;
  if (!conns.data || !st.data) return <PageSkeleton />;
  const by = (p: ChatProvider) => conns.data!.find((c) => c.provider === p) ?? null;
  const ALL = ['line', 'messenger'] as const;
  // เจ้าของ 27 พ.ย.: ร้านเลือกใช้แค่ LINE ก็เห็นแค่ LINE · ช่องทางที่ยังไม่ใช้เหลือแค่ปุ่ม "+ เพิ่ม" เล็ก ๆ
  // ยังไม่เชื่อมเลยสักช่องทาง = แสดงทุกช่องทางเป็นแถวหุบให้เลือก
  const used = ALL.filter((p) => by(p));
  const shown = used.length ? ALL.filter((p) => by(p) || adding.includes(p)) : [...ALL];
  const more = ALL.filter((p) => !shown.includes(p));
  const names = (used.length ? used : ALL).map((p) => CHANNEL_NAME[p]).join(' และ ');

  return (
    <>
      <PageHeader kicker="ตั้งค่า" title="ช่องทางแชต" />
      <p className="muted" style={{ margin: 0 }}>
        {used.length ? `แชตจาก ${names} ของร้านเข้ากล่องแชตรวม` : 'เชื่อม LINE OA หรือ Facebook Messenger ของร้านเข้ากล่องแชตรวม · เลือกเฉพาะช่องทางที่ร้านใช้'} · ร้านเชื่อมบัญชีของตัวเอง ไม่มีค่าใช้จ่ายช่วงแรก · เก็บข้อความ 3 เดือน
      </p>
      <Notice notice={notice} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {shown
          .slice()
          .sort((a, b) => Number(by(b)?.status === 'active') - Number(by(a)?.status === 'active'))
          .map((p) => (
            <ChannelCard key={p} provider={p} conn={by(p)} open={adding.includes(p)} guard={guard} onDone={(n) => { setNotice(n); setAdding([]); void conns.reload(); }} />
          ))}
        {more.length > 0 && (
          <div className="muted" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13 }}>
            ใช้ช่องทางอื่นด้วย:
            {more.map((p) => (
              <button key={p} type="button" className="btn btn-sm" onClick={() => setAdding((a) => [...a, p])}>
                + {CHANNEL_NAME[p]}
              </button>
            ))}
          </div>
        )}
        {used.length === 0 && (
          <p className="muted" style={{ margin: '2px 2px 4px', fontSize: 13 }}>
            WhatsApp ยังไม่เปิดในกล่องแชต · ปุ่ม “ทัก” WhatsApp ยังเปิดแอปบนเครื่องพนักงานเหมือนเดิม
          </p>
        )}
        <ChatPrefs initial={st.data} lineOn={by('line')?.status === 'active'} anyOn={conns.data.some((c) => c.status === 'active')} onSaved={(n) => { setNotice(n); void st.reload(); }} />
      </div>
      {dialog}
    </>
  );
}

function ChannelCard({ provider, conn, open = false, guard, onDone }: { provider: ChatProvider; conn: ChatConnection | null; open?: boolean; guard: <T>(fn: () => Promise<T>) => Promise<T>; onDone: (n: Note) => void }) {
  const info = STEPS[provider];
  const active = conn?.status === 'active';
  const [editing, setEditing] = useState(!active);
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<Note>(null);
  const [showSteps, setShowSteps] = useState(false);
  useEffect(() => setEditing(!active), [active]);

  async function connect() {
    setBusy(true);
    setLocal(null);
    try {
      const r = await guard(() => chatApi.connect(provider, { secret, token }));
      setSecret('');
      setToken('');
      onDone({ kind: 'ok', text: `เชื่อม ${CHANNEL_NAME[provider]} ${r.displayName ? `(${r.displayName}) ` : ''}แล้ว${r.webhookAutoSet ? ' · ตั้ง webhook ให้แล้ว' : ' · วาง Webhook URL ตามขั้นตอนด้านล่าง'}` });
    } catch (e) {
      setLocal({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    try {
      const r = await chatApi.test(provider);
      setLocal(
        r.ok
          ? { kind: 'ok', text: `ใช้ได้${r.lineQuota?.used != null ? ` · LINE นับเดือนนี้ ${r.lineQuota.used}${r.lineQuota.limit != null ? `/${r.lineQuota.limit}` : ''} ข้อความ` : ''}` }
          : { kind: 'danger', text: messageFor(new ApiError(0, r.error ?? 'provider_error')) },
      );
    } catch (e) {
      setLocal({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    setBusy(true);
    try {
      await guard(() => chatApi.disconnect(provider));
      onDone({ kind: 'ok', text: `เลิกเชื่อม ${CHANNEL_NAME[provider]} แล้ว · แชตเดิมยังอยู่ตามอายุ 3 เดือน` });
    } catch (e) {
      setLocal({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  const title = provider === 'line' ? 'LINE OA' : 'Facebook Messenger';
  const body = (
      <div className={active ? 'card-body' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <span className="muted" style={{ fontSize: 13.5 }}>
          {provider === 'line'
            ? 'ฟรี: ตอบทันทีที่ลูกค้าทัก (ภายในไม่ถึง 1 นาที) และตอบรับอัตโนมัติ ไม่นับโควตา · ตอบภายหลังจากกล่องแชตนับโควตา 300 ข้อความ/เดือน (แพ็กเกจฟรี) · ตอบในแอป LINE OA ไม่นับ'
            : 'ฟรีทั้งหมด · ตอบได้ภายใน 24 ชม. หลังลูกค้าทักล่าสุด'}
        </span>
        <Notice notice={local} />
        {conn && active && (
          <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', margin: 0, fontSize: 13.5 }}>
            <dt className="muted">บัญชี</dt>
            <dd style={{ margin: 0 }}>{conn.displayName ?? conn.externalId ?? '—'}</dd>
            <dt className="muted">รหัสที่วาง</dt>
            <dd style={{ margin: 0 }}>
              secret ••••{conn.secretLast4} · token ••••{conn.tokenLast4}
            </dd>
            <dt className="muted">ข้อความล่าสุด</dt>
            <dd style={{ margin: 0 }}>{conn.lastEventAt ? dateTimeText(conn.lastEventAt) : 'ยังไม่มี'}</dd>
            {conn.lastError && (
              <>
                <dt className="muted">ปัญหาล่าสุด</dt>
                <dd style={{ margin: 0, color: 'var(--danger-text)' }}>{messageFor(new ApiError(0, conn.lastError))}</dd>
              </>
            )}
          </dl>
        )}
        {conn && (
          <Row title={provider === 'line' ? 'Webhook URL' : 'Callback URL'} hint="วางในหน้าตั้งค่า webhook ของผู้ให้บริการ">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input className="input" readOnly value={conn.webhookUrl} aria-label="Webhook URL" style={{ flex: 1, minWidth: 200, fontFamily: 'monospace', fontSize: 12.5, textOverflow: 'ellipsis' }} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn-sm" onClick={() => copy(conn.webhookUrl, setLocal)}>
                คัดลอก
              </button>
            </div>
          </Row>
        )}
        {conn?.verifyToken && (
          <Row title="Verify token" hint="ใช้ตอนกด Verify and save ใน Meta">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input className="input" readOnly value={conn.verifyToken} aria-label="Verify token" style={{ flex: 1, minWidth: 200, fontFamily: 'monospace', fontSize: 12.5, textOverflow: 'ellipsis' }} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn-sm" onClick={() => copy(conn.verifyToken!, setLocal)}>
                คัดลอก
              </button>
            </div>
          </Row>
        )}
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void connect();
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <label className="field">
              <span>{info.secret}</span>
              <input className="input" type="password" autoComplete="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} required minLength={16} maxLength={200} />
            </label>
            <label className="field">
              <span>{info.token}</span>
              <input className="input" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} required minLength={20} maxLength={1000} />
            </label>
            <span className="muted" style={{ fontSize: 12.5 }}>
              รหัสถูกเข้ารหัสก่อนเก็บ · หลังบันทึกจะเห็นแค่ 4 ตัวท้าย · อย่าวางรหัสในแชตหรือส่งให้ใคร
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="submit" className="btn btn-primary" disabled={busy || secret.trim().length < 16 || token.trim().length < 20}>
                {busy ? 'กำลังตรวจ…' : active ? 'บันทึกรหัสใหม่' : 'เชื่อม'}
              </button>
              {active && (
                <button type="button" className="btn" onClick={() => setEditing(false)}>
                  ยกเลิก
                </button>
              )}
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void test()}>
              ทดสอบการเชื่อมต่อ
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
              เปลี่ยนรหัส
            </button>
            <ConfirmButton label="เลิกเชื่อม" danger onConfirm={() => void disconnect()} />
          </div>
        )}
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} aria-expanded={showSteps} onClick={() => setShowSteps((v) => !v)}>
          {showSteps ? 'ซ่อนวิธีเชื่อม' : 'วิธีเชื่อมบัญชีของร้านคุณ'}
        </button>
        {showSteps && (
          <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13.5 }}>
            {info.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        )}
      </div>
  );
  // ยังไม่เชื่อม = แถวเดียว กดแล้วค่อยเห็นช่องวางรหัสและขั้นตอน
  if (!active)
    return (
      <Fold title={title} summary={conn ? 'เชื่อมไม่สำเร็จ · กดเพื่อตรวจและวางรหัสใหม่' : 'ยังไม่ได้ใช้ · กดเพื่อเชื่อมบัญชีของร้าน'} status={<span className="badge badge-neutral">ยังไม่เชื่อม</span>} defaultOpen={!!conn || open}>
        {body}
      </Fold>
    );
  return (
    <section className="card" aria-labelledby={`${provider}-h`}>
      <div className="card-head">
        <h2 id={`${provider}-h`}>{title}</h2>
        <span className="badge badge-ok">เชื่อมแล้ว</span>
      </div>
      {body}
    </section>
  );
}

function ChatPrefs({ initial, lineOn, anyOn, onSaved }: { initial: ChatSettings; lineOn: boolean; anyOn: boolean; onSaved: (n: Note) => void }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof ChatSettings>(k: K, val: ChatSettings[K]) => setV((x) => ({ ...x, [k]: val }));
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const { translatorConfigured: _ignored, ...body } = v;
      void _ignored;
      await chatApi.saveSettings({ ...body, autoReplyText: body.autoReplyText.trim() });
      onSaved({ kind: 'ok', text: 'บันทึกการตั้งค่าแชตแล้ว' });
    } catch (e) {
      setErr(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  const body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* ตั้งค่าของ LINE แสดงเฉพาะเมื่อเชื่อม LINE แล้ว */}
        {lineOn && (
        <>
        <Row title="ตอบรับอัตโนมัติทาง LINE" hint="ฟรี ไม่นับโควตา · ส่งเมื่อลูกค้าทักครั้งแรก หรือเงียบไปเกิน 12 ชม.">
          <label className="check">
            <input type="checkbox" checked={v.autoReplyEnabled} onChange={(e) => set('autoReplyEnabled', e.target.checked)} />
            เปิด
          </label>
          <textarea className="input" aria-label="ข้อความตอบรับอัตโนมัติ" rows={5} maxLength={500} value={v.autoReplyText} onChange={(e) => set('autoReplyText', e.target.value)} style={{ width: '100%' }} />
          <span className="muted" style={{ fontSize: 12 }}>
            ควรบอกลูกค้าว่าเก็บข้อความ 3 เดือน และอาจแปลผ่านบริการภายนอก (PDPA)
          </span>
        </Row>
        <Row title="โควตา LINE ต่อเดือน" hint="แพ็กเกจฟรี 300 · ซื้อแพ็กเกจแล้วแก้ตามแพ็กเกจ · เต็มแล้วหยุดส่งจากกล่องแชต">
          <input className="input" type="number" min={0} max={1000000} value={v.lineMonthlyQuota} onChange={(e) => set('lineMonthlyQuota', Math.max(0, Math.floor(Number(e.target.value) || 0)))} style={{ width: 140 }} aria-label="โควตา LINE ต่อเดือน" />
          <label className="check">
            <input type="checkbox" checked={v.lineQuotaWarn} onChange={(e) => set('lineQuotaWarn', e.target.checked)} />
            เตือนเมื่อใช้ถึง 80%
          </label>
        </Row>
        </>
        )}
        {/* บริการแปลยังไม่ถูกตั้งที่ระบบ = ตั้งอะไรไม่มีผล · เหลือบรรทัดเดียว */}
        {!v.translatorConfigured ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            แปลภาษา: ยังไม่เปิดใช้ (ทีมระบบต้องตั้งบริการแปลก่อน) · ส่งข้อความภาษาไทยได้ตามปกติ
          </p>
        ) : (
        <Row title="แปลภาษา" hint={v.translatorConfigured ? 'Azure Translator แพ็กเกจฟรี · ส่งไปแปลแค่ตัวข้อความ ไม่ส่งชื่อ/เบอร์/รูป' : 'ระบบยังไม่ได้ตั้งบริการแปล (ทีมระบบต้องใส่กุญแจก่อน)'}>
          <label className="check">
            <input type="checkbox" checked={v.translateEnabled} onChange={(e) => set('translateEnabled', e.target.checked)} />
            ร่างคำตอบภาษาอังกฤษจากที่พนักงานพิมพ์ไทย + ปุ่ม “แปล” ใต้ข้อความลูกค้า
          </label>
          <label className="check">
            <input type="checkbox" checked={v.autoTranslateIncoming} disabled={!v.translateEnabled} onChange={(e) => set('autoTranslateIncoming', e.target.checked)} />
            แปลข้อความลูกค้าต่างชาติเป็นไทยให้อัตโนมัติเมื่อเปิดแชต
          </label>
          <label className="field" style={{ maxWidth: 220 }}>
            <span>เพดานแปลต่อเดือน (ตัวอักษร)</span>
            <input className="input" type="number" min={0} max={2000000} step={1000} value={v.translateMonthlyCap} onChange={(e) => set('translateMonthlyCap', Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
          </label>
          <span className="muted" style={{ fontSize: 12 }}>
            100,000 ตัวอักษร ≈ 1,600 ข้อความ · เตือนที่ 80% · เต็มแล้วหยุดแปล แต่ส่งไทยได้เสมอ
          </span>
        </Row>
        )}
        {err && (
          <div className="alert alert-danger" role="alert">
            {err}
          </div>
        )}
        <div>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy || !v.autoReplyText.trim()} onClick={() => void save()}>
            {busy ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </div>
      </div>
  );
  // เชื่อมแค่ Messenger และยังไม่มีบริการแปล = ไม่มีอะไรให้ตั้ง · เหลือบรรทัดเดียว ไม่ต้องมีการ์ด
  if (anyOn && !lineOn && !v.translatorConfigured)
    return (
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        แปลภาษา: ยังไม่เปิดใช้ (ทีมระบบต้องตั้งบริการแปลก่อน) · ส่งข้อความภาษาไทยได้ตามปกติ
      </p>
    );
  // ยังไม่เชื่อมช่องทางไหนเลย = ตั้งค่าแชตยังไม่มีผล · หุบไว้
  if (!anyOn)
    return (
      <Fold title="ตั้งค่าแชต" summary="ใช้หลังเชื่อมช่องทางแล้ว · ข้อความตอบรับ โควตา แปลภาษา">
        {body}
      </Fold>
    );
  return (
    <section className="card" aria-labelledby="prefs-h">
      <div className="card-head">
        <h2 id="prefs-h">{lineOn ? 'ตอบรับ · โควตา · แปลภาษา' : 'แปลภาษา'}</h2>
      </div>
      <div className="card-body">{body}</div>
    </section>
  );
}
