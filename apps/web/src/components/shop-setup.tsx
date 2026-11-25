'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { setupDoneKey, setupHiddenKey, setupSteps, type SetupFacts } from '@/lib/shop-setup';
import { readLocal, writeLocal } from '@/lib/storage';
import styles from './shop-setup.module.css';

/**
 * การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" บนหน้าหลัก · เห็นเฉพาะเจ้าของ
 * ไม่แสดงเมื่อครบทุกขั้น หรือร้านเคยปล่อยรถแล้ว (ร้านที่ใช้งานอยู่ไม่ต้องเห็นอีก · จำไว้ในเครื่องจะได้ไม่ถามซ้ำ)
 */
export function ShopSetupCard({ orgId }: { orgId: string }) {
  const [facts, setFacts] = useState<SetupFacts | null>(null);
  const [hidden, setHidden] = useState(false);
  const [done, setDone] = useState(true);

  useEffect(() => {
    setDone(readLocal(setupDoneKey(orgId)) === '1');
    setHidden(readLocal(setupHiddenKey(orgId)) === '1');
  }, [orgId]);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<SetupFacts & { released: boolean }>('/v1/owner/setup');
      if (data.released) {
        writeLocal(setupDoneKey(orgId), '1');
        setDone(true);
        return;
      }
      setFacts(data);
    } catch {
      // โหลดไม่ได้ก็ไม่แสดงการ์ด (ไม่บังหน้าหลัก)
    }
  }, [orgId]);

  // โหลดเมื่อเปิดหน้า และเมื่อกลับมาที่แท็บนี้ (เช่น ไปตั้งราคาในอีกแท็บแล้วกลับมา)
  useEffect(() => {
    if (readLocal(setupDoneKey(orgId)) === '1') return;
    setDone(false);
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [orgId, load]);

  if (done || !facts) return null;
  const steps = setupSteps(facts);
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;
  const left = steps.length - doneCount;

  function hide(v: boolean) {
    setHidden(v);
    writeLocal(setupHiddenKey(orgId), v ? '1' : null);
  }

  if (hidden) {
    return (
      <section className={`card ${styles.slim}`} aria-label="เตรียมร้าน">
        <span className="muted">ซ่อนรายการเตรียมร้านไว้ · ยังเหลือ {left} ขั้นก่อนพร้อมปล่อยรถ</span>
        <button type="button" className="btn btn-sm" onClick={() => hide(false)}>
          แสดงอีกครั้ง
        </button>
      </section>
    );
  }

  // แบบ B (mock แถบเตรียมร้าน): บอกแค่ขั้นถัดไป + วงความคืบหน้า · ขั้นอื่นยุบเป็นป้ายเล็กแถวล่าง
  const next = steps.find((s) => !s.done && s.ready) ?? steps.find((s) => !s.done)!;
  const pct = doneCount / steps.length;
  const R = 22;
  const C = 2 * Math.PI * R;
  return (
    <section className={`card ${styles.card}`} aria-labelledby="shop-setup-h">
      <div className={styles.main}>
        <span className={styles.ring} role="img" aria-label={`เสร็จ ${doneCount} จาก ${steps.length} ขั้น`}>
          <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
            <circle cx="28" cy="28" r={R} fill="none" stroke="var(--sunk)" strokeWidth="6" />
            <circle cx="28" cy="28" r={R} fill="none" stroke="var(--primary)" strokeWidth="6" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 28 28)" strokeLinecap="round" />
          </svg>
          <span className={styles.count}>
            {doneCount} / {steps.length}
          </span>
        </span>
        <span className={styles.text}>
          <span className={styles.kicker} id="shop-setup-h">
            เตรียมร้านให้พร้อมปล่อยรถ · ขั้นต่อไป
          </span>
          <b>{next.title}</b>
          <span>{next.detail}</span>
        </span>
        {next.ready && next.href ? (
          <Link className="btn btn-primary" href={next.href}>
            {next.cta}
          </Link>
        ) : (
          <span className="badge badge-neutral">{next.waitFor}</span>
        )}
        <button type="button" className={`btn btn-ghost btn-sm ${styles.hide}`} onClick={() => hide(true)}>
          ซ่อนไว้ก่อน
        </button>
      </div>
      <ol className={styles.chips} aria-label="ขั้นทั้งหมด">
        {steps
          .filter((s) => s.key !== next.key)
          .map((s) => {
            const state = s.done ? 'done' : s.ready ? 'todo' : 'wait';
            const label = (
              <>
                <span aria-hidden="true">{s.done ? '✓' : '○'}</span> {s.title}
              </>
            );
            return (
              <li key={s.key} className={styles.chip} data-state={state}>
                {/* กดป้ายเพื่อกลับไปแก้ขั้นนั้น · ขั้นที่ยังทำไม่ได้กดไม่ได้ */}
                {s.href && s.ready ? (
                  <Link href={s.href} aria-label={`${s.title}${s.done ? ' (เสร็จแล้ว)' : ''}`}>
                    {label}
                  </Link>
                ) : (
                  <span>{label}</span>
                )}
                {state === 'wait' && <small>{s.waitFor}</small>}
              </li>
            );
          })}
      </ol>
    </section>
  );
}
