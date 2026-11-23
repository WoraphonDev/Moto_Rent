'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useOpsLoad } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { ago, READINESS_LABEL, SHOP_STATUS_LABEL, thaiDate, type OpsShopRow, type ShopStatus } from '@/lib/api-ops';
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

  return (
    <>
      <h1>ร้าน</h1>
      <form
        className={styles.filters}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setParam('q', text.trim());
        }}
      >
        <input className="input" type="search" placeholder="ค้นชื่อร้าน · ชื่อย่อ · ชื่อผู้ใช้เจ้าของ · เบอร์" value={text} onChange={(e) => setText(e.target.value)} aria-label="ค้นหาร้าน" />
        <select className="input" style={{ flex: '0 0 auto', width: 'auto' }} value={status} onChange={(e) => setParam('status', e.target.value)} aria-label="สถานะ">
          <option value="">ทุกสถานะ</option>
          <option value="active">ใช้งาน</option>
          <option value="suspended">ระงับ</option>
          <option value="closed">ปิด</option>
        </select>
        <select className="input" style={{ flex: '0 0 auto', width: 'auto' }} value={ready} onChange={(e) => setParam('ready', e.target.value)} aria-label="ความพร้อม">
          <option value="">ความพร้อม: ทั้งหมด</option>
          <option value="not_ready">ยังไม่พร้อม</option>
        </select>
        <button className="btn">ค้นหา</button>
      </form>

      {error && <LoadFailed what="รายชื่อร้าน" error={error} onRetry={reload} />}
      {!data && !error && <div className="skeleton" style={{ height: 200 }} />}
      {data && data.length === 0 && (
        <div className="card card-body">
          {q || status || ready ? (
            <>
              <b>{q ? `ไม่พบร้านที่ตรงกับ "${q}"` : 'ไม่พบร้านที่ตรงกับตัวกรอง'}</b>
              <p className="muted" style={{ margin: '4px 0 0' }}>ลองค้นด้วยชื่อย่อร้าน (อยู่ในลิงก์ของร้าน) หรือเบอร์เจ้าของ</p>
            </>
          ) : (
            <>
              <b>ยังไม่มีร้านในระบบ</b>
              <p className="muted" style={{ margin: '4px 0 0' }}>ร้านสมัครเองที่หน้าสมัคร · ทีมงานไม่สร้างร้านแทน</p>
            </>
          )}
        </div>
      )}
      {data && data.length > 0 && (
        <div className="card scroll-x">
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
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.orgId}>
                  <td data-label="ร้าน">
                    <span>
                      <Link href={`/ops/shops/${r.orgId}`}>
                        <b>{r.name}</b>
                      </Link>
                      <span className={styles.mono} style={{ display: 'block' }}>
                        {r.slug}
                      </span>
                    </span>
                  </td>
                  <td data-label="สถานะ">
                    <span className={`badge ${STATUS_BADGE[r.status]}`}>{SHOP_STATUS_LABEL[r.status]}</span>
                  </td>
                  <td data-label="ความพร้อม" title={r.readiness.missing.length ? `ยังขาด: ${r.readiness.missing.map((m) => READINESS_LABEL[m]).join(', ')}` : 'ครบ'}>
                    <span className={`badge ${r.readiness.done === r.readiness.total ? 'badge-ok' : 'badge-warn'}`}>
                      {r.readiness.done}/{r.readiness.total}
                    </span>
                  </td>
                  {showOwner && (
                    <td data-label="เจ้าของ">
                      {r.owner ? (
                        <span>
                          {r.owner.username ?? '–'} <span className={`badge ${r.owner.totp ? 'badge-ok' : 'badge-warn'}`}>{r.owner.totp ? '2 ชั้น' : 'ยังไม่เปิด 2 ชั้น'}</span>
                        </span>
                      ) : (
                        '–'
                      )}
                    </td>
                  )}
                  <td data-label={`ปล่อยรถ ${month}`}>{r.releasesMonth}</td>
                  <td data-label="ใช้งานล่าสุด">{ago(r.lastActiveAt)}</td>
                  <td data-label="สมัคร">{thaiDate(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.note}>คอลัมน์ทั้งหมดเป็นข้อมูลระดับร้าน · ไม่มีชื่อลูกค้า สัญญา หรือยอดค่าเช่าของร้าน</p>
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
