'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { baht, hasOpsRole, INVOICE_STATUS_LABEL, thaiDateTime, type OpsPeriodPreview, type OpsPeriods } from '@/lib/api-ops';
import { OpsHead } from '@/components/ops-ui';
import styles from '../../ops.module.css';
import { Busy } from '@/components/busy';

/** PLT-07 · รอบบิลค่าระบบ: ตรวจก่อนออก → ออกบิล (พิมพ์ชื่อเดือนยืนยัน) · ยอดตรึง แก้ไม่ได้ */
function Billing() {
  const me = useOpsMe();
  const router = useRouter();
  const params = useSearchParams();
  const canIssue = hasOpsRole(me, 'admin', 'billing');
  const periods = useOpsLoad(() => api.get<OpsPeriods>('/v1/ops/billing/periods').then((r) => r.data));
  const period = params.get('period') ?? periods.data?.previous.period ?? null;
  const preview = useOpsLoad(() => (period ? api.get<OpsPeriodPreview>(`/v1/ops/billing/periods/${period}/preview`).then((r) => r.data) : Promise.resolve(null)), [period]);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'danger'; text: string } | null>(null);

  if (!hasOpsRole(me, 'admin', 'billing', 'payments')) {
    return <div className="alert alert-warn">หน้านี้สำหรับผู้ดูแล/ออกบิล/ตรวจรับชำระ</div>;
  }

  const pv = preview.data;
  const pick = (p: string) => router.replace(`/ops/billing?period=${p}`);
  const options = periods.data ? [...new Set([periods.data.previous.period, periods.data.current.period, ...periods.data.rows.map((r) => r.period)])].sort().reverse() : [];

  return (
    <>
      <OpsHead
        title="บิลค่าระบบ"
        sub="คันละ 6 บาท · ออกได้หลังสิ้นเดือน 48 ชม. · ยอดคิดในเขตเวลาของแต่ละร้าน"
        actions={
        periods.data && (
          <select className="input" style={{ width: 'auto' }} value={period ?? ''} onChange={(e) => pick(e.target.value)} aria-label="เดือน">
            {options.map((p) => {
              const row = periods.data!.rows.find((r) => r.period === p);
              const label = row?.label ?? (p === periods.data!.current.period ? periods.data!.current.label : periods.data!.previous.label);
              return (
                <option key={p} value={p}>
                  {label}
                  {row ? ` · ออกแล้ว ${row.invoices} บิล` : p === periods.data!.current.period ? ' · กำลังนับ' : ''}
                </option>
              );
            })}
          </select>
        )
        }
      />
      {pv && (
        <div className={styles.kpis}>
          <div className={`card ${styles.kpi}`} data-hot={pv.totals.toIssue > 0 ? '' : undefined}>
            <span className={styles.kpiLabel}>รอออก</span>
            <span className={styles.kpiValue}>{pv.totals.toIssue} บิล</span>
            <span className={styles.kpiSub}>{baht(pv.totals.amount)} บาท</span>
          </div>
          <div className={`card ${styles.kpi}`}>
            <span className={styles.kpiLabel}>ออกแล้ว</span>
            <span className={styles.kpiValue}>{pv.totals.issued}</span>
            <span className={styles.kpiSub}>รอบ {pv.label}</span>
          </div>
          <div className={`card ${styles.kpi}`}>
            <span className={styles.kpiLabel}>0 บาท</span>
            <span className={styles.kpiValue}>{pv.totals.zero}</span>
            <span className={styles.kpiSub}>บันทึกไว้ ไม่ต้องจ่าย</span>
          </div>
          <div className={`card ${styles.kpi}`}>
            <span className={styles.kpiLabel}>ยังไม่ถึงเวลา / ไม่มีการเช่า</span>
            <span className={styles.kpiValue}>
              {pv.totals.notEligible} / {pv.totals.noUsage}
            </span>
            <span className={styles.kpiSub}>ร้าน</span>
          </div>
        </div>
      )}
      {periods.error && <LoadFailed what="รอบบิล" error={periods.error} onRetry={periods.reload} />}
      {notice && (
        <div className={`alert alert-${notice.kind}`} role="status">
          {notice.text}
        </div>
      )}
      {preview.error && <LoadFailed what="การตรวจก่อนออกบิล" error={preview.error} onRetry={preview.reload} />}
      {!pv && !preview.error && <div className="skeleton" style={{ height: 200 }} />}
      {pv && (
        <section className="card scroll-x">
          <div className="card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h2 style={{ fontSize: 16 }}>ตรวจก่อนออกบิล · {pv.label}</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              ยอดคิดในเขตเวลาของแต่ละร้าน · คันละ 6 บาท · ออกได้หลังสิ้นเดือน 48 ชม.
            </span>
            <button className="btn btn-sm" onClick={() => void preview.reload()}>
              ตรวจใหม่
            </button>
          </div>
          <table className="table table-stack">
            <thead>
              <tr>
                <th>ร้าน</th>
                <th>เขตเวลา</th>
                <th>ปล่อยรถ</th>
                <th>ยกเลิกใน 15 นาที</th>
                <th>ย้อนหลัง/ปรับยอด</th>
                <th>บาท</th>
                <th>บิล</th>
              </tr>
            </thead>
            <tbody>
              {pv.shops.map((s) => (
                <tr key={s.orgId}>
                  <td data-label="ร้าน">
                    <b>{s.name}</b>
                  </td>
                  <td data-label="เขตเวลา" className={styles.mono}>
                    {s.timezone}
                  </td>
                  <td data-label="ปล่อยรถ" className={styles.num}>{s.invoice ? '–' : s.releases}</td>
                  <td data-label="ยกเลิกใน 15 นาที" className={styles.num}>{s.invoice ? '–' : s.reversals}</td>
                  <td data-label="ย้อนหลัง/ปรับยอด" className={styles.num}>{s.invoice ? '–' : `${s.late} · ${s.pendingAdjustments}`}</td>
                  <td data-label="บาท" className={styles.num}>
                    <b>{baht(s.total)}</b>
                  </td>
                  <td data-label="บิล">
                    {s.invoice ? (
                      <Link href={`/ops/billing/invoices/${s.invoice.id}`}>
                        {s.invoice.number} · {INVOICE_STATUS_LABEL[s.invoice.status]}
                      </Link>
                    ) : !s.eligible ? (
                      <span className="muted">ออกได้ {thaiDateTime(s.eligibleAt)}</span>
                    ) : s.events === 0 && s.pendingAdjustments === 0 ? (
                      <span className="muted">ไม่มีการเช่า · ไม่ออกบิล</span>
                    ) : s.total === 0 ? (
                      <span className="badge badge-neutral">0 บาท (บันทึกไว้ ไม่ต้องจ่าย)</span>
                    ) : (
                      <span className="badge badge-warn">รอออกบิล</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="card-body" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 200 }}>
              รอออก {pv.totals.toIssue} บิล · {baht(pv.totals.amount)} บาท · ออกแล้ว {pv.totals.issued}
              {pv.totals.notEligible ? ` · ยังไม่ถึงเวลา ${pv.totals.notEligible} ร้าน` : ''}
              {pv.totals.zero ? ` · 0 บาท ${pv.totals.zero}` : ''}
            </span>
            {canIssue && (
              <button className="btn btn-primary" disabled={pv.totals.toIssue + pv.totals.zero === 0} onClick={() => setConfirming(true)}>
                ออกบิล {pv.label} ({pv.totals.toIssue + pv.totals.zero} ใบ)
              </button>
            )}
          </div>
        </section>
      )}
      {pv && confirming && (
        <IssueDialog
          pv={pv}
          onClose={() => setConfirming(false)}
          onDone={(next, text, kind) => {
            setConfirming(false);
            setNotice({ kind, text });
            preview.setData(next);
            void periods.reload();
          }}
          onStale={() => {
            setConfirming(false);
            setNotice({ kind: 'warn', text: 'มีรายการเข้ามาหลังเปิดหน้านี้ · ตรวจใหม่ให้แล้ว ดูยอดอีกครั้งก่อนออกบิล' });
            void preview.reload();
          }}
        />
      )}
      <p className={styles.note}>ออกแล้วแก้บิลไม่ได้ · ปรับยอดเป็นบรรทัดแยกที่หน้าบิล · กดซ้ำหรือสองคนกดพร้อมกันได้บิลชุดเดียว</p>
    </>
  );
}

function IssueDialog({
  pv,
  onClose,
  onDone,
  onStale,
}: {
  pv: OpsPeriodPreview;
  onClose: () => void;
  onDone: (next: OpsPeriodPreview, text: string, kind: 'ok' | 'warn') => void;
  onStale: () => void;
}) {
  const fail = useOpsFail();
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim() !== pv.label) return setErr(`พิมพ์ "${pv.label}" ให้ตรง`);
    setBusy(true);
    setErr(null);
    try {
      const { data } = await api.post<OpsPeriodPreview>(`/v1/ops/billing/periods/${pv.period}/issue`, { confirm: text.trim(), fingerprint: pv.fingerprint });
      if (data.created) onDone(data, `ออกบิล ${pv.label} แล้ว ${data.created} ใบ · ร้านเห็นบิลทันที`, 'ok');
      else onDone(data, `รอบ ${pv.label} ออกบิลไปแล้ว · ไม่ได้ออกซ้ำ`, 'warn');
    } catch (e2) {
      if (e2 instanceof ApiError && e2.code === 'preview_stale') return onStale();
      setErr(fail(e2));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`ออกบิลรอบ${pv.label}`}>
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>ออกบิลรอบ {pv.label}</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose}>
            ×
          </button>
        </div>
        <form className="dialog-body" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0 }}>
            สร้างบิล {pv.totals.toIssue + pv.totals.zero} ใบ รวม {baht(pv.totals.amount)} บาท · ยอดถูกตรึงจากรายการที่ตรวจไว้ · ออกแล้วแก้บิลไม่ได้ ปรับได้เป็นบรรทัดแยกเท่านั้น
          </p>
          <div className="field">
            <label htmlFor="issue-confirm">พิมพ์ &quot;{pv.label}&quot; เพื่อยืนยัน</label>
            <input id="issue-confirm" className="input" value={text} onChange={(e) => setText(e.target.value)} autoFocus aria-invalid={!!err} aria-describedby={err ? 'issue-err' : undefined} />
            {err && (
              <span id="issue-err" className="field-error">
                {err}
              </span>
            )}
          </div>
          <div className={styles.actions}>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <Busy>กำลังออกบิล…</Busy> : 'ออกบิล'}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              ยกเลิก
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function OpsBillingPage() {
  return (
    <Suspense fallback={<div className="skeleton" style={{ height: 200 }} />}>
      <Billing />
    </Suspense>
  );
}
