'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { api, ApiError, type LoginResponse, type Me } from '@/lib/api';
import { messageFor, ROLE_LABEL } from '@/lib/messages';
import { clearOutbox, listQueued, setOutboxOwner } from '@/lib/offline';
import { useSlidingIndicator } from '@/components/motion';
import { ACTIVITY_KEY, LOCK_KEY, readLocal, writeLocal } from '@/lib/storage';
import { BOTTOM_NAV, ICONS, isActivePath, navFor, settingsFor } from '@/lib/nav';

import { GlobalSearch } from './global-search';
import { NavProgress } from './nav-progress';
import { clearPageCache, setPageCacheOwner } from './ui';
import { useBookingOn } from '@/lib/use-booking';
import styles from './shell.module.css';
import { NotifyBell } from './notify-bell';
import { ChatButton } from './chat-button';
import { AccountBanners } from './account-banners';
import { Busy } from '@/components/busy';

const MeContext = createContext<{ me: Me; reload: () => Promise<void>; logout: () => void } | null>(null);

export function useMe() {
  const v = useContext(MeContext);
  if (!v) throw new Error('useMe outside Shell');
  return v;
}

export { NAV } from '@/lib/nav';
export const MENU_ICON = ICONS.menu;

export function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase();
}

/** ออกจากระบบจริง: ปิด session แล้วล้างกล่องรอส่ง (เครื่องหน้าร้านใช้ร่วมกัน รายการของคนหนึ่งต้องไม่ถูกส่งในชื่ออีกคน) */
async function signOut(): Promise<void> {
  await api.post('/v1/auth/logout').catch(() => undefined);
  clearPageCache();
  setOutboxOwner(null, null);
  await clearOutbox();
}

/** รายการออฟไลน์ที่ยังรอส่ง แยกตามชนิด เช่น "ปล่อยเช่า 1 · รับเงิน 1" */
async function pendingSummary(): Promise<{ n: number; text: string }> {
  const items = (await listQueued().catch(() => [])).filter((i) => !i.failed);
  const by = new Map<string, number>();
  for (const i of items) by.set(i.label, (by.get(i.label) ?? 0) + 1);
  return { n: items.length, text: [...by].map(([k, v]) => `${k} ${v}`).join(' · ') };
}

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  // ล็อกจอต้องอยู่ต่อแม้รีโหลดหน้า/เปิดแท็บใหม่ (เดิมรีโหลดแล้วหลุดล็อก) · จำไว้ในเครื่อง
  const [locked, setLockedState] = useState(() => typeof window !== 'undefined' && readLocal(LOCK_KEY) === '1');
  const setLocked = useCallback((v: boolean) => {
    writeLocal(LOCK_KEY, v ? '1' : null);
    if (!v) writeLocal(ACTIVITY_KEY, String(Date.now()));
    setLockedState(v);
  }, []);
  const [online, setOnline] = useState(true);
  // โหลดข้อมูลผู้ใช้ไม่ได้ (API ล่ม/เน็ตไม่มี) ตอนเปิดแอป · null = ยังโหลดอยู่หรือสำเร็จแล้ว (FIX-SHELL)
  const [loadError, setLoadError] = useState<{ n: number; text: string } | null>(null);
  const [confirmOut, setConfirmOut] = useState<{ n: number; text: string } | null>(null);
  const sideRef = useRef<HTMLElement>(null);
  // แบบผสม (v28): กดเมนูแล้วแถบขาวเลื่อนไปหาเมนูนั้นทันที ไม่ต้องรอหน้าใหม่โหลดเสร็จ
  // pendingNav = เมนูที่เพิ่งกด · ล้างเมื่อหน้าเปลี่ยนจริง หรือเมื่อการเปิดหน้าไม่เกิดภายใน 10 วินาที (เท่าแถบโหลด nav-progress)
  const [pendingNav, setPendingNav] = useState<string | null>(null);
  useEffect(() => setPendingNav(null), [pathname]);
  useEffect(() => {
    if (!pendingNav) return;
    const t = setTimeout(() => setPendingNav(null), 10_000);
    return () => clearTimeout(t);
  }, [pendingNav]);

  const reload = useCallback(async () => {
    try {
      const { data } = await api.get<Me>('/v1/auth/me');
      // เครื่องยังอยู่ในโหมดลูกค้า (ลูกค้าพิมพ์ URL อื่น) · พากลับหน้าเซ็นสัญญา ไม่โชว์เมนูพนักงาน
      if (data.customerModeRentalId) {
        clearPageCache();
        router.replace(`/sign/${data.customerModeRentalId}`);
        return;
      }
      // กล่องรอส่งออฟไลน์ผูกกับคนที่เข้าระบบ · ส่งได้เฉพาะรายการของคนนี้
      setOutboxOwner(data.user.id, data.org.id);
      // ข้อมูลที่จำไว้ของหน้าต่าง ๆ ผูกกับคนนี้ · คนอื่นเข้าเครื่องเดียวกัน = ล้าง
      setPageCacheOwner(`${data.user.id}:${data.org.id}:${data.role}:${data.customerModeRentalId ?? ''}`);
      setMe(data);
      setLoadError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      else setLoadError(await pendingSummary());
    }
  }, [pathname, router]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // เน็ตกลับมาระหว่างหน้าเชื่อมต่อไม่ได้ → ลองโหลดเอง
  useEffect(() => {
    if (!loadError) return;
    const retry = () => void reload();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [loadError, reload]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // ล็อกจอ = ปิด session นี้ทันที (ทำใน LockScreen) ปลดล็อกต้องใส่รหัสใหม่ เพราะเครื่องหน้าร้านใช้ร่วมกันหลายคน
  useIdleLock(me?.settings.idleLockMinutes ?? 15, !!me && !locked, () => setLocked(true));
  const bookingOn = useBookingOn(me?.org.id);
  // วัดตำแหน่งแถบขาวใหม่เมื่อเมนูเปลี่ยนจำนวน (เมนู "จอง" โผล่ทีหลัง) ด้วย
  useSlidingIndicator(sideRef, 'a[data-on]', [pathname, !!me, pendingNav, bookingOn]);
  useMainScroll(pathname, !!me);

  if (!me && loadError) {
    return (
      <ShellError
        pending={loadError}
        onRetry={() => {
          setLoadError(null);
          void reload();
        }}
      />
    );
  }
  if (!me) return <ShellSkeleton />;

  const nav = navFor(me.role, { booking: bookingOn });
  const hasSettings = settingsFor(me.role).length > 0;
  const isActive = (href: string) => isActivePath(pathname, href);
  // ไฮไลต์ของเมนูซ้าย = เมนูที่เพิ่งกด (ถ้ามี) ไม่อย่างนั้น = หน้าปัจจุบัน · aria-current ยังบอกหน้าจริงเสมอ
  const railOn = (href: string) => (pendingNav ? pendingNav === href : isActive(href)) || undefined;
  const pickNav = (href: string) => (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    setPendingNav(href);
  };
  // ล็อกจอ/ถามก่อนออก: แอปข้างหลังกด/พิมพ์/ค้นไม่ได้ (ค้นลูกค้าข้างหลังหน้าล็อกไม่ได้)
  const blocked = locked || !!confirmOut;

  async function logout() {
    const p = await pendingSummary();
    if (p.n > 0) return setConfirmOut(p);
    await signOut();
    router.replace('/login');
  }

  return (
    <MeContext.Provider value={{ me, reload, logout: () => void logout() }}>
      <NavProgress />
      <header className={styles.top} inert={blocked}>
        <div className={styles.brand}>
          <span className="sun" aria-hidden="true" />
          <span className={styles.orgName}>{me.org.name}</span>
        </div>
        {/* ค้นหารถ/ลูกค้า · ไม่แสดงตอนยื่นเครื่องให้ลูกค้า (โหมดลูกค้า) */}
        {!me.customerModeRentalId && <GlobalSearch />}
        <span className={styles.spacer} />
        <span className={styles.sync} role="status">
          <span className={styles.dot} data-online={online} />
          <span className={styles.syncText}>{online ? 'ออนไลน์' : 'ออฟไลน์'}</span>
        </span>
        {!me.customerModeRentalId && <ChatButton />}
        {(me.role === 'owner' || me.role === 'manager') && <NotifyBell />}
        <UserMenu me={me} onLock={() => setLocked(true)} onLogout={() => void logout()} />
      </header>
      <div className={styles.body} inert={blocked}>
        <nav ref={sideRef} className={styles.side} aria-label="เมนูหลัก">
          {nav.map((n, i) => (
            <span key={n.href} className={styles.railItem}>
              {i > 0 && n.group !== nav[i - 1]!.group && n.group !== 'shop' && <hr className={styles.railSep} />}
              <Link
                href={n.href}
                className={styles.navLink}
                aria-current={isActive(n.href) ? 'page' : undefined}
                data-on={railOn(n.href)}
                onClick={pickNav(n.href)}
                aria-label={n.label === n.short ? undefined : n.label}
                title={n.label}
              >
                {n.icon}
                <span aria-hidden={n.label === n.short ? undefined : true}>{n.short}</span>
              </Link>
            </span>
          ))}
          {hasSettings && (
            <Link href="/settings" className={`${styles.navLink} ${styles.push}`} aria-current={isActive('/settings') ? 'page' : undefined} data-on={railOn('/settings')} onClick={pickNav('/settings')}>
              {ICONS.gear}
              <span>ตั้งค่า</span>
            </Link>
          )}
        </nav>
        <main className={styles.main}>
          {me.role === 'owner' && !me.customerModeRentalId && <AccountBanners key={me.user.id} initial={me.account} userId={me.user.id} />}
          {/* เปลี่ยนคน (อีกแท็บเข้าระบบเป็นคนอื่น) = หน้าเริ่มใหม่ทั้งหมด · ข้อมูลของคนก่อนที่ค้างใน state ไม่โผล่ใต้เมนูของคนใหม่ */}
          <PageFrame key={`${me.user.id}:${me.org.id}:${me.role}`} path={pathname}>
            {children}
          </PageFrame>
        </main>
      </div>
      {/* หน้าปล่อยเช่า/ถ่ายรูปปล่อยรถมีปุ่มของตัวเองติดล่าง (mock checkout · release) → ซ่อนปุ่มล่างของแอป */}
      <nav className={styles.bottom} data-bottom-nav="" inert={blocked} aria-label="เมนูหลัก (มือถือ)" hidden={pathname.startsWith('/checkout') || pathname.startsWith('/practice') || /^\/rentals\/[^/]+\/release/.test(pathname) || undefined}>
        {BOTTOM_NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`${styles.bottomLink} ${n.primary ? styles.bottomPrimary : ''}`}
            aria-current={isActive(n.href) ? 'page' : undefined}
          >
            <span className={styles.bottomIcon}>{n.icon}</span>
            {n.label}
          </Link>
        ))}
      </nav>
      {confirmOut && (
        <div className={styles.lock} role="dialog" aria-modal="true" aria-labelledby="out-title">
          <div className={`card ${styles.outBox}`}>
            <h2 id="out-title">ยังมีงานที่ยังไม่ได้ส่ง</h2>
            <p>
              ยังมี <b>{confirmOut.n} รายการ</b> ที่ยังไม่ได้ส่งขึ้นระบบ{confirmOut.text ? ` (${confirmOut.text})` : ''} ถ้าออกตอนนี้รายการจะหาย · ออกเลยไหม
            </p>
            <div className={styles.outActions}>
              <button type="button" className="btn" autoFocus onClick={() => setConfirmOut(null)}>
                รอให้ส่งก่อน
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  setConfirmOut(null);
                  await signOut();
                  router.replace('/login');
                }}
              >
                ออกเลย ทิ้งรายการ
              </button>
            </div>
          </div>
        </div>
      )}
      {locked && <LockScreen me={me} onUnlocked={() => { setLocked(false); void reload(); }} />}
    </MeContext.Provider>
  );
}

/** เมนูชื่อผู้ใช้บนแถบบน: ขอความช่วยเหลือ · ล็อกจอ · ออก (mock: เหลือปุ่มบนแถบแค่แจ้งเตือนกับชื่อ) · ปุ่มเปิด/ปิดธรรมดา (disclosure) ใช้ Tab ไล่ได้ */
function UserMenu({ me, onLock, onLogout }: { me: Me; onLock: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        box.current?.querySelector<HTMLElement>('button')?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className={styles.userMenu} ref={box}>
      <button
        type="button"
        className={styles.userBtn}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${me.user.displayName} · ${ROLE_LABEL[me.role]} · เมนูผู้ใช้`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.avatar} aria-hidden="true">{initials(me.user.displayName)}</span>
        <span className={styles.userName} aria-hidden="true">{me.user.displayName}</span>
        <small className={styles.caret} aria-hidden="true">▾</small>
      </button>
      {open && (
        <div className={styles.menu} id={id}>
          <div className={styles.menuHead}>
            <b>{me.user.displayName}</b>
            <span>{ROLE_LABEL[me.role]} · {me.org.name}</span>
          </div>
          <Link href="/help" className={styles.menuItem}>
            {ICONS.help}
            ขอความช่วยเหลือ
          </Link>
          {/* โหมดฝึกปล่อยรถ (ร้านเปิดใช้เอง ส่วนที่ 3) · ทุกบทบาท · ไม่คิดเงิน */}
          <Link href="/practice" className={styles.menuItem} onClick={() => setOpen(false)}>
            {ICONS.practice}
            เปิดโหมดฝึก
          </Link>
          <button
            type="button"
            className={styles.menuItem}
            onClick={() => {
              setOpen(false);
              onLock();
            }}
          >
            {ICONS.lock}
            ล็อกจอ
          </button>
          <button
            type="button"
            className={styles.menuItem}
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            {ICONS.out}
            ออกจากระบบ
          </button>
        </div>
      )}
    </div>
  );
}

function useIdleLock(minutes: number, enabled: boolean, onIdle: () => void) {
  const last = useRef(Date.now());
  const cb = useRef(onIdle);
  cb.current = onIdle;
  useEffect(() => {
    if (!enabled) return;
    // ช่วงที่ไม่ได้แตะนับต่อจากครั้งก่อน แม้ปิดแท็บ/รีโหลด (เปิดมาใหม่หลังเกินเวลา = ล็อกทันที)
    const saved = Number(readLocal(ACTIVITY_KEY) ?? '');
    last.current = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
    if (Date.now() - last.current > minutes * 60_000) cb.current();
    let lastWrite = 0;
    const touch = () => {
      last.current = Date.now();
      if (last.current - lastWrite > 5_000) {
        lastWrite = last.current;
        writeLocal(ACTIVITY_KEY, String(last.current));
      }
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    // capture: การเลื่อนในกล่องเนื้อหา (shell .main เลื่อนเอง) ไม่ bubble ถึง window
    events.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
    const t = setInterval(() => {
      if (Date.now() - last.current > minutes * 60_000) cb.current();
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      clearInterval(t);
    };
  }, [minutes, enabled]);
}

/** ล็อกจอ: ปลดด้วยรหัสของคนเดิม หรือเปลี่ยนผู้ใช้ (mock story 1.01) */
function LockScreen({ me, onUnlocked }: { me: Me; onUnlocked: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.post('/v1/auth/logout').catch(() => undefined);
  }, []);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<LoginResponse>('/v1/auth/login', { identifier: me.user.username, password, orgId: me.org.id });
      if (data.status === 'ok') onUnlocked();
      else router.replace('/login');
    } catch (err) {
      setError(messageFor(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.lock} role="dialog" aria-modal="true" aria-labelledby="lock-title">
      <form className={`card ${styles.lockCard}`} onSubmit={unlock}>
        <span className="avatar" style={{ width: 56, height: 56, fontSize: 18 }}>{initials(me.user.displayName)}</span>
        <h2 id="lock-title">ล็อกอยู่ · {me.user.displayName}</h2>
        <p className="muted">ไม่ได้ใช้งานนาน ใส่รหัสผ่านเพื่อทำงานต่อ</p>
        <label className="field" style={{ width: '100%' }}>
          รหัสผ่าน
          <input className="input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <div className="alert alert-danger" role="alert" style={{ width: '100%' }}>{error}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? <Busy>กำลังตรวจสอบ…</Busy> : 'ปลดล็อก'}</button>
        <button type="button" className="btn btn-block" onClick={() => router.replace('/login')}>เปลี่ยนผู้ใช้</button>
      </form>
    </div>
  );
}

/**
 * กรอบหน้าเดียวกันทุกหน้า (กว้างสูงสุด 1280 จัดกลาง) + ท่าเปลี่ยนหมวด
 * key = ส่วนแรกของ path (หมวด) เท่านั้น: /rentals/a → /rentals/b ไม่สร้างใหม่ (รายการซ้าย ตำแหน่งเลื่อน คำค้นหาอยู่ครบ)
 * /rentals → /bills = หมวดใหม่ จางเข้า 160ms · ไม่ไล่แถว
 */
export function PageFrame({ path, children }: { path: string; children: ReactNode }) {
  const section = path.split('/')[1] ?? '';
  return (
    // หน้าถ่ายรูปปล่อยรถเป็นกล่องเต็มจอ (position: fixed) · ไม่ใส่ animation เข้าหน้า
    <div key={section} className={/^\/rentals\/[^/]+\/release/.test(path) ? 'page-frame page-frame-static' : 'page-frame page-enter'}>
      {children}
    </div>
  );
}

/** เปิดแอปแล้วติดต่อระบบไม่ได้ · บอกว่ารายการรอส่งยังอยู่ในเครื่อง ไม่ต้องทำซ้ำ */
function ShellError({ pending, onRetry }: { pending: { n: number; text: string }; onRetry: () => void }) {
  return (
    <div className={styles.loading} style={{ alignItems: 'flex-start', padding: '72px 16px' }}>
      <section className="card" role="alert" style={{ maxWidth: 440, width: '100%', margin: '0 auto' }}>
        <div className="card-head">
          <h2>เชื่อมต่อระบบไม่ได้</h2>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p className="muted" style={{ fontSize: 14 }}>เน็ตของเครื่องนี้อาจหลุด หรือระบบไม่ตอบชั่วคราว · ลองใหม่อีกครั้ง</p>
          <p style={{ fontSize: 14 }}>
            {pending.n > 0 ? `รายการที่ทำไว้ในเครื่องยังอยู่ · รอส่ง ${pending.n} รายการ (${pending.text}) · จะส่งเองเมื่อเชื่อมต่อได้ อย่าทำซ้ำ` : 'ไม่มีรายการค้างส่งในเครื่องนี้'}
          </p>
          <button type="button" className="btn btn-primary btn-block" onClick={onRetry}>
            ลองใหม่
          </button>
        </div>
      </section>
    </div>
  );
}

/** เปิดแอปครั้งแรก (ยังไม่รู้ว่าใครเข้า): โลโก้โยกเบา ๆ + "กำลังเปิดร้าน…" (mock brand · โหลดแบบ 1) · เร็วกว่า 0.3 วินาทีไม่ต้องเห็น */
function ShellSkeleton() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className={styles.loading} role="status" aria-busy="true" aria-label="กำลังเปิดร้าน">
      {show && (
        <div className={styles.boot}>
          <span className="sun boot-logo" aria-hidden="true" style={{ width: 76, height: 76 }} />
          <b>ร้านเช่า</b>
          <span className="muted">กำลังเปิดร้าน…</span>
        </div>
      )}
    </div>
  );
}

/**
 * กล่องเนื้อหาเลื่อนเอง (แบบผสม · มุมโค้งไม่เลื่อนหาย) แทนการเลื่อนทั้งหน้า จึงต้องทำเองสองเรื่องที่เบราว์เซอร์เคยทำให้:
 * - เปลี่ยนหมวด (ส่วนแรกของ path) = กลับบนสุด (Next เลื่อนแค่ให้หัวหน้าโผล่ ทับแถบแจ้งบัญชีด้านบน)
 * - ย้อนกลับ/ไปหน้า = คืนตำแหน่งเลื่อนเดิมของหน้านั้น (จำไว้ในแท็บนี้)
 * effect ของ Shell ทำงานหลังของหน้าลูก จึงทับการเลื่อนของ Next ได้
 */
function useMainScroll(pathname: string, ready: boolean) {
  const popNav = useRef(false);
  const lastSection = useRef<string | null>(null);
  useEffect(() => {
    const onPop = () => {
      popNav.current = true;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    const main = document.querySelector('main');
    if (!ready || !main) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        try {
          sessionStorage.setItem(`main-scroll:${window.location.pathname}`, String(Math.round(main.scrollTop)));
        } catch {
          /* โหมดส่วนตัว/พื้นที่เต็ม: ไม่จำก็ได้ */
        }
      }, 120);
    };
    main.addEventListener('scroll', save, { passive: true });
    return () => {
      clearTimeout(t);
      main.removeEventListener('scroll', save);
    };
  }, [ready]);
  useLayoutEffect(() => {
    const main = document.querySelector('main');
    if (!ready || !main) return;
    const section = pathname.split('/')[1] ?? '';
    const sectionChanged = lastSection.current !== null && lastSection.current !== section;
    lastSection.current = section;
    if (popNav.current) {
      popNav.current = false;
      let saved = 0;
      try {
        saved = Number(sessionStorage.getItem(`main-scroll:${pathname}`)) || 0;
      } catch {
        saved = 0;
      }
      if (!saved) {
        if (sectionChanged) main.scrollTop = 0;
        return;
      }
      // ข้อมูลอาจยังโหลดไม่ครบ (หน้ายังสั้น) · ลองคืนซ้ำทุกเฟรมราว 1 วินาที
      let tries = 0;
      const restore = () => {
        main.scrollTop = saved;
        if (Math.abs(main.scrollTop - saved) > 2 && ++tries < 60) requestAnimationFrame(restore);
      };
      requestAnimationFrame(restore);
      return;
    }
    if (sectionChanged) main.scrollTop = 0;
  }, [pathname, ready]);
}
