'use client';

import { useState } from 'react';
import { Skeleton } from '@/components/motion';
import { SaveBar } from '@/components/save-bar';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, type PayLaterReason } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import f from '../settings-form.module.css';
import type { NoticeT } from '../use-settings';

type Draft = { label: string; hidden: boolean; partnerDefault: boolean };

/**
 * ตั้งค่า · เหตุผลจ่ายภายหลัง (ช่วง 5 · ใหม่ · เจ้าของเท่านั้น)
 * ตัวเลือกที่พนักงานเลือกตอนปล่อยเช่าแบบจ่ายภายหลัง · ซ่อนได้ (ไม่ลบ ประวัติเดิมยังอ้างถึง) · ค่าเริ่มต้นของแขกที่พักคู่ค้าได้ 1 ข้อ
 */
export default function PayLaterSettingsPage() {
  const { me } = useMe();
  const list = useLoad(() => (me.role === 'owner' ? api.get<PayLaterReason[]>('/v1/pay-later-reasons').then((r) => r.data) : Promise.resolve([])), [me.role]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [adding, setAdding] = useState('');
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);

  if (me.role !== 'owner') {
    return (
      <div className={f.page}>
        <PageHeader title="เหตุผลจ่ายภายหลัง" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const rows = list.data ?? [];
  const value = (r: PayLaterReason): Draft => drafts[r.id] ?? { label: r.label, hidden: r.hidden, partnerDefault: r.partnerDefault };
  const changed = rows.filter((r) => {
    const d = drafts[r.id];
    return d && (d.label.trim() !== r.label || d.hidden !== r.hidden || d.partnerDefault !== r.partnerDefault);
  });
  const edit = (r: PayLaterReason, patch: Partial<Draft>) => setDrafts((x) => ({ ...x, [r.id]: { ...value(r), ...patch } }));
  /** r = null → ไม่มีค่าเริ่มต้น */
  const setDefault = (r: PayLaterReason | null) =>
    setDrafts((x) => {
      const next = { ...x };
      for (const o of rows) next[o.id] = { ...(x[o.id] ?? { label: o.label, hidden: o.hidden, partnerDefault: o.partnerDefault }), partnerDefault: !!r && o.id === r.id };
      return next;
    });

  async function save() {
    if (!changed.length) return;
    if (changed.some((r) => !value(r).label.trim())) return setNotice({ kind: 'danger', text: 'เหตุผลต้องไม่ว่าง' });
    setBusy(true);
    setNotice(null);
    try {
      // ค่าเริ่มต้นใหม่ส่งก่อน (ระบบเอาค่าเริ่มต้นเดิมออกเอง)
      const ordered = [...changed].sort((a, b) => Number(value(b).partnerDefault) - Number(value(a).partnerDefault));
      for (const r of ordered) {
        const d = value(r);
        const body: Record<string, unknown> = {};
        if (d.label.trim() !== r.label) body.label = d.label.trim();
        if (d.hidden !== r.hidden) body.hidden = d.hidden;
        if (d.partnerDefault !== r.partnerDefault && d.partnerDefault) body.partnerDefault = true;
        if (d.partnerDefault !== r.partnerDefault && !d.partnerDefault && !rows.some((o) => o.id !== r.id && value(o).partnerDefault)) body.partnerDefault = false;
        if (Object.keys(body).length) await api.patch(`/v1/pay-later-reasons/${r.id}`, body);
      }
      setDrafts({});
      setNotice({ kind: 'ok', text: 'บันทึกเหตุผลจ่ายภายหลังแล้ว' });
      await list.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      await list.reload();
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    if (!adding.trim()) return;
    try {
      await api.post('/v1/pay-later-reasons', { label: adding.trim() });
      setAdding('');
      setNotice({ kind: 'ok', text: 'เพิ่มเหตุผลแล้ว' });
      await list.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="เหตุผลจ่ายภายหลัง" />
      <Notice notice={notice ?? (list.error ? { kind: 'danger', text: list.error } : null)} />
      <form
        id="paylater-form"
        className={`card ${f.form}`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          ตัวเลือกที่พนักงานต้องเลือกเมื่อปล่อยเช่าแบบจ่ายภายหลัง · ซ่อนแล้วสัญญาเดิมยังเห็นเหตุผลเดิม · "ค่าเริ่มต้นคู่ค้า" = เลือกให้เองเมื่อแขกพักที่พักคู่ค้าที่จ่ายภายหลังได้
        </p>
        {!list.data && !list.error && <Skeleton h={160} />}
        {list.data && rows.length === 0 && <Empty>ยังไม่มีเหตุผล</Empty>}
        <ul className={f.list}>
          {rows.map((r) => {
            const d = value(r);
            return (
              <li key={r.id}>
                <input className={`input ${f.grow}`} aria-label={`เหตุผล ${r.label}`} maxLength={80} value={d.label} onChange={(e) => edit(r, { label: e.target.value })} />
                <label className={f.check}>
                  <input type="radio" name="partnerDefault" checked={d.partnerDefault} disabled={d.hidden} onChange={() => setDefault(r)} />
                  ค่าเริ่มต้นคู่ค้า
                </label>
                <label className={f.check}>
                  {/* ซ่อนข้อที่เป็นค่าเริ่มต้น = เอาค่าเริ่มต้นออกด้วย (ข้อที่ซ่อนเลือกไม่ได้) */}
                  <input type="checkbox" checked={d.hidden} onChange={(e) => edit(r, { hidden: e.target.checked, ...(e.target.checked ? { partnerDefault: false } : {}) })} />
                  ซ่อน
                </label>
              </li>
            );
          })}
          {rows.length > 0 && (
            <li>
              <label className={f.check}>
                <input type="radio" name="partnerDefault" checked={!rows.some((r) => value(r).partnerDefault)} onChange={() => setDefault(null)} />
                ไม่มีค่าเริ่มต้นสำหรับคู่ค้า (พนักงานเลือกเอง)
              </label>
            </li>
          )}
        </ul>
      </form>
      {/* ช่องเพิ่มขึ้นหลังรายการมา: ไม่ให้รายการที่ยาวกว่าโครงโหลดดันช่องนี้ลง (จอไม่กระโดด) */}
      {(list.data || list.error) && (
        <form
          className={`card ${f.form}`}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <h2 className={f.h2}>เพิ่มเหตุผล</h2>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className={`input ${f.grow}`} aria-label="เหตุผลใหม่" maxLength={80} placeholder="เช่น ลูกค้าประจำ จ่ายตอนคืน" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <button className="btn" disabled={!adding.trim()}>
              + เพิ่ม
            </button>
          </div>
        </form>
      )}
      <SaveBar dirty={changed.length} busy={busy} formId="paylater-form" onReset={() => setDrafts({})} />
    </div>
  );
}
