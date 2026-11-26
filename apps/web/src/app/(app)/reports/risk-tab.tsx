'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Modal, Segmented } from '@/components/motion';
import { Empty, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { REVIEW_SHOWN_MAX, riskHref, type RiskLevel, type RiskReport, type RiskRuleReport } from '@/lib/api-risk';
import { baht, dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './reports.module.css';
import { Busy } from '@/components/busy';

const LEVEL: Record<RiskLevel, { label: string; cls: string; rank: number }> = {
  high: { label: 'สูง', cls: 'badge-danger', rank: 0 },
  medium: { label: 'กลาง', cls: 'badge-warn', rank: 1 },
  normal: { label: 'ปกติ', cls: 'badge-ok', rank: 2 },
};
const NEEDS: Record<string, string> = { cashDrawerCap: 'ตั้งเพดานเงินสดในลิ้นชักก่อน', openHours: 'ตั้งเวลาเปิด–ปิดร้านก่อน' };

const figure = (r: { count: number; total: number }) => `${r.count} ครั้ง${r.total ? ` · ${baht(r.total)}` : ''}`;

/**
 * การ์ดที่ 5 "มีอะไรน่าห่วง?" (mock reports แบบ A · เจ้าของเท่านั้น)
 * ซ้าย = ตารางเรื่องที่ต้องดู (สูง/กลาง · หรือทั้งหมด 19 แยก 5 กลุ่ม) · ขวา = สรุปให้ · ล่าง = แยกตามพนักงาน (ไม่สรุปว่าใครผิด)
 */
export function RiskTab({ report, onChanged, month, months, onMonth }: { report: RiskReport; onChanged: () => Promise<void>; month: string; months: string[]; onMonth: (m: string) => void }) {
  const [view, setView] = useState<'watch' | 'all'>('watch');
  const [open, setOpen] = useState<{ id: string; actor?: string } | null>(null);
  const names = new Map(report.staff.map((s) => [s.userId, s.name]));
  const active = report.rules.filter((r) => r.enabled && !r.unavailable);
  const watch = active.filter((r) => r.level !== 'normal').sort((a, b) => LEVEL[a.level].rank - LEVEL[b.level].rank);
  const highs = watch.filter((r) => r.level === 'high');
  const rule = open ? report.rules.find((r) => r.id === open.id) ?? null : null;

  const row = (r: RiskRuleReport) => (
    <li key={r.id}>
      <button type="button" className={styles.riskRow} data-reviewed={(r.review && !r.review.stale) || undefined} aria-haspopup="dialog" onClick={() => setOpen({ id: r.id })} disabled={!r.enabled || !!r.unavailable}>
        <span className={`badge ${r.enabled && !r.unavailable ? LEVEL[r.level].cls : 'badge-neutral'}`}>{!r.enabled ? 'ปิด' : r.unavailable ? 'ยังไม่ตั้ง' : LEVEL[r.level].label}</span>
        <span className={styles.riskTitle}>
          {r.title}
          {r.unavailable && <small>{NEEDS[r.unavailable]}</small>}
          {r.review && !r.review.stale && <small>ตรวจแล้ว</small>}
          {r.review?.stale && <small className={styles.newMark}>มีรายการใหม่หลังตรวจ</small>}
        </span>
        <span className={styles.riskNum}>{r.enabled && !r.unavailable ? figure(r) : '—'}</span>
        <span className={styles.riskPrev}>{r.enabled && !r.unavailable ? `เดือนก่อน ${figure({ count: r.prevCount, total: r.prevTotal })}` : ''}</span>
      </button>
    </li>
  );

  return (
    <div className={styles.riskWrap}>
      <div className={styles.riskBar}>
        <Segmented
          label="แสดงเรื่อง"
          value={view}
          onChange={setView}
          options={[
            { value: 'watch', label: 'ต้องดู', count: watch.length },
            { value: 'all', label: 'ทั้งหมด', count: report.rules.length },
          ]}
        />
        <label className={styles.inline}>
          <span className="muted">เดือน</span>
          <select className="input" value={month} onChange={(e) => onMonth(e.target.value)} aria-label="เดือนของรายงานความเสี่ยง">
            {months.map((m) => (
              <option key={m} value={m}>
                {new Date(`${m}-01T00:00:00`).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}
              </option>
            ))}
          </select>
        </label>
        <Link className="btn btn-sm" href="/settings/risk">
          ตั้งเกณฑ์
        </Link>
      </div>

      <div className={styles.split}>
        <section className="card" aria-label="เรื่องความเสี่ยง">
          {view === 'watch' ? (
            watch.length === 0 ? (
              <Empty>เดือนนี้ไม่มีเรื่องระดับสูงหรือกลาง</Empty>
            ) : (
              <ul className={styles.riskList}>{watch.map(row)}</ul>
            )
          ) : (
            report.groups.map((g) => (
              <div key={g.id} className={styles.riskGroup}>
                <h3>{g.title}</h3>
                <ul className={styles.riskList}>{report.rules.filter((r) => r.group === g.id).map(row)}</ul>
              </div>
            ))
          )}
        </section>
        <aside className={`card ${styles.summary}`} aria-labelledby="risk-sum">
          <h3 id="risk-sum">สรุปให้</h3>
          {highs.length === 0 ? (
            <p className="muted">ไม่มีเรื่องระดับสูง{watch.length ? ` · ระดับกลาง ${watch.length} เรื่อง` : ''}</p>
          ) : (
            <ul>
              {highs.map((r) => (
                <li key={r.id}>
                  <b>{r.title}</b> · {r.items[0]?.text ?? figure(r)}
                  {r.count > 1 ? ` และอีก ${r.count - 1} รายการ` : ''}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <section className="card" aria-labelledby="risk-staff">
        <div className="card-head">
          <h2 id="risk-staff">แยกตามพนักงาน</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            ชื่ออยู่ในรายการกี่ครั้ง · คนทำกะเยอะ ตัวเลขก็เยอะตาม · ระบบไม่สรุปว่าใครผิด
          </span>
        </div>
        {report.staff.length === 0 ? (
          <Empty>ยังไม่มีรายการของพนักงานเดือนนี้</Empty>
        ) : (
          <div className="scroll-x">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">พนักงาน</th>
                  <th scope="col">กะ</th>
                  {watch.map((r) => (
                    <th key={r.id} scope="col">
                      {r.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.staff.map((s) => (
                  <tr key={s.userId}>
                    <th scope="row">{s.name}</th>
                    <td>{s.shifts}</td>
                    {watch.map((r) => (
                      <td key={r.id}>
                        {s.counts[r.id] ? (
                          <button type="button" className="btn btn-sm" aria-label={`${r.title} ของ ${s.name} ${s.counts[r.id]} รายการ`} onClick={() => setOpen({ id: r.id, actor: s.userId })}>
                            {s.counts[r.id]}
                          </button>
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal open={!!rule} onClose={() => setOpen(null)} title={rule?.title ?? ''} width={680} labelledBy="risk-rule-title">
        {rule && <RuleDetail rule={rule} month={month} actor={open?.actor} actorName={open?.actor ? names.get(open.actor) : undefined} names={names} clearActor={() => setOpen({ id: rule.id })} onReviewed={onChanged} />}
      </Modal>
    </div>
  );
}

function RuleDetail({ rule, month, actor, actorName, names, clearActor, onReviewed }: { rule: RiskRuleReport; month: string; actor?: string; actorName?: string; names: Map<string, string>; clearActor: () => void; onReviewed: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = actor ? rule.items.filter((i) => i.actorId === actor) : rule.items;

  async function review() {
    setBusy(true);
    setError(null);
    try {
      // ส่งรายการที่เห็นบนจอ (ยอดตอนดู) · เยอะเกินขนาดคำขอ = ให้ระบบใช้ทุกรายการตอนกด
      const shown = rule.items.length <= REVIEW_SHOWN_MAX ? Object.fromEntries(rule.items.map((i) => [i.key, i.amount ?? 0])) : undefined;
      await api.post('/v1/risk/reviews', { ruleId: rule.id, month, ...(shown ? { shown } : {}) });
      await onReviewed();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className={styles.ruleHead}>
        <span className={`badge ${LEVEL[rule.level].cls}`}>{LEVEL[rule.level].label}</span>
        <span>
          เดือนนี้ <b>{figure(rule)}</b> · เดือนก่อน {figure({ count: rule.prevCount, total: rule.prevTotal })}
        </span>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        เกณฑ์: กลาง = {rule.mediumText} · สูง = {rule.highText}
      </p>
      {actor && (
        <span>
          <button type="button" className="badge badge-info" onClick={clearActor} aria-label={`เลิกกรองเฉพาะ ${actorName ?? ''}`}>
            เฉพาะ {actorName ?? 'พนักงาน'} ✕
          </button>
        </span>
      )}
      {items.length === 0 ? (
        <Empty>ไม่มีรายการ</Empty>
      ) : (
        <ul className={styles.itemList}>
          {items.map((i) => {
            const href = riskHref(i.ref);
            return (
              <li key={i.key}>
                <span>
                  {i.text}
                  <small className="muted">
                    {dateTimeText(i.at)}
                    {i.actorId ? ` · ${names.get(i.actorId) ?? 'พนักงาน'}` : ''}
                  </small>
                </span>
                {href && (
                  <Link className="btn btn-sm" href={href}>
                    เปิด ›
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <Notice notice={{ kind: 'danger', text: error }} />}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 12 }}>
          {rule.review ? `ตรวจแล้ว ${dateTimeText(rule.review.reviewedAt)}${rule.review.stale ? ' · มีรายการใหม่หลังตรวจ' : ''}` : 'ยังไม่ได้ตรวจ'}
        </span>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void review()}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'ตรวจแล้ว'}
        </button>
      </div>
    </div>
  );
}
