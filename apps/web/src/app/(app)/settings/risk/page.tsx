'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Fold } from '@/components/fold';
import { Skeleton } from '@/components/motion';
import { SaveBar } from '@/components/save-bar';
import { useMe } from '@/components/shell';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { SettingsResponse } from '@/lib/api-p2';
import { baht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import f from '../settings-form.module.css';
import type { NoticeT } from '../use-settings';
import { moneyInput } from '@rental/core';

type Unit = 'baht' | 'count' | 'hours' | 'days' | 'km';
type Rule = {
  id: string;
  group: string;
  title: string;
  fixedHigh: boolean;
  needs: 'cashDrawerCap' | 'openHours' | null;
  enabled: boolean;
  params: Record<string, number>;
  paramDefs: Array<{ key: string; label: string; unit: Unit; default: number }>;
  mediumText: string;
  highText: string;
};
type Draft = { enabled: boolean; params: Record<string, string> };
const UNIT: Record<Unit, string> = { baht: 'บาท', count: 'ครั้ง', hours: 'ชม.', days: 'วัน', km: 'กม.' };
/** ค่าบนจอ: เงินเป็นบาท (เก็บเป็นสตางค์) */
const shown = (u: Unit, v: number) => String(u === 'baht' ? v / 100 : v);
const stored = (u: Unit, s: string) => {
  // ว่าง = ไม่ถูกต้อง (Number('') เป็น 0 จะกลายเป็นเกณฑ์ที่ขึ้นทุกครั้ง)
  if (!s.trim()) return null;
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return u === 'baht' ? Math.round(n * 100) : Number.isInteger(n) ? n : null;
};

/**
 * ตั้งค่า · เกณฑ์ความเสี่ยง (ช่วง 5 · ใหม่ · เจ้าของเท่านั้น · mock reports จอ 3)
 * 19 เรื่อง มีค่าตั้งต้นแล้ว · แก้ตัวเลขระดับกลาง/สูง · ปิดเรื่องที่ไม่สนใจได้ · เรื่องอันตรายจริง "สูงเสมอ" ปรับไม่ได้แต่ปิดได้
 */
export default function RiskSettingsPage() {
  const { me } = useMe();
  const isOwner = me.role === 'owner';
  const rules = useLoad(() => (isOwner ? api.get<{ groups: Array<{ id: string; title: string }>; rules: Rule[] }>('/v1/risk/rules').then((r) => r.data) : Promise.resolve(null)), [isOwner]);
  const shop = useLoad(() => (isOwner ? api.get<SettingsResponse>('/v1/settings').then((r) => r.data) : Promise.resolve(null)), [isOwner]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);

  if (!isOwner) {
    return (
      <div className={f.page}>
        <PageHeader title="เกณฑ์ความเสี่ยง" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const data = rules.data;
  const value = (r: Rule): Draft => drafts[r.id] ?? { enabled: r.enabled, params: Object.fromEntries(r.paramDefs.map((p) => [p.key, shown(p.unit, r.params[p.key] ?? p.default)])) };
  const changed = (data?.rules ?? []).filter((r) => {
    const d = drafts[r.id];
    if (!d) return false;
    return d.enabled !== r.enabled || r.paramDefs.some((p) => d.params[p.key] !== shown(p.unit, r.params[p.key] ?? p.default));
  });
  const edit = (r: Rule, patch: Partial<Draft>) => setDrafts((x) => ({ ...x, [r.id]: { ...value(r), ...patch } }));
  const s = shop.data?.settings;

  async function save(): Promise<boolean> {
    if (!changed.length) return true;
    setBusy(true);
    setNotice(null);
    const failed: string[] = [];
    for (const r of changed) {
      const d = value(r);
      const body: { enabled?: boolean; params?: Record<string, number> } = {};
      if (d.enabled !== r.enabled) body.enabled = d.enabled;
      const params: Record<string, number> = {};
      for (const p of r.paramDefs) {
        if (d.params[p.key] === shown(p.unit, r.params[p.key] ?? p.default)) continue;
        const v = stored(p.unit, d.params[p.key] ?? '');
        if (v === null) {
          failed.push(`${r.title}: ${p.label} ไม่ถูกต้อง`);
          continue;
        }
        params[p.key] = v;
      }
      if (Object.keys(params).length) body.params = params;
      // มีช่องผิด = ไม่ส่งเรื่องนี้เลย (ไม่บันทึกครึ่งๆ) ให้แก้แล้วกดบันทึกใหม่
      if (failed.some((f) => f.startsWith(`${r.title}:`))) continue;
      if (!Object.keys(body).length) continue;
      try {
        await api.put(`/v1/risk/rules/${r.id}`, body);
        setDrafts((x) => {
          const { [r.id]: _done, ...rest } = x;
          return rest;
        });
      } catch (e) {
        failed.push(`${r.title}: ${messageFor(e)}`);
      }
    }
    await rules.reload();
    setBusy(false);
    setNotice(failed.length ? { kind: 'danger', text: `บันทึกไม่ได้บางเรื่อง · ${failed.join(' · ')}` } : { kind: 'ok', text: 'บันทึกเกณฑ์แล้ว · รายงานความเสี่ยงใช้เกณฑ์ใหม่ทันที' });
    return failed.length === 0;
  }

  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="เกณฑ์ความเสี่ยง" />
      <Notice notice={notice ?? (rules.error ? { kind: 'danger', text: rules.error } : null)} />

      <section className={`card ${f.form}`} aria-label="ค่าของร้านที่บางเรื่องใช้">
        <h2 className={f.h2}>ค่าของร้านที่บางเรื่องใช้</h2>
        <ul className={f.list}>
          <li>
            <span className={f.grow}>เวลาเปิดร้าน</span>
            <b>{s?.openTime && s.closeTime ? `${s.openTime}–${s.closeTime}` : 'ยังไม่ตั้ง'}</b>
            <Link className="btn btn-sm" href="/settings/shop">
              แก้
            </Link>
          </li>
          <li>
            <span className={f.grow}>เงินสดในลิ้นชักไม่ควรเกิน</span>
            <b>{s?.cashDrawerCap ? baht(s.cashDrawerCap) : 'ยังไม่ตั้ง'}</b>
            <Link className="btn btn-sm" href="/settings/rules">
              แก้
            </Link>
          </li>
          <li>
            <span className={f.grow}>เตือน พ.ร.บ./ภาษีล่วงหน้า</span>
            <b>{s ? `${s.expiryWarnDays ?? 30} วัน` : '…'}</b>
            <Link className="btn btn-sm" href="/settings/rules">
              แก้
            </Link>
          </li>
        </ul>
      </section>

      {!data && !rules.error && <Skeleton h={320} />}
      {data && (
        <form
          id="risk-form"
          className={f.page}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            ทุกเรื่องมีค่าตั้งต้นให้แล้ว ไม่ต้องตั้งก็ใช้ได้ · กดหมวดเพื่อดูและเปิด/ปิด · แก้แล้วกด “บันทึก” ด้านล่าง
          </p>
          {data.groups.map((g) => {
            const list = data.rules.filter((r) => r.group === g.id);
            const on = list.filter((r) => value(r).enabled).length;
            const edited = list.some((r) => drafts[r.id]);
            return (
              // แต่ละหมวดเป็นแถวเดียว กดแล้วเปิด popup (19 เรื่องพร้อมช่องตัวเลขยาวเกินจำเป็น) · แก้แล้วปิด popup ได้ ป้าย "ยังไม่บันทึก" ค้างไว้จนกดบันทึก
              <Fold
                key={g.id}
                title={g.title}
                summary={`${list.length} เรื่อง · เปิดอยู่ ${on}${on < list.length ? ` · ปิด ${list.length - on}` : ''}`}
                status={edited ? <span className="badge badge-warn">ยังไม่บันทึก</span> : undefined}
              >
                {(close) => (
                  <>
                    {list.map((r) => (
                      <RiskRow key={r.id} r={r} d={value(r)} onEdit={(patch) => edit(r, patch)} />
                    ))}
                    {/* บันทึกได้จาก popup เลย (แถบบันทึกด้านล่างถูก popup บัง) · บันทึกครบแล้วปิดเอง · มีช่องผิดค้าง popup ไว้ให้แก้ */}
                    <div className={f.popupActions}>
                      <button type="button" className="btn" onClick={close}>
                        ปิด
                      </button>
                      <button type="button" className="btn btn-primary" disabled={!edited || busy} onClick={() => void save().then((ok) => ok && close())}>
                        {busy ? 'กำลังบันทึก…' : 'บันทึก'}
                      </button>
                    </div>
                  </>
                )}
              </Fold>
            );
          })}
        </form>
      )}
      <SaveBar dirty={changed.length} busy={busy} formId="risk-form" onReset={() => setDrafts({})} />
    </div>
  );
}

/** หนึ่งเรื่อง: ชื่อ + เกณฑ์ตอนนี้ + สวิตช์ · ช่องตัวเลขซ่อนจนกด “ปรับเกณฑ์” */
function RiskRow({ r, d, onEdit }: { r: Rule; d: Draft; onEdit: (patch: Partial<Draft>) => void }) {
  const [tuning, setTuning] = useState(false);
  const canTune = !(r.fixedHigh && r.paramDefs.length === 0);
  return (
    <div className={f.riskRow} style={{ opacity: d.enabled ? 1 : 0.7 }}>
      <div className={f.riskHead}>
        <div className={f.grow}>
          <b>{r.title}</b>
          <span className="muted">
            กลาง = {r.mediumText} · สูง = {r.highText}
          </span>
          {r.needs && <span className="muted">ต้องตั้ง{r.needs === 'openHours' ? 'เวลาเปิดร้าน' : 'เพดานเงินสดในลิ้นชัก'}ก่อน</span>}
        </div>
        <label className={f.check}>
          <input type="checkbox" role="switch" aria-label={`เปิดเรื่อง ${r.title}`} checked={d.enabled} onChange={(e) => onEdit({ enabled: e.target.checked })} />
          {d.enabled ? 'เปิดอยู่' : 'ปิด'}
        </label>
      </div>
      {canTune ? (
        <>
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} aria-expanded={tuning} aria-label={`${tuning ? 'ซ่อนตัวเลข' : 'ปรับเกณฑ์'} ${r.title}`} disabled={!d.enabled} onClick={() => setTuning((v) => !v)}>
            {tuning ? 'ซ่อนตัวเลข' : 'ปรับเกณฑ์'}
          </button>
          {tuning && (
            <div className={`${f.twoCol} motion-swap`}>
              {r.paramDefs.map((p) => (
                <label key={p.key} className="field">
                  {p.label} ({UNIT[p.unit]})
                  <input className="input" inputMode="decimal" disabled={!d.enabled} value={d.params[p.key] ?? ''} onChange={(e) => onEdit({ params: { ...d.params, [p.key]: moneyInput(e.target.value) } })} />
                </label>
              ))}
            </div>
          )}
        </>
      ) : (
        <span className="badge badge-danger" style={{ alignSelf: 'flex-start' }}>
          สูงเสมอ · ปรับไม่ได้
        </span>
      )}
    </div>
  );
}
