'use client';

import { useState } from 'react';
import { useMe } from '@/components/shell';
import { Notice, PageHeader } from '@/components/ui';
import { useDrawerSlots } from '@/components/drawer-slots';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import f from '../settings-form.module.css';
import styles from '../reasons/reasons.module.css';
import type { NoticeT } from '../use-settings';

/**
 * ตั้งค่า · ช่องลิ้นชักพาสปอร์ต (ADR 0004 ขั้น 4 · mock "ReasonsSlots" · เจ้าของ)
 * เพิ่มเป็นชุด (A1–A20) หรือทีละช่อง · ปิดช่องที่ไม่ใช้ (ปิดช่องที่มีพาสปอร์ตอยู่ไม่ได้) · ยังไม่ตั้ง = ตอนปล่อยเช่าพิมพ์ช่องเหมือนเดิม
 */
export default function DrawerSlotsSettingsPage() {
  const { me } = useMe();
  const data = useDrawerSlots();
  const [prefix, setPrefix] = useState('A');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('20');
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);

  if (me.role !== 'owner') {
    return (
      <div className={f.page}>
        <PageHeader title="ช่องลิ้นชักพาสปอร์ต" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  // ครั้งละไม่เกิน 100 ช่อง (เท่าที่ระบบรับ)
  const n = Math.max(0, Number(to) - Number(from) + 1);
  const tooMany = n > 100;
  const held = new Map((data.data?.held ?? []).map((h) => [h.slot, h.customerName]));

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ kind: 'ok', text: await fn() });
      await data.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · มัดจำพาสปอร์ต" title="ช่องลิ้นชักพาสปอร์ต" />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        ตอนปล่อยเช่าแบบยึดพาสปอร์ต พนักงานแตะเลือกช่องที่ว่าง (เห็นช่องที่มีพาสปอร์ตอยู่) · ร้านที่ยังไม่ตั้งช่อง = พิมพ์ช่องเหมือนเดิม
      </p>
      <Notice notice={notice} />
      {data.error && <Notice notice={{ kind: 'danger', text: data.error }} />}
      <section className="card">
        <div className="card-head">
          <h2>เพิ่มช่องเป็นชุด</h2>
        </div>
        <form
          className="card-body"
          style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!n || tooMany) return;
            void run(async () => {
              const { data: r } = await api.post<{ added: string[]; skipped: number }>('/v1/drawer-slots', { prefix, from: Number(from), to: Number(to) });
              return `เพิ่ม ${r.added.length} ช่อง${r.skipped ? ` · ข้าม ${r.skipped} ช่องที่มีอยู่แล้ว` : ''}`;
            });
          }}
        >
          <label className="field" style={{ width: 110 }}>
            ตัวอักษร
            <input className="input" maxLength={3} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
          </label>
          <label className="field" style={{ width: 110 }}>
            ตั้งแต่
            <input className="input" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </label>
          <label className="field" style={{ width: 110 }}>
            ถึง
            <input className="input" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </label>
          {tooMany && <span className="field-error">เพิ่มได้ครั้งละไม่เกิน 100 ช่อง</span>}
          <button className="btn btn-primary" disabled={busy || !n || tooMany}>
            + เพิ่ม {n} ช่อง ({prefix}
            {from}–{prefix}
            {to})
          </button>
        </form>
      </section>
      <section className="card">
        <div className="card-head">
          <h2>ช่องทั้งหมด</h2>
          <span className="muted" style={{ fontSize: 12.5 }}>
            {data.data ? `${data.data.slots.filter((s) => s.active).length} ช่องที่ใช้ · มีพาสปอร์ตอยู่ ${held.size}` : ''}
          </span>
        </div>
        <div className="card-body">
          {!data.data && !data.error && <div className="skeleton" style={{ height: 120 }} />}
          {data.data && !data.data.slots.length && <p className="muted">ยังไม่มีช่อง · เพิ่มเป็นชุดด้านบน</p>}
          {data.data && data.data.held.some((h) => !data.data!.slots.some((s) => s.label === h.slot)) && (
            <div className="alert alert-info" style={{ marginBottom: 10 }}>
              พาสปอร์ตในช่องที่พิมพ์ไว้ก่อนมีรายการ:{' '}
              {data.data.held
                .filter((h) => !data.data!.slots.some((s) => s.label === h.slot))
                .map((h) => `${h.slot} (${h.customerName})`)
                .join(' · ')}{' '}
              · คืนตามปกติได้ · ครั้งต่อไปจะเลือกจากตาราง
            </div>
          )}
          <ul className={styles.list}>
            {(data.data?.slots ?? []).map((s) => (
              <li key={s.id} className={styles.row} data-off={!s.active || undefined}>
                <b className={styles.label}>{s.label}</b>
                {held.has(s.label) && <span className="badge badge-warn">พาสปอร์ตของ {held.get(s.label)}</span>}
                {!s.active && <span className="badge badge-neutral">ปิดใช้</span>}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy || (s.active && held.has(s.label))}
                  title={s.active && held.has(s.label) ? 'มีพาสปอร์ตอยู่ · ปิดไม่ได้' : undefined}
                  onClick={() => void run(async () => (await api.patch(`/v1/drawer-slots/${s.id}`, { active: !s.active }), s.active ? `ปิดช่อง ${s.label} แล้ว` : `เปิดช่อง ${s.label} แล้ว`))}
                >
                  {s.active ? 'ปิดใช้' : 'เปิดใช้'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
