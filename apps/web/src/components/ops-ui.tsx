'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from '@/app/ops/ops.module.css';
import { OPS_ICON, opsIcon } from './ops-icons';

/** ชิ้นส่วนกลางของหลังบ้านทีมแพลตฟอร์ม (mock แบบ A · docs/ui-redesign/mocks/ops-mock.html) */

export function OpsHead({ title, sub, actions, back, badge }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; badge?: ReactNode }) {
  return (
    <div className={styles.ph}>
      <div>
        {back && (
          <Link href={back.href} className={styles.crumb}>
            ‹ {back.label}
          </Link>
        )}
        <h1>
          {title}
          {badge}
        </h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

export function OpsEmpty({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <b>{title}</b>
      {sub && <span>{sub}</span>}
    </div>
  );
}

/** ลูกศรท้ายแถวที่กดดูรายละเอียดได้ */
export function OpsChev() {
  return <td className={styles.chev} aria-hidden="true">{opsIcon(OPS_ICON.chev)}</td>;
}

/** แถบความพร้อมของร้าน x/5 */
export function ReadyBar({ done, total }: { done: number; total: number }) {
  const full = done >= total;
  return (
    <span className={styles.ready}>
      <span className={styles.bar} data-warn={full ? undefined : ''} role="img" aria-label={`ความพร้อม ${done} จาก ${total}`}>
        <i style={{ width: `${Math.round((done / Math.max(total, 1)) * 100)}%` }} />
      </span>
      <span className={styles.num}>
        {done}/{total}
      </span>
    </span>
  );
}

/** ฝั่งซ้ายของหน้าเข้าระบบ/รับคำเชิญ (จอคอม) */
export function OpsAuthArt({ title, sub, points }: { title: string; sub: string; points: Array<{ mark: string; text: string }> }) {
  return (
    <aside className={styles.art} aria-hidden="true">
      <div className={styles.brand} style={{ padding: 0 }}>
        <span className={styles.logo}>M</span>
        <span>
          <b>Motocycle</b>
          <small>ทีมแพลตฟอร์ม</small>
        </span>
      </div>
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
      <ul>
        {points.map((p) => (
          <li key={p.text}>
            <i>{p.mark}</i>
            {p.text}
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** ลำดับขั้นเข้าระบบ: ✓ ผ่านแล้ว · ตัวเลข = ขั้นนี้/ยังไม่ถึง */
export function OpsStepper({ steps, at }: { steps: string[]; at: number }) {
  return (
    <ol className={styles.stepper} aria-label="ขั้นตอน">
      {steps.map((s, i) => (
        <li key={s} data-on={i === at || undefined} data-done={i < at || undefined} aria-current={i === at ? 'step' : undefined}>
          <b>{i < at ? '✓' : i + 1}</b>
          {s}
        </li>
      ))}
    </ol>
  );
}
