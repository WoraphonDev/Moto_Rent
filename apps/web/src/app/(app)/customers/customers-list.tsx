'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAutoSelectFirst } from '@/components/auto-select';
import { Segmented, Skeleton, useShowMore } from '@/components/motion';
import { Empty, Notice, useLoad } from '@/components/ui';
import { api, onDataChanged, type CustomerSummary } from '@/lib/api';
import { baht } from '@/lib/format';
import styles from './customers.module.css';
import { countryName } from '@rental/core';

type Filter = 'all' | 'active' | 'owing' | 'checkout_today' | 'blocked';
const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'active', label: 'เช่าอยู่' },
  { value: 'owing', label: 'ค้างเงิน' },
  { value: 'checkout_today', label: 'เช็คเอาท์วันนี้' },
  { value: 'blocked', label: 'ไม่ให้เช่า' },
];

/** รายชื่อลูกค้า (ซ้ายของหน้าลูกค้า · mock customers แบบ 1) · ค้นชื่อ/ห้อง/เบอร์/เลขเอกสาร · ตัวกรองด่วน · ป้ายสถานะ */
export function CustomersList() {
  const pathname = usePathname();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  // ค้นหลังหยุดพิมพ์ 300 ms
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const query = new URLSearchParams({ ...(term ? { q: term } : {}), ...(filter !== 'all' ? { f: filter } : {}) }).toString();
  const list = useLoad(() => api.get<CustomerSummary[]>(`/v1/customers${query ? `?${query}` : ''}`).then((r) => r.data), [query]);
  // รายการอยู่ใน layout · แก้ลูกค้า/ติดธงด้านขวา หรือเปลี่ยนหน้า = โหลดใหม่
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
  const { visible, more } = useShowMore(list.data ?? [], 20);
  // คอม: เปิดลูกค้าคนแรกให้เอง ฝั่งขวาไม่โล่ง (นุ่ม v2) · ระหว่างค้นหาไม่เปลี่ยนให้
  useAutoSelectFirst('/customers', !term && visible[0] ? `/customers/${visible[0].id}` : null);

  return (
    <section className={`card ${styles.listCard}`} aria-label="รายชื่อลูกค้า">
      <div className={styles.listHead}>
        <label className={styles.search}>
          <span className="sr-only">ค้นหาลูกค้า</span>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input className="input" type="search" placeholder="ชื่อ ห้อง เบอร์ หรือเลขเอกสาร" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className={styles.filters}>
          <Segmented label="ตัวกรองด่วน" value={filter} onChange={setFilter} options={FILTERS} />
        </div>
        <span className="muted" style={{ fontSize: 12.5 }}>
          {term ? `ผลการค้น “${term}” · ` : filter === 'all' ? 'ลูกค้าล่าสุด · ' : ''}
          {list.data ? `${list.data.length} คน` : ''}
        </span>
      </div>
      <Notice notice={list.error ? { kind: 'danger', text: list.error } : null} />
      {!list.data && !list.error && (
        <div className={styles.skel}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={44} />
          ))}
        </div>
      )}
      {list.data && list.data.length === 0 ? (
        <Empty>{term ? 'ไม่พบลูกค้า · เพิ่มเป็นลูกค้าใหม่ได้' : filter === 'all' ? 'ยังไม่มีลูกค้า' : 'ไม่มีลูกค้าในกลุ่มนี้'}</Empty>
      ) : (
        <ul className={styles.list}>
          {visible.map((c) => (
            <li key={c.id}>
              <Link href={`/customers/${c.id}`} className={styles.row} aria-current={pathname === `/customers/${c.id}` ? 'page' : undefined}>
                <span className="avatar" aria-hidden="true">
                  {c.fullName.trim().slice(0, 2).toUpperCase()}
                </span>
                <span className={styles.main}>
                  <b>{c.fullName}</b>
                  <span className="muted">{[c.lastStay, c.kind === 'thai' ? 'ไทย' : countryName(c.nationality), c.phone].filter(Boolean).join(' · ') || '—'}</span>
                </span>
                <span className={styles.badges}>
                  {c.doNotRent && <span className="badge badge-danger">ไม่ให้เช่า</span>}
                  {c.overdue ? <span className="badge badge-danger">เลยกำหนด</span> : c.activeCount ? <span className="badge badge-info">เช่าอยู่</span> : null}
                  {c.balance > 0 && <span className="badge badge-warn">ค้าง {baht(c.balance)}</span>}
                  {c.checkoutToday && <span className="badge badge-warn">เช็คเอาท์วันนี้</span>}
                  {(c.trips ?? 0) > 1 && <span className="badge badge-neutral">กลับมาครั้งที่ {c.trips}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
  );
}
