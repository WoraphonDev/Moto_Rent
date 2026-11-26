'use client';

import { useState } from 'react';
import { Skeleton } from '@/components/motion';
import { SaveBar } from '@/components/save-bar';
import { useMe } from '@/components/shell';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, type Accommodation } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import f from '../settings-form.module.css';
import type { NoticeT } from '../use-settings';

type Draft = { name: string; payLater: boolean; noDeposit: boolean; active: boolean };

/**
 * ตั้งค่า · ที่พักคู่ค้า (ช่วง 5 · ใหม่ · เจ้าของเท่านั้น · mock stay แบบ 1 ข้อ 3)
 * รายชื่อที่พักให้พนักงานเลือกตอนปล่อยเช่า · ติ๊กสิทธิ์คู่ค้า "จ่ายภายหลังได้" / "ไม่ต้องมัดจำ" = ค่าเริ่มต้นตอนปล่อยเช่า
 * ปิดใช้แทนการลบ (สัญญาเดิมยังอ้างถึง)
 */
export default function StaysSettingsPage() {
  const { me } = useMe();
  const list = useLoad(() => (me.role === 'owner' ? api.get<Accommodation[]>('/v1/accommodations').then((r) => r.data) : Promise.resolve([])), [me.role]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [add, setAdd] = useState<Draft>({ name: '', payLater: false, noDeposit: false, active: true });
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);

  if (me.role !== 'owner') {
    return (
      <div className={f.page}>
        <PageHeader title="ที่พักคู่ค้า" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const rows = list.data ?? [];
  const value = (a: Accommodation): Draft => drafts[a.id] ?? { name: a.name, payLater: a.payLater, noDeposit: a.noDeposit, active: a.active };
  const changed = rows.filter((a) => {
    const d = drafts[a.id];
    return d && (d.name.trim() !== a.name || d.payLater !== a.payLater || d.noDeposit !== a.noDeposit || d.active !== a.active);
  });
  const edit = (a: Accommodation, patch: Partial<Draft>) => setDrafts((x) => ({ ...x, [a.id]: { ...value(a), ...patch } }));

  async function save() {
    if (!changed.length) return;
    if (changed.some((a) => !value(a).name.trim())) return setNotice({ kind: 'danger', text: 'ชื่อที่พักต้องไม่ว่าง' });
    setBusy(true);
    setNotice(null);
    try {
      for (const a of changed) {
        const d = value(a);
        const body: Record<string, unknown> = {};
        if (d.name.trim() !== a.name) body.name = d.name.trim();
        if (d.payLater !== a.payLater) body.payLater = d.payLater;
        if (d.noDeposit !== a.noDeposit) body.noDeposit = d.noDeposit;
        if (d.active !== a.active) body.active = d.active;
        await api.patch(`/v1/accommodations/${a.id}`, body);
      }
      setDrafts({});
      setNotice({ kind: 'ok', text: 'บันทึกที่พักแล้ว · สัญญาที่ปล่อยไปแล้วใช้สิทธิ์ ณ ตอนปล่อยเหมือนเดิม' });
      await list.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      await list.reload();
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!add.name.trim()) return;
    try {
      await api.post('/v1/accommodations', { name: add.name.trim(), payLater: add.payLater, noDeposit: add.noDeposit });
      setAdd({ name: '', payLater: false, noDeposit: false, active: true });
      setNotice({ kind: 'ok', text: 'เพิ่มที่พักแล้ว' });
      await list.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  const flags = (d: Draft, on: (p: Partial<Draft>) => void, who: string) => (
    <>
      <label className={f.check}>
        <input type="checkbox" aria-label={`${who} จ่ายภายหลังได้`} checked={d.payLater} onChange={(e) => on({ payLater: e.target.checked })} />
        จ่ายภายหลังได้
      </label>
      <label className={f.check}>
        <input type="checkbox" aria-label={`${who} ไม่ต้องมัดจำ`} checked={d.noDeposit} onChange={(e) => on({ noDeposit: e.target.checked })} />
        ไม่ต้องมัดจำ
      </label>
    </>
  );

  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="ที่พักคู่ค้า" />
      <Notice notice={notice ?? (list.error ? { kind: 'danger', text: list.error } : null)} />
      <form
        id="stays-form"
        className={`card ${f.form}`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          พนักงานเลือกที่พักจากรายการนี้ตอนปล่อยเช่า (ชื่อไม่เพี้ยน รายงานแยกตามที่พักได้) · ร้านที่ไม่มีคู่ค้าไม่ต้องติ๊กอะไร · จ่ายภายหลัง + ไม่มัดจำ กับที่พักที่ไม่ใช่คู่ค้าทั้งสองข้อ = รายการเสี่ยง
        </p>
        {!list.data && !list.error && <Skeleton h={160} />}
        {list.data && rows.length === 0 && <Empty>ยังไม่มีที่พักในรายการ</Empty>}
        <ul className={f.list}>
          {rows.map((a) => {
            const d = value(a);
            return (
              <li key={a.id} style={{ opacity: d.active ? 1 : 0.6 }}>
                <input className={`input ${f.grow}`} aria-label={`ชื่อที่พัก ${a.name}`} maxLength={80} value={d.name} onChange={(e) => edit(a, { name: e.target.value })} />
                {flags(d, (p) => edit(a, p), a.name)}
                <label className={f.check}>
                  <input type="checkbox" aria-label={`${a.name} ใช้อยู่`} checked={d.active} onChange={(e) => edit(a, { active: e.target.checked })} />
                  ใช้อยู่
                </label>
              </li>
            );
          })}
        </ul>
      </form>
      {/* ช่องเพิ่มขึ้นหลังรายการมา: ไม่ให้รายการที่ยาวกว่าโครงโหลดดันช่องนี้ลง (จอไม่กระโดด) */}
      {(list.data || list.error) && (
        <form
          className={`card ${f.form}`}
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <h2 className={f.h2}>เพิ่มที่พัก</h2>
          <div className={f.list}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input className={`input ${f.grow}`} aria-label="ชื่อที่พักใหม่" maxLength={80} placeholder="เช่น Sairee Cottage" value={add.name} onChange={(e) => setAdd((x) => ({ ...x, name: e.target.value }))} />
              {flags(add, (p) => setAdd((x) => ({ ...x, ...p })), 'ที่พักใหม่')}
              <button className="btn" disabled={!add.name.trim()}>
                + เพิ่ม
              </button>
            </div>
          </div>
        </form>
      )}
      <SaveBar dirty={changed.length} busy={busy} formId="stays-form" onReset={() => setDrafts({})} />
    </div>
  );
}
