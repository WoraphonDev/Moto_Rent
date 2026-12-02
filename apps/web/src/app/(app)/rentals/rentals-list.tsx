'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAutoSelectFirst } from '@/components/auto-select';
import { Segmented, Skeleton, useShowMore } from '@/components/motion';
import { Empty, Notice, useLoad } from '@/components/ui';
import { api, onDataChanged, type RentalSummary } from '@/lib/api';
import { dateTimeText, dueText, overdueText } from '@/lib/format';
import styles from './rentals.module.css';

type Tab = 'active' | 'returned' | 'cancelled';

/** รายการสัญญา (ซ้ายของหน้าสัญญา · mock rentals แบบ 1) · เช่าอยู่ / คืนแล้ว / ยกเลิก (FIX-DAY-04) · แถวที่เปิดอยู่ไฮไลต์ */
export function RentalsList() {
  const pathname = usePathname();
  const [tab, setTab] = useState<Tab>('active');
  const list = useLoad(() => api.get<RentalSummary[]>(`/v1/rentals${tab === 'active' ? '' : `?status=${tab}`}`).then((r) => r.data), [tab]);
  // รายการอยู่ใน layout (ไม่ mount ใหม่) · ทำรายการด้านขวาแล้ว/เปลี่ยนหน้า = โหลดใหม่ ไม่ค้างของเก่า
  const reloadList = list.reload;
  useEffect(() => onDataChanged(() => void reloadList()), [reloadList]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void reloadList();
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('');
  const all = list.data ?? [];
  const needle = q.trim().toLowerCase();
  const rows = needle ? all.filter((r) => [r.customerName, r.hotelRoom, ...r.items.map((i) => i.label)].some((v) => v?.toLowerCase().includes(needle))) : all;
  const { visible, more } = useShowMore(rows, 20);
  // QA U4: สัญญาที่รถยังไม่ออกจากร้าน ไม่นับว่าเลยกำหนด · ปุ่มเป็น "ปล่อยรถ" แทน "รับคืน"
  const notReleased = (r: RentalSummary) => r.status === 'active' && r.releasedAt === null;
  const overdue = all.filter((r) => r.overdue && !notReleased(r)).length;
  const waiting = all.filter(notReleased).length;
  // คอม: เปิดสัญญาแรกให้เอง ฝั่งขวาไม่โล่ง (นุ่ม v2)
  useAutoSelectFirst('/rentals', !needle && visible[0] ? `/rentals/${visible[0].id}` : null);
  const now = Date.now();

  return (
    <section className={`card ${styles.listCard}`} aria-live="polite" aria-label="รายการสัญญา">
      <div className={styles.listHead}>
        <span className="muted" style={{ fontSize: 12.5 }}>
          {tab === 'active' ? `เช่าอยู่ ${all.length - waiting} · เลยกำหนด ${overdue}${waiting ? ` · รอปล่อยรถ ${waiting}` : ''}` : tab === 'returned' ? 'คืนแล้วล่าสุด' : 'ยกเลิกล่าสุด'}
        </span>
        <Segmented<Tab>
          label="สถานะสัญญา"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'active', label: 'เช่าอยู่' },
            { value: 'returned', label: 'คืนแล้ว' },
            { value: 'cancelled', label: 'ยกเลิก' },
          ]}
        />
        <input className="input" type="search" placeholder="ค้นหาชื่อ ห้อง รหัสรถ" aria-label="ค้นหาสัญญา" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Notice notice={list.error ? { kind: 'danger', text: list.error } : null} />
      {!list.data && !list.error && (
        <div className={styles.skel}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} h={44} />
          ))}
        </div>
      )}
      {list.data && rows.length === 0 && <Empty>{needle ? 'ไม่พบสัญญาที่ค้นหา' : tab === 'active' ? 'ไม่มีสัญญาที่เช่าอยู่' : tab === 'returned' ? 'ยังไม่มีสัญญาที่คืนแล้ว' : 'ยังไม่มีสัญญาที่ยกเลิก'}</Empty>}
      <ul className={`${styles.list} motion-list`} key={tab}>
        {visible.map((r) => (
          <li
            key={r.id}
            className={styles.row}
            data-overdue={r.overdue && !notReleased(r)}
            // แถบแดงซ้ายเฉพาะที่เลยกำหนดนาน (≥ 6 ชม.) · แถวพื้นขาวเสมอ (นุ่ม v2)
            data-flag={r.overdue && !notReleased(r) && now - new Date(r.dueAt).getTime() >= 6 * 3600_000 ? 'late' : undefined}
            aria-current={pathname === `/rentals/${r.id}` ? 'true' : undefined}
          >
            <Link href={`/rentals/${r.id}`} className={styles.main}>
              <span className={styles.who}>
                <b>{r.customerName}</b>
                <span className="muted">
                  {r.hotelRoom ? `ห้อง ${r.hotelRoom} · ` : ''}
                  {r.items.map((i) => i.code ?? i.label).join(', ')}
                </span>
              </span>
              <span className={styles.when}>
                {r.status === 'active' ? (
                  notReleased(r) ? (
                    <span className="badge badge-warn">ยังไม่ปล่อยรถ</span>
                  ) : r.overdue ? (
                    <span className="badge badge-danger">{overdueText(r.dueAt)}</span>
                  ) : (
                    <span className="badge badge-info">{dueText(r.dueAt)}</span>
                  )
                ) : r.status === 'cancelled' ? (
                  <span className="badge badge-neutral">ยกเลิก · เริ่ม {dateTimeText(r.startAt)}</span>
                ) : (
                  <span className="badge badge-ok">คืนแล้ว {r.returnedAt ? dateTimeText(r.returnedAt) : ''}</span>
                )}
              </span>
            </Link>
            {notReleased(r) ? (
              <Link className={`btn btn-sm ${styles.returnBtn}`} href={`/rentals/${r.id}/release`}>
                ปล่อยรถ
              </Link>
            ) : r.status === 'active' && (
              <Link className={`btn btn-sm ${r.overdue ? 'btn-primary' : ''} ${styles.returnBtn}`} href={`/rentals/${r.id}#return`}>
                รับคืน
              </Link>
            )}
          </li>
        ))}
      </ul>
      {more}
    </section>
  );
}
