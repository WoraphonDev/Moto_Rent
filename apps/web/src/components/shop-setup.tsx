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

  const nextKey = steps.find((s) => !s.done && s.ready)?.key;
  return (
    <section className={`card ${styles.card}`} aria-labelledby="shop-setup-h">
      <div className={styles.head}>
        <h2 id="shop-setup-h">เตรียมร้านให้พร้อมปล่อยรถ</h2>
        <span className={styles.meter} role="img" aria-label={`เสร็จ ${doneCount} จาก ${steps.length} ขั้น`}>
          <span style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }} />
        </span>
        <span className={styles.count}>
          {doneCount} / {steps.length}
        </span>
        <span className={styles.spacer} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => hide(true)}>
          ซ่อนไว้ก่อน
        </button>
      </div>
      <ol className={styles.steps}>
        {steps.map((s, i) => {
          const state = s.done ? 'done' : s.ready ? 'todo' : 'wait';
          return (
            <li key={s.key} className={styles.step} data-state={state}>
              <span className={styles.mark} aria-hidden="true">
                {s.done ? '✓' : i + 1}
              </span>
              <span className={styles.text}>
                <b>{s.title}</b>
                <span>{s.detail}</span>
              </span>
              <span className={`badge ${s.done ? 'badge-ok' : s.ready ? 'badge-warn' : 'badge-neutral'}`}>
                {s.done ? 'เสร็จแล้ว' : s.ready ? 'ต้องทำ' : s.waitFor}
              </span>
              {!s.done && s.ready && s.href && (
                <Link className={`btn btn-sm${s.key === nextKey ? ' btn-primary' : ''}`} href={s.href}>
                  {s.cta}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
