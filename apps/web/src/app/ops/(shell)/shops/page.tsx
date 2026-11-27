'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useOpsLoad } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { ago, READINESS_LABEL, SHOP_STATUS_LABEL, thaiDate, type OpsShopRow, type ShopStatus } from '@/lib/api-ops';
import { Modal } from '@/components/motion';
import { OpsChev, OpsEmpty, OpsHead, ReadyBar } from '@/components/ops-ui';
import styles from '../../ops.module.css';

const STATUS_BADGE: Record<ShopStatus, string> = { active: 'badge-ok', suspended: 'badge-warn', closed: 'badge-neutral' };

/** PLT-03 · รายชื่อร้าน · ข้อมูลระดับร้านเท่านั้น */
function ShopsList() {
  const router = useRouter();
  const params = useSearchParams();
  const status = params.get('status') ?? '';
  const ready = params.get('ready') ?? '';
  const q = params.get('q') ?? '';
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (status) qs.set('status', status);
  if (ready) qs.set('ready', ready);
  const key = qs.toString();
  const { data, error, reload } = useOpsLoad(() => api.get<{ rows: OpsShopRow[] }>(`/v1/ops/shops${key ? `?${key}` : ''}`).then((r) => r.data.rows), [key]);

  function setParam(name: string, value: string) {
    const n = new URLSearchParams(params.toString());
    if (value) n.set(name, value);
    else n.delete(name);
    router.replace(`/ops/shops${n.toString() ? `?${n.toString()}` : ''}`);
  }
  const month = new Date().toLocaleDateString('th-TH', { month: 'short' });
  const showOwner = !!data?.some((r) => r.owner);

  const [peek, setPeek] = useState<OpsShopRow | null>(null);
  const chip = (label: string, on: boolean, apply: () => void) => (
    <button type="button" className={styles.chip} aria-pressed={on} onClick={apply}>
      {label}
    </button>
  );
  const setFilter = (st: string, rd: string) => {
    const n = new URLSearchParams(params.toString());
    if (st) n.set('status', st);
    else n.delete('status');
    if (rd) n.set('ready', rd);
    else n.delete('ready');
    router.replace(`/ops/shops${n.toString() ? `?${n.toString()}` : ''}`);
  };

  return (
    <>
      <OpsHead title="ร้าน" sub="ร้านสมัครเองที่หน้าสมัคร · ทีมงานไม่สร้างร้านแทน" />
      <div className="card">
        <form
          className={styles.filters}
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setParam('q', text.trim());
          }}
        >
          <input className="input" type="search" placeholder="ค้นชื่อร้าน · ชื่อย่อ · ชื่อผู้ใช้เจ้าของ · เบอร์" value={text} onChange={(e) => setText(e.target.value)} aria-label="ค้นหาร้าน" />
          <div className={styles.chips} role="group" aria-label="กรองร้าน">
            {chip('ทุกสถานะ', !status && !ready, () => setFilter('', ''))}
            {chip('ใช้งาน', status === 'active' && !ready, () => setFilter('active', ''))}
            {chip('ยังไม่พร้อม', ready === 'not_ready', () => setFilter('', 'not_ready'))}
            {chip('ระงับ', status === 'suspended', () => setFilter('suspended', ''))}
            {chip('ปิด', status === 'closed', () => setFilter('closed', ''))}
          </div>
        </form>

        {error && (
          <div style={{ padding: 14 }}>
            <LoadFailed what="รายชื่อร้าน" error={error} onRetry={reload} />
          </div>
        )}
        {!data && !error && <div className="skeleton" style={{ height: 200, margin: 14 }} />}
        {data && data.length === 0 &&
          (q || status || ready ? (
            <OpsEmpty title={q ? `ไม่พบร้านที่ตรงกับ "${q}"` : 'ไม่พบร้านที่ตรงกับตัวกรอง'} sub="ลองค้นด้วยชื่อย่อร้าน (อยู่ในลิงก์ของร้าน) หรือเบอร์เจ้าของ" />
          ) : (
            <OpsEmpty title="ยังไม่มีร้านในระบบ" sub="ร้านสมัครเองที่หน้าสมัคร · ทีมงานไม่สร้างร้านแทน" />
          ))}
        {data && data.length > 0 && (
          <div className="scroll-x">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>ร้าน</th>
                  <th>สถานะ</th>
                  <th>ความพร้อม</th>
                  {showOwner && <th>เจ้าของ</th>}
                  <th>ปล่อยรถ {month}</th>
                  <th>ใช้งานล่าสุด</th>
                  <th>สมัคร</th>
                  <th aria-label="ดูรายละเอียด" />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.orgId} className={styles.rowBtn} onClick={() => setPeek(r)}>
                    <td data-label="ร้าน">
                      <span>
                        <button type="button" style={{ all: 'unset', cursor: 'pointer' }} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setPeek(r); }}>
                          <b>{r.name}</b>
                        </button>
                        <span className={styles.mono} style={{ display: 'block', color: 'var(--muted)' }}>
                          {r.slug}
                        </span>
                      </span>
                    </td>
                    <td data-label="สถานะ">
                      <span className={`badge ${STATUS_BADGE[r.status]}`}>{SHOP_STATUS_LABEL[r.status]}</span>
                    </td>
                    <td data-label="ความพร้อม">
                      <span>
                        <ReadyBar done={r.readiness.done} total={r.readiness.total} />
                        {r.readiness.missing.length > 0 && (
                          <span className={styles.note} style={{ display: 'block' }}>
                            ยังขาด: {r.readiness.missing.map((m) => READINESS_LABEL[m]).join(', ')}
                          </span>
                        )}
                      </span>
                    </td>
                    {showOwner && (
                      <td data-label="เจ้าของ">
                        {r.owner ? (
                          <span>
                            <span className={styles.mono}>{r.owner.username ?? '–'}</span> <span className={`badge ${r.owner.totp ? 'badge-ok' : 'badge-warn'}`}>{r.owner.totp ? '2 ชั้น' : 'ยังไม่เปิด 2 ชั้น'}</span>
                          </span>
                        ) : (
                          '–'
                        )}
                      </td>
                    )}
                    <td data-label={`ปล่อยรถ ${month}`} className={styles.num}>
                      {r.releasesMonth}
                    </td>
                    <td data-label="ใช้งานล่าสุด">{ago(r.lastActiveAt)}</td>
                    <td data-label="สมัคร">{thaiDate(r.createdAt)}</td>
                    <OpsChev />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className={styles.note}>คอลัมน์ทั้งหมดเป็นข้อมูลระดับร้าน · ไม่มีชื่อลูกค้า สัญญา หรือยอดค่าเช่าของร้าน</p>

      {/* กดแถว = popup ดูสรุปร้าน (เจ้าของ 27 พ.ย.: ดูรายละเอียดใช้ popup) · หน้าเต็มมีโน้ต/ประวัติ/การใช้งาน */}
      <Modal open={!!peek} onClose={() => setPeek(null)} title={peek?.name ?? ''} headExtra={peek ? <span className={`badge ${STATUS_BADGE[peek.status]}`}>{SHOP_STATUS_LABEL[peek.status]}</span> : undefined} labelledBy="shop-peek">
        {peek && (
          <>
            <div className="dialog-body">
              <span className={styles.mono} style={{ color: 'var(--muted)' }}>
                {peek.slug} · สมัคร {thaiDate(peek.createdAt)}
              </span>
              <dl className={styles.facts}>
                <dt>ปล่อยรถ {month}</dt>
                <dd className={styles.num}>{peek.releasesMonth} คัน</dd>
                <dt>ใช้งานล่าสุด</dt>
                <dd>{ago(peek.lastActiveAt)}</dd>
                <dt>ความพร้อม</dt>
                <dd>
                  <ReadyBar done={peek.readiness.done} total={peek.readiness.total} />
                </dd>
                {peek.owner && (
                  <>
                    <dt>เจ้าของ</dt>
                    <dd>
                      <span className={styles.mono}>{peek.owner.username ?? '–'}</span> <span className={`badge ${peek.owner.totp ? 'badge-ok' : 'badge-warn'}`}>{peek.owner.totp ? '2 ชั้น' : 'ยังไม่เปิด 2 ชั้น'}</span>
                    </dd>
                  </>
                )}
              </dl>
              {peek.readiness.missing.length > 0 ? (
                <div className="alert alert-warn">ยังขาด: {peek.readiness.missing.map((m) => READINESS_LABEL[m]).join(', ')}</div>
              ) : (
                <div className="alert alert-ok">เตรียมร้านครบแล้ว</div>
              )}
              <p className={styles.note}>ไม่มีปุ่มเข้าระบบแทนเจ้าของ · ไม่มีปุ่มระงับร้าน · การเปิดดูหน้าร้านถูกบันทึก</p>
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn" onClick={() => setPeek(null)}>
                ปิด
              </button>
              <Link href={`/ops/shops/${peek.orgId}`} className="btn btn-primary">
                เปิดหน้าร้าน
              </Link>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

export default function OpsShopsPage() {
  return (
    <Suspense fallback={<div className="skeleton" style={{ height: 200 }} />}>
      <ShopsList />
    </Suspense>
  );
}
