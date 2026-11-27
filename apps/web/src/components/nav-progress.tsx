'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import styles from './nav-progress.module.css';

/**
 * แถบฟ้าบางใต้แถบบนระหว่างเปลี่ยนหน้า (mock brand · โหลดแบบ 2)
 * เริ่มเมื่อกดลิงก์ภายในแอป (หรือย้อนกลับ/ไปหน้าที่ path ต่างกัน) · จบเมื่อ path เปลี่ยน · หน้าที่ขึ้นเร็ว (< 150ms) ไม่ต้องเห็นแถบ
 * ฟังแบบ capture: next/link เรียก preventDefault ก่อนตัวฟังแบบปกติจะได้รัน (เดิมแถบจึงไม่เคยขึ้นตอนกดเมนู)
 * แถวที่กด (ลิงก์ในรายการ) ขึ้นสถานะ "กำลังเปิด" ทันที (data-nav-pending) ก่อนหน้าใหม่มา
 */
export function NavProgress() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<'idle' | 'run' | 'done'>('idle');
  const started = useRef(false);
  const lastPath = useRef(pathname);
  const pendingEl = useRef<HTMLAnchorElement | null>(null);
  const timers = useRef<number[]>([]);
  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  // หน้าเดิมจางลงระหว่างรอหน้าใหม่ (globals.css body[data-nav-leaving]) · จบ/ยกเลิก = คืนความชัด
  const leaving = (to: string | false) => {
    if (to === false) delete document.body.dataset.navLeaving;
    // หมวดเดียวกัน (/rentals → /rentals/x) = จางเฉพาะฝั่งรายละเอียด · หมวดใหม่ = ทั้งหน้า
    else document.body.dataset.navLeaving = to.split('/')[1] === location.pathname.split('/')[1] ? 'detail' : 'page';
  };

  // path เปลี่ยน = หน้าใหม่มาแล้ว · เคยโชว์แถบ = วิ่งให้สุดแล้วจาง
  useEffect(() => {
    lastPath.current = pathname;
    leaving(false);
    pendingEl.current?.removeAttribute('data-nav-pending');
    pendingEl.current = null;
    if (!started.current) return;
    started.current = false;
    clear();
    setPhase((p) => (p === 'run' ? 'done' : 'idle'));
    timers.current.push(window.setTimeout(() => setPhase('idle'), 450));
  }, [pathname]);

  useEffect(() => {
    let nextPath = '';
    const start = () => {
      clear();
      started.current = true;
      leaving(nextPath);
      timers.current.push(window.setTimeout(() => started.current && setPhase('run'), 150));
      // กันค้าง: ไม่มีหน้าใหม่ใน 10 วินาที = เลิกแสดง
      timers.current.push(
        window.setTimeout(() => {
          started.current = false;
          leaving(false);
          pendingEl.current?.removeAttribute('data-nav-pending');
          pendingEl.current = null;
          setPhase('idle');
        }, 10_000),
      );
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname) {
        // กดลิงก์หน้าเดิมระหว่างรอหน้าอื่น = Next ยกเลิกการเปิดหน้าเดิม → เลิกแสดงแถบ/ไฮไลต์ (ไม่ค้าง 10 วินาที)
        if (started.current) {
          clear();
          started.current = false;
          leaving(false);
          pendingEl.current?.removeAttribute('data-nav-pending');
          pendingEl.current = null;
          setPhase('idle');
        }
        return;
      }
      pendingEl.current?.removeAttribute('data-nav-pending');
      a.setAttribute('data-nav-pending', '');
      pendingEl.current = a;
      nextPath = url.pathname;
      start();
    };
    // ย้อนกลับ/ไปหน้า: เริ่มเฉพาะเมื่อ path เปลี่ยนจริง (แค่ ?query เปลี่ยน = ไม่มีหน้าใหม่ แถบจะค้าง)
    const onPop = () => {
      if (location.pathname !== lastPath.current) {
        // popstate: location เปลี่ยนแล้ว เทียบกับหน้าที่เพิ่งออก
        nextPath = lastPath.current.split('/')[1] === location.pathname.split('/')[1] ? location.pathname : '/__other';
        start();
      }
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPop);
      clear();
      leaving(false);
    };
  }, []);

  if (phase === 'idle') return null;
  return <div className={styles.bar} data-phase={phase} role="progressbar" aria-label="กำลังเปิดหน้า" aria-busy="true" />;
}
