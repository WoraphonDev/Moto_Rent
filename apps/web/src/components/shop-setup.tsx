'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type AssetType, type Member, type PendingInvitation } from '@/lib/api';
import { setupHiddenKey, setupSteps, type SetupFacts } from '@/lib/shop-setup';
import { readLocal, writeLocal } from '@/lib/storage';
import styles from './shop-setup.module.css';

interface Props {
  orgId: string;
  userId: string;
  /** จำนวนรถจากหน้าหลัก (null = ยังโหลดไม่เสร็จ) */
  assetsCount: number | null;
}

/** การ์ด "เตรียมร้านให้พร้อมปล่อยรถ" บนหน้าหลัก · เห็นเฉพาะเจ้าของ · ครบทุกขั้นแล้วไม่แสดง */
export function ShopSetupCard({ orgId, userId, assetsCount }: Props) {
  const [facts, setFacts] = useState<Omit<SetupFacts, 'assetsCount'> | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setHidden(readLocal(setupHiddenKey(orgId)) === '1');
  }, [orgId]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.get<AssetType[]>('/v1/asset-types'),
      api.get<{ enabled: boolean }>('/v1/auth/2fa'),
      api.get<{ members: Member[]; pendingInvitations: PendingInvitation[] }>('/v1/members'),
    ])
      .then(([types, totp, members]) => {
        if (!alive) return;
        const others = members.data.members.filter((m) => m.userId !== userId && m.status === 'active').length;
        const invites = members.data.pendingInvitations.filter((i) => i.kind === 'invite').length;
        setFacts({ typesCount: types.data.length, totpEnabled: totp.data.enabled, staffCount: others + invites });
      })
      // โหลดไม่ได้ก็ไม่แสดงการ์ด (ไม่บังหน้าหลัก)
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!facts || assetsCount === null) return null;
  const steps = setupSteps({ ...facts, assetsCount });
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
