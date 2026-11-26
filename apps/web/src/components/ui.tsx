'use client';

import { useCallback, useRef, useEffect, useState, type ReactNode } from 'react';
import { messageFor } from '@/lib/messages';
import styles from './ui.module.css';

/** หัวหน้า: บรรทัดเล็ก + ชื่อหน้า + ปุ่มด้านขวา (มือถือปุ่มลงไปบรรทัดใหม่เอง) */
export function PageHeader({ kicker, title, actions }: { kicker?: ReactNode; title: ReactNode; actions?: ReactNode }) {
  return (
    <div className={styles.header}>
      <div style={{ minWidth: 0 }}>
        {kicker && <p className="muted">{kicker}</p>}
        <h1 className={styles.title}>{title}</h1>
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

export function Notice({ notice }: { notice: { kind: 'ok' | 'danger' | 'warn'; text: string } | null }) {
  if (!notice) return null;
  return (
    <div className={`alert alert-${notice.kind}`} role={notice.kind === 'danger' ? 'alert' : 'status'}>
      {notice.text}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

/** ปุ่ม − / + ขนาดนิ้วโป้ง (≥48px) */
export function Stepper({ value, min, max, onChange, label, unit }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; unit?: string }) {
  return (
    <div className={styles.stepper} role="group" aria-label={label}>
      <button type="button" className={styles.stepBtn} aria-label={`ลด${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className={styles.stepValue} aria-live="polite">
        <b>{value}</b> {unit && <span className="muted">{unit}</span>}
      </span>
      <button type="button" className={styles.stepBtn} aria-label={`เพิ่ม${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

/** กดครั้งแรกถาม กดครั้งที่สองทำจริง · กันกดพลาดโดยไม่ต้องมีหน้าต่างเด้ง */
export function ConfirmButton({ label, danger, onConfirm, className }: { label: string; danger?: boolean; onConfirm: () => void; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      className={className ?? `btn btn-sm${danger ? ' btn-danger' : ''}`}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? `ยืนยัน${label}?` : label}
    </button>
  );
}

/** โหลดข้อมูลจาก API + โหลดใหม่ · error เป็นข้อความไทยพร้อมแสดง */
// ข้อมูลล่าสุดของแต่ละหน้า (ในหน่วยความจำของแท็บนี้เท่านั้น) · กลับมาหน้าเดิมแสดงทันทีแล้วค่อยอัปเดตเงียบ ๆ = ไม่มีของโผล่/จอกระโดด
// ผูกกับผู้ใช้+ร้าน+สิทธิ์ (เครื่องหน้าร้านใช้ร่วมกัน) · เปลี่ยนคน/ออกจากระบบ = ล้างทิ้ง
const pageCache = new Map<string, unknown>();
let cacheOwner: string | null = null;
export function setPageCacheOwner(owner: string | null) {
  if (owner === cacheOwner) return;
  pageCache.clear();
  cacheOwner = owner;
}
export function clearPageCache() {
  pageCache.clear();
  cacheOwner = null;
}
const cached = <T,>(key?: string): T | null => (key && cacheOwner ? ((pageCache.get(`${cacheOwner}|${key}`) as T | undefined) ?? null) : null);
/** สำหรับหน้าที่โหลดเอง (ไม่ใช้ useLoad) */
export const getCached = cached;
export function putCached(key: string, v: unknown) {
  if (cacheOwner) pageCache.set(`${cacheOwner}|${key}`, v);
}

/**
 * โหลดข้อมูลของหน้า · key = จำข้อมูลล่าสุดไว้ (กลับมาหน้าเดิมเห็นทันที) · key ต้องเปลี่ยนตามตัวกรองที่ใช้โหลด
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = [], key?: string) {
  const [data, setData] = useState<T | null>(() => cached<T>(key));
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  // คำตอบของคำขอเก่าที่มาช้ากว่าคำขอใหม่ = ทิ้ง (เช่น สลับเดือน/ตัวกรองเร็วๆ)
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const v = await run();
      if (mine !== seq.current) return;
      if (key && cacheOwner) pageCache.set(`${cacheOwner}|${key}`, v);
      setData(v);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(messageFor(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, key]);
  useEffect(() => {
    // ตัวกรองเปลี่ยน (key ใหม่) แต่เคยโหลดไว้แล้ว = แสดงของที่จำไว้ทันทีระหว่างรอของใหม่
    const c = cached<T>(key);
    if (c !== null) setData(c);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  return { data, error, reload, setData };
}

/** โหลดข้อมูลไม่ได้ · บอกตรง ๆ + ลองใหม่ (แทน skeleton ที่ค้างตลอด) */
export function LoadFailed({ what, error, onRetry }: { what: string; error: string; onRetry: () => void }) {
  return (
    <div className="alert alert-warn" role="alert" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <span style={{ flex: 1, minWidth: 200 }}>
        โหลด{what}ไม่สำเร็จ · {error}
      </span>
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        ลองใหม่
      </button>
    </div>
  );
}
