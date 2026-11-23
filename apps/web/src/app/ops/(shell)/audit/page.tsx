'use client';

import { useState } from 'react';
import { useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { hasOpsRole, OPS_ACTION_LABEL, thaiDateTime, type OpsAuditRow } from '@/lib/api-ops';
import styles from '../../ops.module.css';

const KINDS: Array<[string, string]> = [
  ['', 'ทุกประเภท'],
  ['auth.', 'เข้า/ออกระบบ'],
  ['shop', 'ร้าน (รวมการเปิดดู)'],
  ['team.', 'ทีมงาน'],
  ['audit.', 'ประวัติ'],
];

function detailText(r: OpsAuditRow): string {
  const d = r.detail ?? {};
  if (r.action === 'team.roles_changed') return `${(d.before as string[] | undefined)?.join(', ') ?? ''} → ${(d.after as string[] | undefined)?.join(', ') ?? ''}`;
  if (r.action === 'team.disable' || r.action === 'team.invite') return String(d.reason ?? d.username ?? '');
  if (r.action === 'auth.login_failed') return d.locked ? 'ล็อก 15 นาที' : d.kind === 'totp' ? 'รหัส 6 หลักผิด' : 'รหัสผ่านผิด';
  if (r.action === 'shops.list' && d.q) return `ค้น "${String(d.q)}"`;
  return '';
}

/** PLT-12 ประวัติการกระทำ · ผู้ดูแลเห็นทุกคน · คนอื่นเห็นเฉพาะของตัวเอง · แก้/ลบไม่ได้ */
export default function OpsAuditPage() {
  const me = useOpsMe();
  const admin = hasOpsRole(me, 'admin');
  const [kind, setKind] = useState('');
  const qs = kind ? `?action=${encodeURIComponent(kind)}` : '';
  const { data, error, reload } = useOpsLoad(() => api.get<{ rows: OpsAuditRow[] }>(`/v1/ops/audit${qs}`).then((r) => r.data.rows), [qs]);

  return (
    <>
      <div className={styles.headRow}>
        <div>
          <h1>ประวัติการกระทำ</h1>
          {!admin && <p className="muted">บทบาทของคุณเห็นเฉพาะประวัติของตัวเอง</p>}
        </div>
        <a className="btn btn-sm" href={`/api/v1/ops/audit?format=csv${kind ? `&action=${encodeURIComponent(kind)}` : ''}`}>
          CSV
        </a>
      </div>
      <div className={styles.filters}>
        <select className="input" style={{ flex: '0 0 auto', width: 'auto' }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="ประเภท">
          {KINDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {error && <LoadFailed what="ประวัติ" error={error} onRetry={reload} />}
      {!data && !error && <div className="skeleton" style={{ height: 200 }} />}
      {data && (
        <div className="card scroll-x">
          <table className="table table-stack">
            <thead>
              <tr>
                <th>เวลา</th>
                <th>ทีมงาน</th>
                <th>ร้าน</th>
                <th>การกระทำ</th>
                <th>รายละเอียด</th>
              </tr>
            </thead>
            <tbody>
              {data.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    ยังไม่มีรายการ
                  </td>
                </tr>
              )}
              {data.map((r) => (
                <tr key={r.id}>
                  <td data-label="เวลา">{thaiDateTime(r.at)}</td>
                  <td data-label="ทีมงาน">{r.operator?.displayName ?? r.operator?.username ?? '–'}</td>
                  <td data-label="ร้าน">{r.shop ?? '–'}</td>
                  <td data-label="การกระทำ">{OPS_ACTION_LABEL[r.action] ?? r.action}</td>
                  <td data-label="รายละเอียด" className={styles.wrapCell}>
                    {detailText(r) || '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.note}>แก้หรือลบไม่ได้ · แสดง 200 รายการล่าสุด (CSV สูงสุด 5,000)</p>
    </>
  );
}
