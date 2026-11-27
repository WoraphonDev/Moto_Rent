'use client';

import { useEffect, useState } from 'react';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';

type Kind = 'cancel_after_release' | 'cash_mismatch' | 'fleet_missing' | 'morning_count_overdue' | 'platform_invoice';
const KIND_LABEL: Record<Kind, string> = {
  cancel_after_release: 'ยกเลิกสัญญาหลังปล่อยรถ',
  cash_mismatch: 'ปิดกะแล้วยอดเงินสดไม่ตรง',
  fleet_missing: 'นับรถแล้วมีคันที่ไม่เจอ',
  morning_count_overdue: 'เลย 9:00 ยังไม่นับรถเช้า',
  platform_invoice: 'บิลค่าบริการระบบออกแล้ว / ครบกำหนด / เลยกำหนด',
};
const STATUS_LABEL: Record<string, string> = { pending: 'รอส่ง', retrying: 'กำลังลองใหม่', sent: 'ส่งแล้ว', failed: 'ล้มเหลว' };

interface Settings {
  disabledKinds: Kind[];
  kinds: Kind[];
  recipients: Array<{ userId: string; displayName: string; role: 'owner' | 'manager'; receives: boolean; devices: number }>;
  push: { enabled: boolean; publicKey: string | null };
  myDevices: Array<{ id: string; label: string | null; disabled: boolean; lastError: string | null }>;
}
interface Delivery {
  id: string;
  at: string;
  title: string;
  recipient: string;
  status: string;
  attempts: number;
  lastError: string | null;
}

function urlB64ToUint8Array(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** NTF-01 · การแจ้งเตือน (เจ้าของแก้ได้ · ผู้จัดการดูและเปิดบนเครื่องตัวเองได้) · Q3-A */
export default function NotificationSettingsPage() {
  const { me } = useMe();
  const isOwner = me.role === 'owner';
  const st = useLoad(() => api.get<Settings>('/v1/notifications/settings').then((r) => r.data));
  const hist = useLoad(() => api.get<{ rows: Delivery[] }>('/v1/notifications/deliveries').then((r) => r.data.rows));
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ disabled: Set<Kind>; managers: Set<string> } | null>(null);
  const [device, setDevice] = useState<'unknown' | 'unsupported' | 'denied' | 'off' | 'on'>('unknown');
  const [, setEndpoint] = useState<string | null>(null);

  useEffect(() => {
    if (st.data && !draft) setDraft({ disabled: new Set(st.data.disabledKinds), managers: new Set(st.data.recipients.filter((r) => r.role === 'manager' && r.receives).map((r) => r.userId)) });
  }, [st.data, draft]);
  useEffect(() => {
    (async () => {
      if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') return setDevice('unsupported');
      if (Notification.permission === 'denied') return setDevice('denied');
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setEndpoint(sub?.endpoint ?? null);
      setDevice(sub ? 'on' : 'off');
    })().catch(() => setDevice('unsupported'));
  }, []);

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (st.error) return <Notice notice={{ kind: 'danger', text: st.error }} />;
  if (!st.data || !draft) return <PageSkeleton />;
  const s = st.data;

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ kind: 'ok', text: await fn() });
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  const enableDevice = () =>
    run(async () => {
      if (!s.push.publicKey) throw new Error('push_not_configured');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setDevice(perm === 'denied' ? 'denied' : 'off');
        return 'ยังไม่ได้อนุญาตการแจ้งเตือนบนเครื่องนี้';
      }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(s.push.publicKey) as BufferSource });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await api.post('/v1/notifications/subscriptions', { endpoint: json.endpoint, keys: json.keys, label: navigator.platform || 'เครื่องนี้' });
      setEndpoint(json.endpoint);
      setDevice('on');
      await st.reload();
      return 'เปิดแจ้งเตือนบนเครื่องนี้แล้ว';
    });

  const disableDevice = () =>
    run(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api.delete('/v1/notifications/subscriptions', { endpoint: sub.endpoint }).catch(() => undefined);
        await sub.unsubscribe();
      }
      setDevice('off');
      setEndpoint(null);
      await st.reload();
      return 'ปิดแจ้งเตือนบนเครื่องนี้แล้ว';
    });

  const sendTest = () =>
    run(async () => {
      await api.post('/v1/notifications/test');
      setTimeout(() => void hist.reload(), 20_000);
      return 'ส่งทดสอบแล้ว · ดูในกระดิ่งด้านบนและบนเครื่องที่เปิดไว้ภายในไม่กี่วินาที';
    });

  const save = () =>
    run(async () => {
      await api.put('/v1/notifications/settings', { disabledKinds: [...draft.disabled], managerIds: [...draft.managers] });
      await st.reload();
      return 'บันทึกการแจ้งเตือนแล้ว';
    });

  const toggle = <T,>(set: Set<T>, v: T) => {
    const n = new Set(set);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    return n;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
      <PageHeader kicker="ตั้งค่า · เจ้าของ (ผู้จัดการดูได้)" title="การแจ้งเตือน" />
      <Notice notice={notice} />
      <section className="card">
        <div className="card-head">
          <h2>ช่องทาง</h2>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <b>กล่องแจ้งเตือนในแอป</b> <span className="badge badge-ok">ใช้อยู่</span>
            <span className="muted" style={{ display: 'block', fontSize: 13 }}>
              กระดิ่งด้านบน · ไม่ต้องตั้งค่า · มีทุกรายการเสมอแม้ส่งบนเครื่องไม่สำเร็จ
            </span>
          </div>
          {/* ระบบยังไม่เปิดการแจ้งเตือนบนเครื่อง = ไม่มีอะไรให้กด · เหลือบรรทัดเดียว (เดิมมีปุ่ม "ส่งทดสอบ" ที่ใช้ไม่ได้) */}
          {!s.push.enabled ? (
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              แจ้งเตือนบนเครื่อง (มือถือ/คอม): ยังไม่เปิดใช้ในระบบ · เปิดเมื่อไหร่จะกดเปิดได้ที่นี่
            </p>
          ) : (
          <div>
            <b>แจ้งเตือนบนเครื่องนี้</b>{' '}
            <span className={`badge ${device === 'on' ? 'badge-ok' : 'badge-neutral'}`}>{device === 'on' ? 'เปิดอยู่' : 'ปิดอยู่'}</span>
            <span className="muted" style={{ display: 'block', fontSize: 13 }}>
              {device === 'unsupported'
                  ? 'เบราว์เซอร์นี้ไม่รองรับ · iPhone ต้อง "เพิ่มไปหน้าจอโฮม" ก่อน (iOS 16.4 ขึ้นไป) แล้วเปิดจากไอคอน'
                  : device === 'denied'
                    ? 'เครื่องนี้ปิดการแจ้งเตือนของเว็บนี้ไว้ · เปิดได้ที่การตั้งค่าเบราว์เซอร์'
                    : 'ไม่รับประกันการส่งถึง 100% · ทุกรายการยังอยู่ในกล่องแจ้งเตือน'}
            </span>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              {device === 'off' && (
                <button className="btn btn-primary" disabled={busy} onClick={() => void enableDevice()}>
                  เปิดแจ้งเตือนบนเครื่องนี้
                </button>
              )}
              {device === 'on' && (
                <button className="btn" disabled={busy} onClick={() => void disableDevice()}>
                  ปิดแจ้งเตือนบนเครื่องนี้
                </button>
              )}
              {/* ส่งทดสอบได้เฉพาะเครื่องที่เปิดรับแล้ว */}
              {device === 'on' && (
                <button className="btn" disabled={busy} onClick={() => void sendTest()}>
                  ส่งทดสอบ
                </button>
              )}
            </div>
            {s.myDevices.some((d) => d.disabled) && (
              <span className="field-error" style={{ display: 'block', marginTop: 6 }}>
                มีเครื่องของคุณที่ส่งไม่ได้และถูกหยุดส่งแล้ว ({s.myDevices.find((d) => d.disabled)?.lastError ?? 'ผู้รับปิดการแจ้งเตือน'}) · ถ้าเป็นเครื่องนี้ กดปิดแล้วเปิดใหม่
              </span>
            )}
          </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>ผู้รับ</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            เจ้าของและผู้จัดการเท่านั้น · พนักงานไม่รับ
          </span>
        </div>
        <ul className="card-body" style={{ listStyle: 'none', margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {s.recipients.map((r) => (
            <li key={r.userId}>
              {r.role === 'owner' ? (
                <span>
                  <b>{r.displayName}</b> · เจ้าของ (รับเสมอ) · {r.devices} เครื่อง
                </span>
              ) : (
                <label className="check">
                  <input type="checkbox" disabled={!isOwner} checked={draft.managers.has(r.userId)} onChange={() => setDraft({ ...draft, managers: toggle(draft.managers, r.userId) })} />
                  {r.displayName} · ผู้จัดการ · {r.devices} เครื่อง
                </label>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>เรื่องที่จะแจ้ง</h2>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {s.kinds.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" disabled={!isOwner} checked={!draft.disabled.has(k)} onChange={() => setDraft({ ...draft, disabled: toggle(draft.disabled, k) })} />
              {KIND_LABEL[k]}
            </label>
          ))}
          <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
            ข้อความไม่มีเลขหรือชื่อในพาสปอร์ต และไม่มีลิงก์ที่ใช้เข้าระบบได้ · กดแล้วต้องเข้าระบบตามปกติ
          </p>
          {isOwner && (
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void save()}>
              บันทึก
            </button>
          )}
        </div>
      </section>

      {/* ยังไม่เคยส่งบนเครื่อง = ไม่ต้องมีตารางว่าง */}
      {!!hist.data?.length && (
      <section className="card">
        <div className="card-head">
          <h2>ประวัติการส่ง 30 วัน</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            แจ้งหนึ่งเรื่อง = ส่งครั้งเดียวต่อเครื่องของผู้รับ
          </span>
        </div>
        <div className="scroll-x">
          <table className="table table-stack">
            <thead>
              <tr>
                <th>เวลา</th>
                <th>เรื่อง</th>
                <th>ผู้รับ</th>
                <th>ช่องทาง</th>
                <th>สถานะ</th>
              </tr>
            </thead>
            <tbody>
              {hist.data?.map((d) => (
                <tr key={d.id}>
                  <td data-label="เวลา">{dateTimeText(d.at)}</td>
                  <td data-label="เรื่อง">{d.title}</td>
                  <td data-label="ผู้รับ">{d.recipient}</td>
                  <td data-label="ช่องทาง">บนเครื่อง</td>
                  <td data-label="สถานะ">
                    <span className={`badge ${d.status === 'sent' ? 'badge-ok' : d.status === 'failed' ? 'badge-danger' : 'badge-warn'}`}>{STATUS_LABEL[d.status] ?? d.status}</span>
                    {d.status === 'failed' && d.lastError && (
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {d.lastError} · ลอง {d.attempts} ครั้ง หยุดแล้ว · ยังอยู่ในกล่องแจ้งเตือนในแอป
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </div>
  );
}
