'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, onDataChanged, type Asset, type CustomerSummary } from '@/lib/api';
import { STATE_BADGE, STATE_LABEL } from '@/lib/format';
import { ICONS } from '@/lib/nav';
import { matchVehicles } from '@/lib/search';
import { ColorDot } from './vehicle-chip';
import styles from './global-search.module.css';

type Hit = { kind: 'asset'; a: Asset; href: string } | { kind: 'customer'; c: CustomerSummary; href: string };

const ASSET_TTL = 60_000;

/**
 * ช่องค้นหาบนแถบบน (mock home-soft · เจ้าของสั่ง 26 พ.ย. 2569)
 * ค้นรถ (รหัส ทะเบียน ห้อง/ชื่อคนเช่า รุ่น สี) จากรายการรถที่โหลดไว้ · ค้นลูกค้า (ชื่อ ห้อง เบอร์ เลขเอกสาร) ผ่าน /v1/customers?q=
 * คอม: ช่องบนแถบ กด / เพื่อค้น · มือถือ: ปุ่มแว่นขยาย เปิดแถบค้นหาเต็มกว้าง
 * ลูกศรขึ้น/ลงเลือก · Enter เปิด · Esc ปิด
 */
export function GlobalSearch() {
  const router = useRouter();
  const id = useId();
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [customers, setCustomers] = useState<CustomerSummary[] | null>(null);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const loadedAt = useRef(0);
  const seq = useRef(0);

  const loadAssets = useCallback(async (force = false) => {
    if (!force && Date.now() - loadedAt.current < ASSET_TTL) return;
    loadedAt.current = Date.now();
    try {
      setAssets((await api.get<Asset[]>('/v1/assets')).data);
    } catch {
      // ล้มเหลว = ลองใหม่ได้อีกใน 10 วินาที (ไม่ยิงซ้ำทุกตัวที่พิมพ์)
      loadedAt.current = Date.now() - ASSET_TTL + 10_000;
    }
  }, []);

  // ข้อมูลเปลี่ยน (ปล่อย/รับคืน/แก้รถ) → โหลดรถใหม่ครั้งหน้าที่เปิดค้น
  useEffect(() => onDataChanged(() => (loadedAt.current = 0)), []);

  // ลูกค้า: ค้นที่เซิร์ฟเวอร์ (2 ตัวขึ้นไป) · รอพิมพ์หยุด 250ms · คำตอบเก่าที่มาช้าไม่ทับคำตอบใหม่
  const q = term.trim();
  useEffect(() => {
    // คำค้นเปลี่ยน = คำตอบของคำค้นเก่าใช้ไม่ได้แล้ว และไม่ให้ผลเก่าค้างให้กดผิดคนระหว่างรอ
    const mine = ++seq.current;
    setCustomers(null);
    if (q.length < 2) {
      setLoadingCustomers(false);
      return;
    }
    setLoadingCustomers(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get<CustomerSummary[]>(`/v1/customers?q=${encodeURIComponent(q)}`);
        if (mine === seq.current) setCustomers(data.slice(0, 6));
      } catch {
        if (mine === seq.current) setCustomers([]);
      } finally {
        if (mine === seq.current) setLoadingCustomers(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const vehicles = useMemo(() => (assets ? matchVehicles(assets, q) : []), [assets, q]);
  const hits: Hit[] = useMemo(
    () => [
      ...vehicles.map((a) => ({ kind: 'asset' as const, a, href: `/fleet?asset=${a.id}` })),
      ...(customers ?? []).map((c) => ({ kind: 'customer' as const, c, href: `/customers/${c.id}` })),
    ],
    [vehicles, customers],
  );
  useEffect(() => setActive(0), [q]);

  const close = useCallback(() => {
    setOpen(false);
    setMobileOpen(false);
  }, []);

  function go(h: Hit) {
    setTerm('');
    close();
    inputRef.current?.blur();
    router.push(h.href);
  }

  // "/" = ไปที่ช่องค้นหา (ไม่ทำงานตอนพิมพ์ในช่องอื่น · ตอนล็อกจอหรือมีหน้าต่างซ้อนอยู่)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[aria-modal="true"], [data-overlay]') || t?.closest('[role="dialog"], [inert]')) return;
      e.preventDefault();
      if (window.matchMedia('(max-width: 900px)').matches) setMobileOpen(true);
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // แตะนอกกล่อง = ปิดรายการ
  useEffect(() => {
    if (!open && !mobileOpen) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open, mobileOpen, close]);

  useEffect(() => {
    if (mobileOpen) inputRef.current?.focus();
  }, [mobileOpen]);

  const listId = `${id}-list`;
  const showList = open && q.length > 0;
  const optId = (i: number) => `${id}-opt-${i}`;
  const nothing = !loadingCustomers && hits.length === 0 && (q.length >= 2 || assets !== null);

  return (
    <div className={styles.wrap} ref={boxRef} data-mobile-open={mobileOpen || undefined}>
      <button type="button" className={styles.mobileBtn} aria-label="ค้นหา" onClick={() => setMobileOpen(true)}>
        {ICONS.search}
      </button>
      <div className={styles.field}>
        <span className={styles.icon} aria-hidden="true">
          {ICONS.search}
        </span>
        <input
          ref={inputRef}
          className={styles.input}
          type="search"
          role="combobox"
          aria-label="ค้นหารถหรือลูกค้า"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showList && hits[active] ? optId(active) : undefined}
          placeholder="ค้นรหัสรถ ทะเบียน ชื่อลูกค้า ห้อง"
          autoComplete="off"
          enterKeyHint="search"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpen(true);
            // เผื่อช่องได้โฟกัสโดยไม่มี focus event (เช่น หน้าต่างไม่ได้อยู่หน้า) · โหลดซ้ำไม่เกินนาทีละครั้ง
            void loadAssets();
          }}
          onFocus={() => {
            setOpen(true);
            void loadAssets();
          }}
          // กด Tab ไปช่องอื่นนอกกล่อง = ปิดรายการ · ไม่มีปลายทาง (ซ่อนแป้นพิมพ์บน iPad/มือถือ · สลับหน้าต่าง) = เปิดค้างไว้
          onBlur={(e) => {
            const to = e.relatedTarget;
            if (to instanceof Element && !boxRef.current?.contains(to)) close();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              if (term) setTerm('');
              else {
                close();
                inputRef.current?.blur();
              }
            } else if (e.key === 'ArrowDown' && hits.length) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % hits.length);
            } else if (e.key === 'ArrowUp' && hits.length) {
              e.preventDefault();
              setActive((i) => (i - 1 + hits.length) % hits.length);
            } else if (e.key === 'Enter' && showList && hits[active]) {
              e.preventDefault();
              go(hits[active]!);
            }
          }}
        />
        <kbd className={styles.kbd} aria-hidden="true">
          /
        </kbd>
        <button type="button" className={styles.closeBtn} aria-label="ปิดค้นหา" onClick={close}>
          {ICONS.x}
        </button>
      </div>
      {showList && (
        // แตะที่ว่างในกล่องผล (หัวกลุ่ม · ข้อความ) ไม่ทำให้ช่องค้นหาเสียโฟกัส
        <div className={styles.panel} onPointerDown={(e) => e.preventDefault()}>
          <div id={listId} role="listbox" aria-label="ผลค้นหา" className={styles.list}>
            {(['asset', 'customer'] as const).map((kind) => {
              const rows = hits.map((h, i) => [h, i] as const).filter(([h]) => h.kind === kind);
              if (!rows.length) return null;
              const label = kind === 'asset' ? 'รถ' : 'ลูกค้า';
              return (
                <div key={kind} role="group" aria-label={label}>
                  <div className={styles.group} aria-hidden="true">
                    {label}
                  </div>
                  {rows.map(([h, i]) => (
                    <HitRow
                      key={h.kind === 'asset' ? `a${h.a.id}` : `c${h.c.id}`}
                      hit={h}
                      id={optId(i)}
                      selected={i === active}
                      onHover={() => setActive(i)}
                      onPick={() => go(h)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          {loadingCustomers && <p className={styles.note}>กำลังค้นลูกค้า…</p>}
          {nothing && <p className={styles.note}>ไม่พบรถหรือลูกค้าที่ตรงกับ “{q}”</p>}
          {q.length === 1 && !loadingCustomers && <p className={styles.note}>พิมพ์อย่างน้อย 2 ตัวเพื่อค้นลูกค้า</p>}
        </div>
      )}
    </div>
  );
}

function HitRow({
  hit,
  id,
  selected,
  onHover,
  onPick,
}: {
  hit: Hit;
  id: string;
  selected: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const body =
    hit.kind === 'asset' ? (
      <>
        <span className={styles.lead}>
          <ColorDot color={hit.a.color} />
          {hit.a.code}
        </span>
        <span className={styles.main}>
          <b>{[hit.a.model ?? hit.a.typeName, hit.a.color, hit.a.plate].filter(Boolean).join(' · ')}</b>
          {hit.a.customerName && (
            <small>
              {hit.a.customerName}
              {hit.a.hotelRoom ? ` · ห้อง ${hit.a.hotelRoom}` : ''}
            </small>
          )}
        </span>
        <span className={`badge ${STATE_BADGE[hit.a.state]}`}>{STATE_LABEL[hit.a.state]}</span>
      </>
    ) : (
      <>
        <span className={styles.lead}>{ICONS.user}</span>
        <span className={styles.main}>
          <b>{hit.c.fullName}</b>
          <small>{[hit.c.hotelRoom ? `ห้อง ${hit.c.hotelRoom}` : hit.c.lastStay, hit.c.phone].filter(Boolean).join(' · ') || 'ไม่มีที่พัก/เบอร์'}</small>
        </span>
        {hit.c.doNotRent ? (
          <span className="badge badge-danger">ห้ามเช่า</span>
        ) : hit.c.overdue ? (
          <span className="badge badge-danger">เลยกำหนด</span>
        ) : hit.c.activeCount ? (
          <span className="badge badge-info">เช่าอยู่ {hit.c.activeCount}</span>
        ) : null}
      </>
    );
  return (
    <div
        id={id}
        role="option"
        aria-selected={selected}
        className={styles.hit}
        onPointerMove={onHover}
        // กดแล้วไม่ให้ช่องค้นหาเสียโฟกัสก่อนคลิกทำงาน
        onPointerDown={(e) => e.preventDefault()}
        onClick={onPick}
      >
        {body}
    </div>
  );
}
