'use client';

import { useState } from 'react';
import { useOpsLoad, useOpsMe } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { hasOpsRole, OPS_ACTION_LABEL, thaiDateTime, type OpsAuditRow } from '@/lib/api-ops';
import { Modal } from '@/components/motion';
import { OpsChev, OpsEmpty, OpsHead } from '@/components/ops-ui';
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

  const [peek, setPeek] = useState<OpsAuditRow | null>(null);
  const failed = (r: OpsAuditRow) => r.action === 'auth.login_failed';

  return (
    <>
      <OpsHead
        title="ประวัติการกระทำ"
        sub={admin ? 'ทุกการเปิดดูและทุกการทำรายการของทีมงาน · แก้หรือลบไม่ได้' : 'บทบาทของคุณเห็นเฉพาะประวัติของตัวเอง'}
        actions={
          <a className="btn" href={`/api/v1/ops/audit?format=csv${kind ? `&action=${encodeURIComponent(kind)}` : ''}`}>
            ดาวน์โหลด CSV
          </a>
        }
      />
      <section className="card">
        <div className={styles.filters}>
          <div className={styles.chips} role="group" aria-label="ประเภท">
            {KINDS.map(([v, l]) => (
              <button key={v || 'all'} type="button" className={styles.chip} aria-pressed={kind === v} onClick={() => setKind(v)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <div style={{ padding: 14 }}>
            <LoadFailed what="ประวัติ" error={error} onRetry={reload} />
          </div>
        )}
        {!data && !error && <div className="skeleton" style={{ height: 200, margin: 14 }} />}
        {data && data.length === 0 && <OpsEmpty title="ยังไม่มีรายการ" />}
        {data && data.length > 0 && (
          <div className="scroll-x">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>เวลา</th>
                  <th>ทีมงาน</th>
                  <th>ร้าน</th>
                  <th>การกระทำ</th>
                  <th>รายละเอียด</th>
                  <th aria-label="ดูรายละเอียด" />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id} className={styles.rowBtn} onClick={() => setPeek(r)}>
                    <td data-label="เวลา" style={{ whiteSpace: 'nowrap' }}>
                      {thaiDateTime(r.at)}
                    </td>
                    <td data-label="ทีมงาน">{r.operator?.displayName ?? r.operator?.username ?? '–'}</td>
                    <td data-label="ร้าน">{r.shop ?? '–'}</td>
                    <td data-label="การกระทำ">
                      <button type="button" aria-haspopup="dialog" style={{ all: 'unset', cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); setPeek(r); }}>
                        {failed(r) ? <span className="badge badge-danger">{OPS_ACTION_LABEL[r.action]}</span> : (OPS_ACTION_LABEL[r.action] ?? r.action)}
                      </button>
                    </td>
                    <td data-label="รายละเอียด" className={styles.wrapCell}>
                      {detailText(r) || '–'}
                    </td>
                    <OpsChev />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className={styles.note}>แก้หรือลบไม่ได้ · แสดง 200 รายการล่าสุด (CSV สูงสุด 5,000)</p>

      <Modal open={!!peek} onClose={() => setPeek(null)} title={peek ? (OPS_ACTION_LABEL[peek.action] ?? peek.action) : ''} labelledBy="audit-peek">
        {peek && (
          <>
            <div className="dialog-body">
              <dl className={styles.facts}>
                <dt>เวลา</dt>
                <dd>{thaiDateTime(peek.at)}</dd>
                <dt>ทีมงาน</dt>
                <dd>
                  {peek.operator?.displayName ?? '–'} {peek.operator?.username && <span className={styles.mono}>({peek.operator.username})</span>}
                </dd>
                <dt>ร้าน</dt>
                <dd>{peek.shop ?? '–'}</dd>
                <dt>รายละเอียด</dt>
                <dd>{detailText(peek) || '–'}</dd>
              </dl>
              <p className={styles.note}>รายการนี้แก้หรือลบไม่ได้</p>
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn" onClick={() => setPeek(null)}>
                ปิด
              </button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
