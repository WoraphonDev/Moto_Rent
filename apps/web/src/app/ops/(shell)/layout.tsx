'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { OpsMeContext } from '@/components/ops-me';
import { api, ApiError } from '@/lib/api';
import { hasOpsRole, OPS_ROLE_LABEL, opsMessage, type OperatorRole, type OpsMe } from '@/lib/api-ops';
import { OPS_ICON as P, opsIcon } from '@/components/ops-icons';
import styles from '../ops.module.css';

type NavItem = { href: string; label: string; icon: string; roles?: OperatorRole[] };
/** เมนูซ้าย 5 กลุ่ม (mock แบบ A) · สิทธิ์เห็นเมนูเท่าเดิมทุกข้อ */
const NAV: Array<{ group: string | null; items: NavItem[] }> = [
  { group: null, items: [{ href: '/ops', label: 'ภาพรวม', icon: P.home }] },
  { group: 'ร้าน', items: [{ href: '/ops/shops', label: 'ร้าน', icon: P.store }] },
  {
    group: 'เงิน',
    items: [
      { href: '/ops/billing', label: 'บิลค่าระบบ', icon: P.bill, roles: ['admin', 'billing', 'payments'] },
      { href: '/ops/payments', label: 'ตรวจรับชำระ', icon: P.check, roles: ['admin', 'billing', 'payments'] },
      { href: '/ops/receivables', label: 'ยอดค้าง', icon: P.coin },
    ],
  },
  {
    group: 'ช่วยเหลือ',
    items: [
      { href: '/ops/support', label: 'เรื่องช่วยเหลือ', icon: P.life },
      { href: '/ops/notifications', label: 'แจ้งเตือน', icon: P.bell },
    ],
  },
  {
    group: 'ระบบ',
    items: [
      { href: '/ops/master', label: 'ข้อมูลหลัก', icon: P.layers, roles: ['admin', 'support'] },
      { href: '/ops/team', label: 'ทีมงาน', icon: P.users, roles: ['admin'] },
      { href: '/ops/settings', label: 'ตั้งค่า', icon: P.gear, roles: ['admin'] },
      { href: '/ops/audit', label: 'ประวัติการกระทำ', icon: P.log },
    ],
  },
];

/** shell ฝั่งทีมแพลตฟอร์ม (PLT-*) · ยังไม่เข้าระบบ/ยังไม่ผ่าน 2 ชั้น → /ops/login */
export default function OpsShellLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<OpsMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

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

  // มือถือ: เปลี่ยนหน้าแล้วปิดเมนู
  useEffect(() => setOpen(false), [path]);

  async function logout() {
    try {
      await api.post('/v1/ops/auth/logout');
    } finally {
      router.replace('/ops/login');
    }
  }

  function search(e: FormEvent) {
    e.preventDefault();
    const t = q.trim();
    router.push(t ? `/ops/shops?q=${encodeURIComponent(t)}` : '/ops/shops');
  }

  if (error) {
    return (
      <main className={styles.authSide} style={{ minHeight: '100dvh' }}>
        <div className={styles.authBox}>
          <div className="alert alert-danger" role="alert">{error}</div>
          <button className="btn" onClick={() => window.location.reload()}>ลองใหม่</button>
        </div>
      </main>
    );
  }
  if (!me) return <main className={styles.main} aria-busy="true"><div className="skeleton" style={{ height: 120 }} /></main>;

  const until = new Date(me.expiresAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const current = (href: string) => (href === '/ops' ? path === '/ops' : path === href || path.startsWith(`${href}/`));
  const roles = me.operator.roles.map((r) => OPS_ROLE_LABEL[r]).join(', ');
  return (
    <OpsMeContext.Provider value={me}>
      <div className={styles.app}>
        <aside className={styles.side} data-open={open || undefined} id="ops-menu">
          <div className={styles.brand}>
            <span className={styles.logo} aria-hidden="true">M</span>
            <span>
              <b>Motocycle</b>
              <small>ทีมแพลตฟอร์ม</small>
            </span>
          </div>
          <nav className={styles.nav} aria-label="เมนูทีมแพลตฟอร์ม">
            {NAV.map((g) => {
              const items = g.items.filter((n) => !n.roles || hasOpsRole(me, ...n.roles));
              if (!items.length) return null;
              return (
                <div key={g.group ?? 'top'} style={{ display: 'contents' }}>
                  {g.group && <div className={styles.gh}>{g.group}</div>}
                  {items.map((n) => (
                    <Link key={n.href} href={n.href} aria-current={current(n.href) ? 'page' : undefined}>
                      {opsIcon(n.icon)}
                      {n.label}
                    </Link>
                  ))}
                </div>
              );
            })}
          </nav>
          <div className={styles.me}>
            <span className={styles.av} aria-hidden="true">{[...me.operator.displayName][0]}</span>
            <div>
              <b>{me.operator.displayName}</b>
              <small title={roles}>{roles}</small>
            </div>
            <button className={styles.logout} onClick={logout}>ออก</button>
          </div>
        </aside>
        <div className={styles.scrim} data-open={open || undefined} onClick={() => setOpen(false)} aria-hidden="true" />
        <div className={styles.col}>
          <header className={styles.top}>
            <button type="button" className={styles.menuBtn} aria-label="เมนู" aria-expanded={open} aria-controls="ops-menu" onClick={() => setOpen((v) => !v)}>
              {opsIcon(P.menu)}
            </button>
            <form className={styles.search} role="search" onSubmit={search}>
              {opsIcon(P.search)}
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นชื่อร้าน · ชื่อย่อ · ชื่อผู้ใช้เจ้าของ · เบอร์" aria-label="ค้นร้าน" />
            </form>
            <span className={styles.session} title="ยืนยัน 2 ชั้นแล้ว">
              <span className={styles.sessionLong}>2 ชั้น · </span>หมด {until}
            </span>
          </header>
          <main className={styles.main}>{children}</main>
        </div>
      </div>
    </OpsMeContext.Provider>
  );
}
