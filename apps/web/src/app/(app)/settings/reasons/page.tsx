'use client';

import { useState } from 'react';
import { Tabs } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Notice, PageHeader } from '@/components/ui';
import { REASON_KIND_LABEL, useReasons, type ReasonKind, type ReasonOption } from '@/components/reason-picker';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import f from '../settings-form.module.css';
import styles from './reasons.module.css';
import type { NoticeT } from '../use-settings';

const KINDS = Object.keys(REASON_KIND_LABEL) as ReasonKind[];

/**
 * ตั้งค่า · เหตุผล (ADR 0004 ขั้น 4 · mock "ReasonsSlots" · เจ้าของ)
 * 8 ชนิด · ชุดตั้งต้นจากระบบ · เพิ่ม/ซ่อน (ไม่มีลบ ประวัติเก่าอ้างถึง) · จำนวนครั้งที่ใช้ 30 วัน = รู้ว่าอะไรเกิดบ่อย
 */
export default function ReasonsSettingsPage() {
  const { me } = useMe();
  const list = useReasons();
  const [kind, setKind] = useState<ReasonKind>('rental_cancel');
  const [adding, setAdding] = useState('');
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);
  const owner = me.role === 'owner';

  if (!owner) {
    return (
      <div className={f.page}>
        <PageHeader title="เหตุผล" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const rows = (list.data ?? []).filter((r) => r.kind === kind);
  const max = Math.max(1, ...rows.map((r) => r.uses30d ?? 0));
  const total = rows.reduce((s, r) => s + (r.uses30d ?? 0), 0);

  async function run(fn: () => Promise<unknown>, text: string) {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'ok', text });
      await list.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · ตัวเลือกที่พนักงานแตะเลือก" title="เหตุผล" />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        ทุกจุดที่ต้องใส่เหตุผลแสดงรายการนี้ให้แตะ · “อื่น ๆ” ให้พิมพ์เองมีเสมอ · ซ่อนแล้วพนักงานไม่เห็น (ประวัติเก่ายังอยู่)
      </p>
      <Notice notice={notice} />
      {list.error && <Notice notice={{ kind: 'danger', text: list.error }} />}
      <Tabs<ReasonKind> label="ชนิดเหตุผล" value={kind} onChange={setKind} tabs={KINDS.map((k) => ({ value: k, label: REASON_KIND_LABEL[k] }))} />
      <section className="card">
        <div className="card-head">
          <h2>{REASON_KIND_LABEL[kind]}</h2>
          <span className="muted" style={{ fontSize: 12.5 }}>
            ใช้ {total} ครั้ง · 30 วันล่าสุด
          </span>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {!list.data && !list.error && <div className="skeleton" style={{ height: 160 }} />}
          <ul className={`${styles.list} motion-list`}>
            {rows.map((r) => (
              <Row key={r.id} r={r} max={max} busy={busy} onToggle={() => run(() => api.patch(`/v1/reasons/${r.id}`, { hidden: !r.hidden }), r.hidden ? `แสดง “${r.label}” แล้ว` : `ซ่อน “${r.label}” แล้ว`)} />
            ))}
          </ul>
          <form
            className={styles.add}
            onSubmit={(e) => {
              e.preventDefault();
              const label = adding.trim();
              if (!label) return;
              void run(async () => {
                await api.post('/v1/reasons', { kind, label });
                setAdding('');
              }, `เพิ่ม “${label}” แล้ว`);
            }}
          >
            <input className="input" maxLength={80} aria-label="เหตุผลใหม่" placeholder="เพิ่มเหตุผล เช่น ลูกค้าหาที่พักไม่ได้" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <button className="btn" disabled={busy || !adding.trim()}>
              + เพิ่ม
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}

function Row({ r, max, busy, onToggle }: { r: ReasonOption; max: number; busy: boolean; onToggle: () => void }) {
  const uses = r.uses30d ?? 0;
  return (
    <li className={styles.row} data-off={r.hidden || undefined}>
      <b className={styles.label}>{r.label}</b>
      <span className={styles.bar} aria-hidden="true">
        <i style={{ width: `${Math.round((uses / max) * 100)}%` }} />
      </span>
      <span className={styles.use}>{uses} ครั้ง</span>
      {r.hidden && <span className="badge badge-neutral">ซ่อนอยู่</span>}
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onToggle}>
        {r.hidden ? 'แสดง' : 'ซ่อน'}
      </button>
    </li>
  );
}
