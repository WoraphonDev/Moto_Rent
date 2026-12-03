'use client';

/**
 * ops › ตั้งค่า › อีเมลระบบ (admin) · mock "OpsMail" · เจ้าของอนุมัติ 3 ธ.ค. 2569
 * - บัญชีกลางที่ทุกร้านใช้ส่งใบเสร็จ / ยืนยันอีเมล / กู้บัญชี
 * - บันทึกได้เมื่อทดสอบเชื่อมต่อผ่านกับค่าที่กรอกอยู่ (API ทดสอบซ้ำก่อนบันทึกเสมอ) · ใช้ทันทีไม่ต้อง deploy
 * - รหัสผ่านไม่ถูกส่งกลับมาหน้าเว็บ · ไม่พิมพ์ใหม่ = ใช้รหัสเดิม (ได้เฉพาะเซิร์ฟเวอร์และชื่อผู้ใช้เดิม)
 */
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Busy } from '@/components/busy';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { OpsHead } from '@/components/ops-ui';
import { ConfirmButton, LoadFailed } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { hasOpsRole, thaiDateTime, type OpsMailSettings } from '@/lib/api-ops';
import { messageFor } from '@/lib/messages';
import opsStyles from '../../ops.module.css';
import styles from './settings.module.css';
import { Picker } from '@/components/picker';

export default function OpsSettingsPage() {
  const me = useOpsMe();
  if (!hasOpsRole(me, 'admin')) {
    return (
      <>
        <OpsHead title="ตั้งค่าระบบ" />
        <div className="card card-body">
          <b>หน้านี้สำหรับผู้ดูแลแพลตฟอร์ม (admin)</b>
          <Link href="/ops" className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 8 }}>
            กลับภาพรวม
          </Link>
        </div>
      </>
    );
  }
  return <MailSettings />;
}

const PRESETS = [
  { id: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 465 },
  { id: 'outlook', label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587 },
  { id: 'other', label: 'อื่น ๆ', host: '', port: 465 },
] as const;
const PORTS = [
  { port: 465, label: '465 · SSL/TLS (แนะนำ)' },
  { port: 587, label: '587 · STARTTLS' },
  { port: 2525, label: '2525 · STARTTLS' },
  { port: 25, label: '25 · STARTTLS' },
];
const presetOf = (host: string) => PRESETS.find((p) => p.host && p.host === host.trim().toLowerCase())?.id ?? 'other';

type Form = { host: string; port: number; username: string; password: string; fromName: string; fromEmail: string };
const empty: Form = { host: 'smtp.gmail.com', port: 465, username: '', password: '', fromName: '', fromEmail: '' };
const formOf = (d: OpsMailSettings | null): Form =>
  d?.account ? { host: d.account.host, port: d.account.port, username: d.account.username, password: '', fromName: d.account.fromName, fromEmail: d.account.fromEmail } : empty;
/** ค่าที่เทียบว่า "ทดสอบผ่านกับค่านี้แล้วหรือยัง" (รวมรหัสที่พิมพ์) */
const keyOf = (f: Form) => JSON.stringify([f.host.trim().toLowerCase(), f.port, f.username.trim(), f.password, f.fromName.trim(), f.fromEmail.trim().toLowerCase()]);
const fail = (code: string) => messageFor(new ApiError(422, code));

function MailSettings() {
  const onFail = useOpsFail();
  const { data, error, reload, setData } = useOpsLoad(() => api.get<OpsMailSettings>('/v1/ops/settings/mail').then((r) => r.data));
  const [f, setF] = useState<Form>(empty);
  const [pwEditing, setPwEditing] = useState(false);
  const [testedKey, setTestedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<'test' | 'save' | 'send' | 'toggle' | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [saved, setSaved] = useState('');
  const [to, setTo] = useState('');
  const [sent, setSent] = useState<{ ok: boolean; text: string } | null>(null);
  const [toggleErr, setToggleErr] = useState('');

  // โหลดครั้งแรก/หลังบันทึก = ฟอร์มตามค่าที่ใช้อยู่
  // ปรับ state ระหว่าง render (ไม่ใช่ useEffect): ฟอร์มได้ค่าก่อนแสดงผล · พิมพ์ทันทีที่หน้าโหลดเสร็จไม่ถูกเขียนทับ
  // ส่งทดสอบ/โหลดสถิติใหม่ไม่เปลี่ยน key = ไม่ล้างฟอร์มที่กำลังแก้
  const loadedKey = data ? JSON.stringify([data.account, data.updatedAt]) : '';
  const [formFor, setFormFor] = useState('');
  if (data && loadedKey !== formFor) {
    setFormFor(loadedKey);
    setF(formOf(data));
    setPwEditing(!data.account?.hasPassword);
    setTestedKey(null);
    setTo((t) => t || data.account?.fromEmail || '');
  }

  const base = useMemo(() => formOf(data), [data]);
  const acc = data?.account ?? null;
  const preset = presetOf(f.host);
  // เปลี่ยนเซิร์ฟเวอร์/ชื่อผู้ใช้ = ต้องพิมพ์รหัสใหม่ (API ไม่ใช้รหัสเดิมกับเซิร์ฟเวอร์อื่น)
  const accountMoved = !!acc && (f.host.trim().toLowerCase() !== acc.host || f.username.trim() !== acc.username);
  const showPw = pwEditing || accountMoved || !acc || !acc.hasPassword;
  const dirty = keyOf(f) !== keyOf(base);
  const pwMissing = showPw && !f.password.trim();
  const ready = !!f.host.trim() && !!f.username.trim() && !!f.fromName.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.fromEmail.trim()) && !pwMissing;
  const tested = testedKey === keyOf(f);
  const fromMismatch = preset === 'gmail' && !!f.fromEmail.trim() && f.fromEmail.trim().toLowerCase() !== f.username.trim().toLowerCase();

  const set = (patch: Partial<Form>) => {
    setF((cur) => ({ ...cur, ...patch }));
    setCheck(null);
    setSaved('');
  };
  const pickPreset = (id: (typeof PRESETS)[number]['id']) => {
    const p = PRESETS.find((x) => x.id === id)!;
    if (p.id === 'other') set(presetOf(f.host) === 'other' ? {} : { host: '' });
    else set({ host: p.host, port: p.port });
  };
  // อีเมลผู้ส่งตามชื่อผู้ใช้ (ถ้ายังเป็นค่าเดียวกัน)
  const setUser = (username: string) => set({ username, ...(f.fromEmail.trim() === f.username.trim() ? { fromEmail: username } : {}) });

  const body = () => ({
    host: f.host.trim(),
    port: f.port,
    username: f.username.trim(),
    ...(showPw && f.password.trim() ? { password: f.password } : {}),
    fromName: f.fromName.trim(),
    fromEmail: f.fromEmail.trim(),
  });

  async function test() {
    setBusy('test');
    setCheck(null);
    const k = keyOf(f);
    try {
      await api.post('/v1/ops/settings/mail/test', body());
      setTestedKey(k);
      setCheck({ ok: true, text: 'เชื่อมต่อได้ · เข้าสู่ระบบผ่าน (ยังไม่ได้ส่งอีเมล) · กดบันทึกเพื่อใช้ค่านี้' });
    } catch (e) {
      setTestedKey(null);
      setCheck({ ok: false, text: `${onFail(e)} · ค่ายังไม่ถูกบันทึก ระบบยังส่งด้วยค่าเดิม` });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('save');
    try {
      const r = await api.put<OpsMailSettings>('/v1/ops/settings/mail', body());
      setData(r.data);
      setCheck(null);
      setSaved('บันทึกแล้ว · ระบบใช้บัญชีนี้ส่งอีเมลทันที');
    } catch (e) {
      setTestedKey(null);
      setCheck({ ok: false, text: onFail(e) });
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy('send');
    setSent(null);
    try {
      const r = await api.post<{ response: string | null; source: OpsMailSettings['source'] }>('/v1/ops/settings/mail/send-test', { to: to.trim() });
      setSent(
        r.data.source === 'none'
          ? { ok: true, text: 'ยังไม่ได้ตั้งบัญชี · เครื่องพัฒนาเก็บอีเมลไว้ในระบบ ไม่ได้ส่งออกจริง' }
          : { ok: true, text: `ส่งแล้ว${r.data.response ? ` · เซิร์ฟเวอร์ตอบ ${r.data.response}` : ''} · ถึง ${to.trim()}` },
      );
    } catch (e) {
      setSent({ ok: false, text: onFail(e) });
    } finally {
      setBusy(null);
      void reload();
    }
  }

  async function toggle(enabled: boolean) {
    setBusy('toggle');
    setToggleErr('');
    try {
      setData((await api.put<OpsMailSettings>('/v1/ops/settings/mail/enabled', { enabled })).data);
      setSent(null);
    } catch (e) {
      setToggleErr(onFail(e));
    } finally {
      setBusy(null);
    }
  }

  const saveHint = !dirty ? 'ยังไม่มีอะไรเปลี่ยน' : !tested ? 'ทดสอบเชื่อมต่อให้ผ่านก่อน จึงบันทึกได้ (กันอีเมลทั้งระบบหยุด)' : 'บันทึกแล้วใช้ทันที ไม่ต้อง deploy';
  const sourceText = !data
    ? ''
    : data.source === 'db'
      ? `หน้านี้${data.updatedAt ? ` (บันทึก ${thaiDateTime(data.updatedAt)}${data.updatedBy ? ` โดย ${data.updatedBy}` : ''})` : ''}`
      : data.source === 'env'
        ? 'ไฟล์บนเซิร์ฟเวอร์ (.env) · บันทึกที่หน้านี้แล้วจะใช้ค่าจากหน้านี้แทน'
        : 'ยังไม่ได้ตั้ง';

  return (
    <>
      <OpsHead title="ตั้งค่าระบบ" sub="ค่ากลางของทั้งแพลตฟอร์ม · ทุกร้านใช้ร่วมกัน · เฉพาะผู้ดูแล (admin)" />
      <div className={opsStyles.tabs} role="tablist" aria-label="หมวดตั้งค่า" style={{ padding: 0, marginBottom: 16 }}>
        <button type="button" role="tab" aria-selected="true" id="tab-mail" aria-controls="panel-mail">
          อีเมลระบบ
        </button>
      </div>
      {error && <LoadFailed what="ตั้งค่าอีเมล" error={error} onRetry={reload} />}
      {!data && !error && <div className="skeleton" style={{ height: 360 }} />}
      {data && (
        <div className={styles.cols} role="tabpanel" id="panel-mail" aria-labelledby="tab-mail">
          <form
            className={`card card-body ${styles.pad}`}
            aria-label="บัญชีที่ใช้ส่งอีเมล"
            onSubmit={(e) => {
              e.preventDefault();
              if (dirty && tested && !busy) void save();
            }}
          >
            <div className={styles.head}>
              <h2>บัญชีที่ใช้ส่งอีเมล</h2>
              <span className={styles.hint}>ใช้ส่ง: ใบเสร็จลูกค้า · ยืนยันอีเมล · กู้บัญชี</span>
            </div>
            <div className="field">
              <span id="mail-preset">ผู้ให้บริการ</span>
              <div className="seg" role="group" aria-labelledby="mail-preset">
                {PRESETS.map((p) => (
                  <button key={p.id} type="button" aria-pressed={preset === p.id} onClick={() => pickPreset(p.id)}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.grid2}>
              <label className="field">
                เซิร์ฟเวอร์ (host)
                <input className={`input ${styles.mono}`} required maxLength={253} autoComplete="off" spellCheck={false} placeholder="smtp.example.com" value={f.host} onChange={(e) => set({ host: e.target.value })} />
              </label>
              <label className="field">
                พอร์ต / การเข้ารหัส
                <Picker
                  title="พอร์ต / การเข้ารหัส"
                  value={String(f.port)}
                  onChange={(p) => set({ port: Number(p) })}
                  options={(PORTS.some((p) => p.port === f.port) ? PORTS : [...PORTS, { port: f.port, label: `${f.port}` }]).map((p) => ({ value: String(p.port), label: p.label }))}
                />
              </label>
            </div>
            <label className="field">
              ชื่อผู้ใช้ (อีเมลที่ใช้เข้าสู่ระบบ)
              <input className={`input ${styles.mono}`} required maxLength={200} autoComplete="off" spellCheck={false} value={f.username} onChange={(e) => setUser(e.target.value)} />
            </label>
            <div className="field">
              <span id="mail-pw">รหัสผ่าน / App password</span>
              {showPw ? (
                <>
                  <input
                    className={`input ${styles.mono}`}
                    type="password"
                    aria-labelledby="mail-pw"
                    aria-describedby="mail-pw-hint"
                    autoComplete="new-password"
                    maxLength={200}
                    placeholder={preset === 'gmail' ? 'รหัส 16 ตัวจาก Google (เว้นวรรคได้)' : 'รหัสผ่านของบัญชีอีเมลนี้'}
                    value={f.password}
                    onChange={(e) => set({ password: e.target.value })}
                  />
                  <span className={styles.hint} id="mail-pw-hint">
                    {accountMoved ? 'เปลี่ยนเซิร์ฟเวอร์หรือชื่อผู้ใช้ ต้องพิมพ์รหัสผ่านใหม่ · ' : acc && !acc.hasPassword ? 'ใช้รหัสผ่านเดิมไม่ได้แล้ว (กุญแจของระบบเปลี่ยน) · พิมพ์ใหม่ · ' : ''}
                    {preset === 'gmail' ? (
                      <>
                        Gmail ใช้ App password (
                        <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
                          myaccount.google.com/apppasswords
                        </a>
                        ) ไม่ใช่รหัสผ่านปกติ
                      </>
                    ) : (
                      'ระบบเข้ารหัสก่อนเก็บ และไม่แสดงรหัสผ่านอีก'
                    )}
                    {acc?.hasPassword && pwEditing && !accountMoved && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          className="link"
                          onClick={() => {
                            setPwEditing(false);
                            set({ password: '' });
                          }}
                        >
                          ไม่เปลี่ยน ใช้รหัสเดิม
                        </button>
                      </>
                    )}
                  </span>
                </>
              ) : (
                <div className={styles.secret}>
                  <span>ตั้งไว้แล้ว · ระบบไม่แสดงรหัสผ่านอีก</span>
                  <button type="button" className="btn btn-sm" onClick={() => setPwEditing(true)}>
                    เปลี่ยนรหัสผ่าน
                  </button>
                </div>
              )}
            </div>
            <hr className={styles.hr} />
            <div className={styles.grid2}>
              <label className="field">
                ชื่อผู้ส่งที่ลูกค้าเห็น
                <input className="input" required maxLength={80} value={f.fromName} placeholder="เช่น ชื่อระบบ" onChange={(e) => set({ fromName: e.target.value })} />
              </label>
              <label className="field">
                อีเมลผู้ส่ง
                <input className={`input ${styles.mono}`} type="email" required maxLength={200} autoComplete="off" spellCheck={false} value={f.fromEmail} onChange={(e) => set({ fromEmail: e.target.value })} />
              </label>
            </div>
            <div className={styles.preview}>
              ลูกค้าเห็นในกล่องจดหมาย: <b>{f.fromName.trim() || '—'}</b> <span className={`muted ${styles.mono}`}>&lt;{f.fromEmail.trim() || '—'}&gt;</span>
            </div>
            {fromMismatch && <div className="alert alert-warn">Gmail ส่งในนามอีเมลอื่นไม่ได้ · อีเมลผู้ส่งต้องเป็นอีเมลเดียวกับชื่อผู้ใช้</div>}
            {check && (
              <div className={`alert ${check.ok ? 'alert-ok' : 'alert-danger'}`} role={check.ok ? 'status' : 'alert'}>
                {check.text}
              </div>
            )}
            {saved && (
              <div className="alert alert-ok" role="status">
                {saved}
              </div>
            )}
            <div className={styles.actions}>
              <button type="button" className="btn" disabled={!ready || !!busy} onClick={() => void test()}>
                {busy === 'test' ? <Busy>กำลังเข้าสู่ระบบอีเมล…</Busy> : 'ทดสอบเชื่อมต่อ'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={!dirty || !tested || !!busy}>
                {busy === 'save' ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}
              </button>
              <span className={styles.hint}>{saveHint}</span>
            </div>
          </form>

          <div className={styles.stack}>
            <section className={`card card-body ${styles.pad}`} aria-label="สถานะการส่งอีเมล">
              <div className={styles.head}>
                <h2>สถานะ</h2>
                <span className={`badge ${!data.enabled ? 'badge-warn' : data.source === 'none' ? 'badge-warn' : 'badge-ok'}`}>
                  {!data.enabled ? 'ปิดอยู่ · ส่งอีเมลไม่ได้' : data.source === 'none' ? 'ยังไม่ได้ตั้งบัญชี' : 'ส่งได้'}
                </span>
              </div>
              <dl className={styles.kv}>
                <dt>ใช้ค่าจาก</dt>
                <dd>{sourceText}</dd>
                <dt>ทดสอบล่าสุด</dt>
                <dd>{data.lastTest ? `${thaiDateTime(data.lastTest.at)} · ${data.lastTest.ok ? 'ผ่าน' : 'ไม่ผ่าน'}` : '—'}</dd>
                <dt>ส่งไม่ได้ล่าสุด</dt>
                <dd>{data.stats.lastFailure ? `${thaiDateTime(data.stats.lastFailure.at)} · ${fail(data.stats.lastFailure.code)}` : '—'}</dd>
              </dl>
              <div className={styles.stat}>
                <div>
                  <span>ส่งแล้ววันนี้</span>
                  <b>{data.stats.today.sent}</b>
                </div>
                <div>
                  <span>ส่งไม่ได้วันนี้</span>
                  <b>{data.stats.today.failed}</b>
                </div>
                <div>
                  <span>ส่งแล้ว 7 วัน</span>
                  <b>{data.stats.week.sent}</b>
                </div>
              </div>
            </section>

            <form
              className={`card card-body ${styles.pad}`}
              aria-label="ส่งอีเมลทดสอบ"
              onSubmit={(e) => {
                e.preventDefault();
                void sendTest();
              }}
            >
              <h2 style={{ margin: 0, fontSize: 16 }}>ส่งอีเมลทดสอบ</h2>
              <label className="field">
                ส่งถึง
                <input className={`input ${styles.mono}`} type="email" required maxLength={200} value={to} onChange={(e) => {
                  setTo(e.target.value);
                  setSent(null);
                }} />
              </label>
              <button type="submit" className="btn" disabled={!data.enabled || dirty || !!busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to.trim())} style={{ alignSelf: 'flex-start' }}>
                {busy === 'send' ? <Busy>กำลังส่ง…</Busy> : 'ส่งอีเมลทดสอบ 1 ฉบับ'}
              </button>
              {sent && (
                <div className={`alert ${sent.ok ? 'alert-ok' : 'alert-danger'}`} role={sent.ok ? 'status' : 'alert'}>
                  {sent.text}
                </div>
              )}
              <span className={styles.hint}>{dirty ? 'บันทึกค่าที่แก้ก่อน แล้วจึงส่งทดสอบ · ' : ''}ใช้บัญชีที่บันทึกแล้ว · ไม่เห็นในกล่องจดหมาย ให้ดูโฟลเดอร์สแปม</span>
            </form>

            <section className={`card card-body ${styles.pad}`} aria-label="ประวัติการเปลี่ยน">
              <div className={styles.head}>
                <h2>ประวัติการเปลี่ยน</h2>
                <Link href="/ops/audit" className={styles.hint}>
                  ดูทั้งหมดในประวัติการกระทำ
                </Link>
              </div>
              {data.history.length === 0 ? (
                <span className={styles.hint}>ยังไม่มีการเปลี่ยนจากหน้านี้</span>
              ) : (
                <ul className={styles.log}>
                  {data.history.map((h, i) => (
                    <li key={`${h.at}-${i}`}>
                      <time dateTime={h.at}>{thaiDateTime(h.at)}</time>
                      <span>{historyText(h)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <span className={styles.hint}>ไม่เก็บรหัสผ่านในประวัติ · บอกแค่ว่าเปลี่ยน</span>
            </section>

            {toggleErr && (
              <div className="alert alert-danger" role="alert">
                {toggleErr}
              </div>
            )}
            {data.enabled && busy ? (
              <button type="button" className="btn btn-sm btn-danger" style={{ alignSelf: 'flex-start' }} disabled>
                ปิดการส่งอีเมลทั้งระบบ
              </button>
            ) : data.enabled ? (
              <div>
                <ConfirmButton danger label="ปิดการส่งอีเมลทั้งระบบ" className="btn btn-sm btn-danger" onConfirm={() => void toggle(false)} />
              </div>
            ) : (
              <button type="button" className="btn btn-sm btn-primary" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void toggle(true)}>
                เปิดการส่งอีเมลอีกครั้ง
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function historyText(h: OpsMailSettings['history'][number]): string {
  const who = h.by ?? 'ระบบ';
  const d = (h.detail ?? {}) as { passwordChanged?: boolean; to?: string; ok?: boolean; code?: string; host?: string };
  switch (h.action) {
    case 'update':
      return `${who} บันทึกบัญชี ${d.host ?? ''}${d.passwordChanged ? ' (รวมรหัสผ่าน)' : ' (รหัสผ่านเดิม)'}`;
    case 'enable':
      return `${who} เปิดการส่งอีเมล`;
    case 'disable':
      return `${who} ปิดการส่งอีเมล`;
    case 'test_send':
      return `${who} ส่งทดสอบถึง ${d.to ?? ''} · ${d.ok ? 'สำเร็จ' : `ไม่สำเร็จ${d.code ? ` (${fail(d.code)})` : ''}`}`;
    default:
      return who;
  }
}
