'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import styles from './nav-progress.module.css';

/**
 * แถบฟ้าบางใต้แถบบนระหว่างเปลี่ยนหน้า (mock brand · โหลดแบบ 2)
 * เริ่มเมื่อกดลิงก์ภายในแอป (หรือย้อนกลับ/ไปหน้า) · จบเมื่อ path เปลี่ยน · หน้าที่ขึ้นเร็ว (< 120ms) ไม่ต้องเห็นแถบ
 */
export function NavProgress() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<'idle' | 'run' | 'done'>('idle');
  const started = useRef(false);
  const timers = useRef<number[]>([]);
  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  // path เปลี่ยน = หน้าใหม่มาแล้ว · เคยโชว์แถบ = วิ่งให้สุดแล้วจาง
  useEffect(() => {
    if (!started.current) return;
    started.current = false;
    clear();
    setPhase((p) => (p === 'run' ? 'done' : 'idle'));
    timers.current.push(window.setTimeout(() => setPhase('idle'), 350));
  }, [pathname]);

  useEffect(() => {
    const start = () => {
      clear();
      started.current = true;
      timers.current.push(window.setTimeout(() => started.current && setPhase('run'), 120));
      // กันค้าง: ไม่มีหน้าใหม่ใน 10 วินาที = เลิกแสดง
      timers.current.push(
        window.setTimeout(() => {
          started.current = false;
          setPhase('idle');
        }, 10_000),
      );
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      start();
    };
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', start);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', start);
      clear();
    };
  }, []);

  if (phase === 'idle') return null;
  return <div className={styles.bar} data-phase={phase} role="progressbar" aria-label="กำลังเปิดหน้า" aria-busy="true" />;
}
