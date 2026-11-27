'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import {
  ago,
  baht,
  hasOpsRole,
  OPS_ACTION_LABEL,
  READINESS_LABEL,
  SHOP_STATUS_LABEL,
  thaiDate,
  thaiDateTime,
  thaiMonth,
  type OpsAuditRow,
  type OpsNote,
  type OpsShopDetail,
  type OpsUsageMonth,
  type ReadinessKey,
} from '@/lib/api-ops';
import { OpsHead, ReadyBar } from '@/components/ops-ui';
import styles from '../../../ops.module.css';
import { Busy } from '@/components/busy';

type Tab = 'overview' | 'owner' | 'usage' | 'notes' | 'history';

/**
 * PLT-04 · รายละเอียดร้าน (แท็บ) · ข้อมูลระดับร้าน · การเปิดดูถูกบันทึก
 * ไม่มีปุ่มเปลี่ยนสถานะร้าน / ขอสิทธิ์เข้าดูข้อมูลภายในร้าน / เข้าระบบแทนเจ้าของ (Q4-A)
 */
export default function OpsShopPage() {
  const { id } = useParams<{ id: string }>();
  const me = useOpsMe();
  const contact = hasOpsRole(me, 'admin', 'support');
  const usageOk = hasOpsRole(me, 'admin', 'support', 'billing');
  const [tab, setTab] = useState<Tab>('overview');
  const { data: shop, error, reload } = useOpsLoad(() => api.get<OpsShopDetail>(`/v1/ops/shops/${id}`).then((r) => r.data), [id]);

  const tabs: Array<[Tab, string, boolean]> = [
    ['overview', 'ภาพรวม', true],
    ['owner', 'เจ้าของและการติดต่อ', contact],
    ['usage', 'การใช้งาน', usageOk],
    ['notes', 'โน้ตภายใน', contact],
    ['history', 'ประวัติทีมงาน', contact],
  ];

  return (
    <>
      {error && (
        <>
          <OpsHead title="รายละเอียดร้าน" back={{ href: '/ops/shops', label: 'ร้านทั้งหมด' }} />
          <LoadFailed what="รายละเอียดร้าน" error={error} onRetry={reload} />
        </>
      )}
      {!shop && !error && <div className="skeleton" style={{ height: 160 }} />}
      {shop && (
        <>
          <OpsHead
            back={{ href: '/ops/shops', label: 'ร้านทั้งหมด' }}
            title={shop.name}
            badge={<span className={`badge ${shop.status === 'active' ? 'badge-ok' : shop.status === 'suspended' ? 'badge-warn' : 'badge-neutral'}`}>{SHOP_STATUS_LABEL[shop.status]}</span>}
            sub={
              <>
                <span className={styles.mono}>{shop.slug}</span> · สมัคร {thaiDate(shop.createdAt)}
              </>
            }
          />
          <div className="card">
            <div className={styles.tabs} role="tablist">
              {tabs
                .filter(([, , ok]) => ok)
                .map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                    {label}
                  </button>
                ))}
            </div>
          </div>
          {tab === 'overview' && <OverviewTab shop={shop} />}
          {tab === 'owner' && contact && <OwnerTab shop={shop} />}
          {tab === 'usage' && usageOk && <UsageTab id={id} />}
          {tab === 'notes' && contact && <NotesTab id={id} />}
          {tab === 'history' && contact && <HistoryTab id={id} />}
        </>
      )}
    </>
  );
}

function OverviewTab({ shop }: { shop: OpsShopDetail }) {
  const steps: Array<[ReadinessKey, string]> = [
    ['types', `${shop.counts.types} ประเภท`],
    ['fleet', `${shop.counts.assets} คัน`],
    ['totp', shop.readiness.missing.includes('totp') ? 'ยังไม่เปิด' : 'เปิดแล้ว'],
    ['staff', `${shop.counts.staff} คน · ${shop.counts.devicesApproved} เครื่องอนุมัติ`],
  ];
  return (
    <div className={styles.kpis}>
      <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
          ความพร้อม {shop.readiness.done}/{shop.readiness.total}
          {shop.firstReleaseAt ? ' · ปล่อยรถแล้ว' : ''}
        </h2>
        <ReadyBar done={shop.readiness.done} total={shop.readiness.total} />
        <dl className={styles.facts}>
          <dt>ข้อมูลร้าน</dt>
          <dd>
            <span aria-hidden="true" style={{ color: 'var(--ok-text)', fontWeight: 700 }}>✔ </span>เขตเวลา {shop.timezone}
          </dd>
          {steps.map(([k, text]) => (
            <FactRow key={k} label={READINESS_LABEL[k]} ok={!shop.readiness.missing.includes(k)} text={text} />
          ))}
        </dl>
      </section>
      <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 16 }}>การใช้งาน</h2>
        <dl className={styles.facts}>
          <dt>ใช้งานล่าสุด</dt>
          <dd>{shop.lastActiveAt ? `${thaiDateTime(shop.lastActiveAt)} (${ago(shop.lastActiveAt)})` : 'ยังไม่เคย'}</dd>
          <dt>ปล่อยรถแรก</dt>
          <dd>{thaiDate(shop.firstReleaseAt)}</dd>
          <dt>ปล่อยรถเดือนนี้</dt>
          <dd>{shop.releasesMonth} คัน</dd>
          <dt>สมาชิก</dt>
          <dd>{shop.counts.members} คน</dd>
        </dl>
      </section>
    </div>
  );
}

function FactRow({ label, ok, text }: { label: string; ok: boolean; text: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <span aria-hidden="true" style={{ color: ok ? 'var(--ok-text)' : 'var(--warn-text)', fontWeight: 700 }}>
          {ok ? '✔ ' : '○ '}
        </span>
        <span className="sr-only">{ok ? 'ครบ: ' : 'ยังไม่ครบ: '}</span>
        {text}
      </dd>
    </>
  );
}

function OwnerTab({ shop }: { shop: OpsShopDetail }) {
  const o = shop.owner;
  if (!o) return <p className="muted">ไม่มีข้อมูลเจ้าของ</p>;
  return (
    <section className="card card-body">
      <dl className={styles.facts}>
        <dt>ชื่อที่แสดง</dt>
        <dd>{o.displayName ?? '–'}</dd>
        <dt>ชื่อผู้ใช้</dt>
        <dd>{o.username ?? '–'}</dd>
        <dt>เบอร์เจ้าของ</dt>
        <dd>
          {o.phone ? (
            <>
              {o.phone} <span className={styles.note}>(ข้อมูลที่ร้านกรอก · แสดงแค่ 4 ตัวท้าย)</span>
            </>
          ) : (
            'ไม่ได้กรอก'
          )}
        </dd>
        <dt>อีเมล</dt>
        <dd>{o.email ?? 'ไม่ได้กรอก'}</dd>
        <dt>ยืนยัน 2 ชั้น</dt>
        <dd>{o.totp ? `เปิดแล้ว · รหัสสำรองเหลือ ${o.backupCodesLeft}` : 'ยังไม่เปิด'}</dd>
      </dl>
      <p className={styles.note} style={{ marginTop: 12 }}>
        ไม่มี: รหัสผ่าน · รหัสสำรอง · ปุ่มเข้าระบบแทนเจ้าของ
      </p>
    </section>
  );
}

function UsageTab({ id }: { id: string }) {
  const { data, error, reload } = useOpsLoad(() => api.get<{ months: OpsUsageMonth[] }>(`/v1/ops/shops/${id}/usage?months=6`).then((r) => r.data.months), [id]);
  if (error) return <LoadFailed what="การใช้งาน" error={error} onRetry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  return (
    <section className="card scroll-x">
      <table className="table table-stack">
        <thead>
          <tr>
            <th>เดือน</th>
            <th>ปล่อยรถ</th>
            <th>ยกเลิกฟรี</th>
            <th>ต่อเวลา</th>
            <th>ยอด (บาท)</th>
          </tr>
        </thead>
        <tbody>
          {data.map((m, i) => (
            <tr key={m.month}>
              <td data-label="เดือน">
                {thaiMonth(m.month)}
                {i === 0 ? ' (กำลังนับ)' : ''}
              </td>
              <td data-label="ปล่อยรถ">{m.releases}</td>
              <td data-label="ยกเลิกฟรี">{m.reversals}</td>
              <td data-label="ต่อเวลา">{m.extensions}</td>
              <td data-label="ยอด (บาท)">{baht(m.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note} style={{ padding: '0 12px 12px' }}>
        ต่อเวลาไม่คิดค่าบริการ · ไม่แสดงลูกค้า ราคาเช่า หรือรายได้ของร้าน
      </p>
    </section>
  );
}

function NotesTab({ id }: { id: string }) {
  const fail = useOpsFail();
  const { data, error, reload } = useOpsLoad(() => api.get<{ rows: OpsNote[] }>(`/v1/ops/shops/${id}/notes`).then((r) => r.data.rows), [id]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setFormError('พิมพ์โน้ตก่อนบันทึก');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await api.post(`/v1/ops/shops/${id}/notes`, { body: body.trim() });
      setBody('');
      await reload();
    } catch (err) {
      setFormError(fail(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <form onSubmit={add} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="field">
          <label htmlFor="note-body">โน้ตภายใน (ร้านไม่เห็น · แก้/ลบไม่ได้หลังบันทึก)</label>
          <textarea id="note-body" className="input" rows={3} maxLength={2000} value={body} onChange={(e) => {
              setBody(e.target.value);
              if (formError) setFormError(null);
            }} aria-invalid={!!formError} aria-describedby={formError ? 'note-err' : undefined} />
          {formError && <span id="note-err" className="field-error">{formError}</span>}
        </div>
        <div>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกโน้ต'}
          </button>
        </div>
      </form>
      {error && <LoadFailed what="โน้ต" error={error} onRetry={reload} />}
      {data && data.length === 0 && <p className="muted">ยังไม่มีโน้ต</p>}
      {data?.map((n) => (
        <div key={n.id} style={{ borderTop: '1px solid var(--line-subtle)', paddingTop: 8 }}>
          <div className={styles.note}>
            {thaiDateTime(n.at)} · {n.by}
          </div>
          <div className={styles.wrapCell} style={{ whiteSpace: 'pre-wrap' }}>
            {n.body}
          </div>
        </div>
      ))}
    </section>
  );
}

function HistoryTab({ id }: { id: string }) {
  const { data, error, reload } = useOpsLoad(() => api.get<{ rows: Array<Omit<OpsAuditRow, 'operator'> & { by: string | null }> }>(`/v1/ops/shops/${id}/audit`).then((r) => r.data.rows), [id]);
  if (error) return <LoadFailed what="ประวัติทีมงาน" error={error} onRetry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  return (
    <section className="card scroll-x">
      <table className="table table-stack">
        <thead>
          <tr>
            <th>เวลา</th>
            <th>ทีมงาน</th>
            <th>การกระทำ</th>
          </tr>
        </thead>
        <tbody>
          {data.map((r) => (
            <tr key={r.id}>
              <td data-label="เวลา">{thaiDateTime(r.at)}</td>
              <td data-label="ทีมงาน">{r.by ?? '–'}</td>
              <td data-label="การกระทำ">{OPS_ACTION_LABEL[r.action] ?? r.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note} style={{ padding: '0 12px 12px' }}>
        แก้หรือลบไม่ได้ · การเปิดดูหน้าร้านก็ถูกบันทึก
      </p>
    </section>
  );
}
