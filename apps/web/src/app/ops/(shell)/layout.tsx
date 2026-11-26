'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { OpsMeContext } from '@/components/ops-me';
import { api, ApiError } from '@/lib/api';
import { hasOpsRole, OPS_ROLE_LABEL, opsMessage, type OperatorRole, type OpsMe } from '@/lib/api-ops';
import styles from '../ops.module.css';

const NAV: Array<{ href: string; label: string; roles?: OperatorRole[] }> = [
  { href: '/ops', label: 'ภาพรวม' },
  { href: '/ops/shops', label: 'ร้าน' },
  { href: '/ops/billing', label: 'บิลค่าระบบ', roles: ['admin', 'billing', 'payments'] },
  { href: '/ops/payments', label: 'ตรวจรับชำระ', roles: ['admin', 'billing', 'payments'] },
  { href: '/ops/receivables', label: 'ยอดค้าง' },
  { href: '/ops/support', label: 'เรื่องช่วยเหลือ' },
  { href: '/ops/notifications', label: 'แจ้งเตือน' },
  { href: '/ops/team', label: 'ทีมงาน', roles: ['admin'] },
  { href: '/ops/audit', label: 'ประวัติการกระทำ' },
];

/** shell ฝั่งทีมแพลตฟอร์ม (PLT-*) · ยังไม่เข้าระบบ/ยังไม่ผ่าน 2 ชั้น → /ops/login */
export default function OpsShellLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<OpsMe | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<OpsMe>('/v1/ops/auth/me')
      .then(({ data }) => {
        if (!alive) return;
        if (data.stage !== 'full') router.replace('/ops/login');
        else setMe(data);
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 401) router.replace(`/ops/login?next=${encodeURIComponent(path)}`);
        else setError(opsMessage(e));
      });
    return () => {
      alive = false;
    };
    // ตรวจครั้งเดียวต่อการเปิด shell · หน้าแต่ละหน้าเจอ 401 ระหว่างใช้งานจะพากลับหน้าเข้าระบบเอง
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logout() {
    try {
      await api.post('/v1/ops/auth/logout');
    } finally {
      router.replace('/ops/login');
    }
  }

  if (error) {
    return (
      <main className={styles.authBox}>
        <div className="alert alert-danger" role="alert">{error}</div>
        <button className="btn" onClick={() => window.location.reload()}>ลองใหม่</button>
      </main>
    );
  }
  if (!me) return <main className={styles.main} aria-busy="true"><div className="skeleton" style={{ height: 120 }} /></main>;

  const until = new Date(me.expiresAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const current = (href: string) => (href === '/ops' ? path === '/ops' : path === href || path.startsWith(`${href}/`));
  return (
    <OpsMeContext.Provider value={me}>
      <header className={styles.top}>
        <div className={styles.topRow}>
          <span className={styles.brand}>
            <span className="sun sun-tile" aria-hidden="true" />
            <span className={styles.tag}>ทีมแพลตฟอร์ม</span>
          </span>
          <nav className={styles.nav} aria-label="เมนูทีมแพลตฟอร์ม">
            {NAV.filter((n) => !n.roles || hasOpsRole(me, ...n.roles)).map((n) => (
              <Link key={n.href} href={n.href} aria-current={current(n.href) ? 'page' : undefined}>
                {n.label}
              </Link>
            ))}
          </nav>
          <span className={styles.who}>
            <span title="ยืนยัน 2 ชั้นแล้ว">2 ชั้น · หมด {until}</span>
            <span>
              <b>{me.operator.displayName}</b>
              <span className={styles.whoRole}> · {me.operator.roles.map((r) => OPS_ROLE_LABEL[r]).join(', ')}</span>
            </span>
            <button className={styles.logout} onClick={logout}>ออก</button>
          </span>
        </div>
      </header>
      <main className={styles.main}>{children}</main>
    </OpsMeContext.Provider>
  );
}
