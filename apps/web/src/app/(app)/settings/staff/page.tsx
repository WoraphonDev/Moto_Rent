'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Fold } from '@/components/fold';
import { initials, useMe } from '@/components/shell';
import { TwoFactorCard, useTotpPrompt, type TwoFactorStatus } from '@/components/totp';
import { getCached, PageHeader, pageCacheOwner, putCached, useReady } from '@/components/ui';
import { PageSkeleton } from '@/components/motion';
import { api, ApiError, type Device, type Member, type PendingInvitation } from '@/lib/api';
import { dateTimeOf, messageFor, ROLE_LABEL } from '@/lib/messages';
import { normalizePhone, phoneProblem, usernameProblem } from '@/lib/signup';
import Link from 'next/link';
import type { StaffPractice } from '@/lib/practice';
import styles from './staff.module.css';
import { Busy } from '@/components/busy';

interface InviteLink {
  title: string;
  url: string;
  phone?: string;
  expiresAt: string;
}

/** พนักงานและเครื่อง (mock 2.05 / 2.W6) */
export default function StaffPage() {
  const { me } = useMe();
  // ด่านบทบาท: พนักงานเปิด URL ตรง ๆ ไม่ต้องยิง API ที่ได้ 403 วนทุก 10 วินาที (FIX-SET-06a)
  if (me.role === 'staff') return <StaffOnlyNotice name={me.user.displayName} />;
  return <StaffAdmin />;
}

function StaffOnlyNotice({ name }: { name: string }) {
  return (
    <section className="card" role="alert" style={{ maxWidth: 520 }}>
      <div className="card-head">
        <h2>หน้านี้สำหรับเจ้าของและผู้จัดการ</h2>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ fontSize: 14 }}>บัญชีของคุณ ({name} · {ROLE_LABEL.staff}) ดูพนักงานและเครื่องไม่ได้ · ถ้าลืมรหัสหรือเปลี่ยนเครื่อง ให้ขอเจ้าของร้าน</p>
        <Link className="btn" href="/" style={{ alignSelf: 'flex-start' }}>
          กลับหน้าหลัก
        </Link>
      </div>
    </section>
  );
}

function StaffAdmin() {
  const { me } = useMe();
  const isOwner = me.role === 'owner';
  // จำข้อมูลล่าสุดไว้ · กลับมาหน้านี้เห็นทันที · ครั้งแรกรอครบแล้วแสดงทั้งหน้าในครั้งเดียว (ไม่ให้การ์ด 2 ชั้น/เครื่องรออนุมัติโผล่ดันตาราง)
  type Snap = { members: Member[]; invites: PendingInvitation[]; devices: Device[]; twoFactor: TwoFactorStatus | null };
  const [first] = useState(() => getCached<Snap>('staff'));
  const [members, setMembers] = useState<Member[]>(first?.members ?? []);
  const [invites, setInvites] = useState<PendingInvitation[]>(first?.invites ?? []);
  const [devices, setDevices] = useState<Device[]>(first?.devices ?? []);
  // โหมดฝึกปล่อยรถ: ใครฝึกถึงไหน (ไม่บังคับ · ดูอย่างเดียว) · โหลดไม่ได้ = คอลัมน์ว่าง ไม่บังหน้า
  const [practice, setPractice] = useState<Map<string, StaffPractice> | null>(null);
  const [twoFactor] = useState<TwoFactorStatus | null>(first?.twoFactor ?? null);
  const [loaded, setLoaded] = useState(!!first);
  const [tfDone, setTfDone] = useState(!!first || !isOwner);
  const [link, setLink] = useState<InviteLink | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'danger' | 'warn'; text: string } | null>(null);
  // งานสำคัญถามรหัส 6 หลัก (ถ้ายังไม่ได้ยืนยันใน 15 นาที)
  const { guard, dialog } = useTotpPrompt();

  // โหลดแยกกัน: อันหนึ่งล้ม อีกอันยังแสดงข้อมูลล่าสุด (FIX-SET-06b)
  const [loadError, setLoadError] = useState<{ members: string | null; devices: string | null }>({ members: null, devices: null });
  const load = useCallback(async () => {
    const owner = pageCacheOwner();
    const [m, d, pr] = await Promise.allSettled([
      api.get<{ members: Member[]; pendingInvitations: PendingInvitation[] }>('/v1/members'),
      api.get<Device[]>('/v1/devices'),
      api.get<{ members: StaffPractice[] }>('/v1/practice/staff'),
    ]);
    if (pr.status === 'fulfilled' && Array.isArray(pr.value.data?.members)) setPractice(new Map(pr.value.data.members.map((x) => [x.userId, x])));
    if (m.status === 'fulfilled') {
      setMembers(m.value.data.members);
      setInvites(m.value.data.pendingInvitations);
    }
    if (d.status === 'fulfilled') setDevices(d.value.data);
    if (m.status === 'fulfilled' && d.status === 'fulfilled') putCached('staff', { members: m.value.data.members, invites: m.value.data.pendingInvitations, devices: d.value.data, twoFactor: getCached<TwoFactorStatus>('2fa') }, owner);
    setLoadError({ members: m.status === 'rejected' ? messageFor(m.reason) : null, devices: d.status === 'rejected' ? messageFor(d.reason) : null });
    setLoaded(true);
  }, [isOwner]);

  useEffect(() => {
    void load();
    // เครื่องที่ขออนุมัติเข้ามาใหม่จะโผล่เองโดยไม่ต้องรีเฟรช
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function run(action: () => Promise<unknown>, ok: string) {
    setNotice(null);
    try {
      await action();
      setNotice({ kind: 'ok', text: ok });
      await load();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  const pending = devices.filter((d) => d.status === 'pending');
  const others = devices.filter((d) => d.status !== 'pending');
  const active = members.filter((m) => m.status === 'active').length;
  // รอรายชื่อ + เครื่อง + สถานะ 2 ชั้น (ไม่เกิน 0.8 วิ) แล้วแสดงทั้งหน้าในครั้งเดียว
  const pageReady = useReady(loaded && tfDone);


  // ระหว่างรอ: หน้าจริง mount อยู่แต่ซ่อน (การ์ด 2 ชั้นโหลดสถานะครั้งเดียว) · พร้อมแล้วแสดงทั้งหน้าในครั้งเดียว
  return (
    <>
    {!pageReady && <PageSkeleton />}
    <div className={styles.page} hidden={!pageReady}>
      <PageHeader
        kicker={`ตั้งค่า · ${isOwner ? 'เจ้าของเท่านั้นที่แก้ได้' : 'ดูได้อย่างเดียว'}`}
        title="พนักงานและเครื่อง"
        actions={<span className="badge badge-neutral">ใช้งาน {active} · ไม่จำกัดจำนวน</span>}
      />

      {notice && (
        <div className={`alert alert-${notice.kind}`} role={notice.kind === 'danger' ? 'alert' : 'status'}>
          {notice.text}
        </div>
      )}

      {(loadError.members || loadError.devices) && (
        <div className="alert alert-warn" role="alert" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 200 }}>
            {loadError.members && loadError.devices
              ? `โหลดรายชื่อพนักงานและรายการเครื่องไม่สำเร็จ · ${loadError.devices}`
              : loadError.devices
                ? 'โหลดรายการเครื่องไม่สำเร็จ · รายชื่อพนักงานด้านล่างยังเป็นข้อมูลล่าสุด'
                : 'โหลดรายชื่อพนักงานไม่สำเร็จ · รายการเครื่องด้านล่างยังเป็นข้อมูลล่าสุด'}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => void load()}>
            ลองใหม่
          </button>
        </div>
      )}

      {/* การ์ดโหลดสถานะ 2 ชั้นเองครั้งเดียว (ไม่ยิงซ้ำ) · โหลดเสร็จแล้วบอกหน้า = รอครบก่อนแสดงทั้งหน้า */}
      {isOwner && <TwoFactorCard guard={guard} initial={twoFactor} onSettled={() => setTfDone(true)} />}
      {dialog}

      {pending.length > 0 && (
        // นุ่ม v2: การ์ดขาว (เดิมการ์ดฟ้าทึบทั้งกล่อง) · ปุ่มอนุมัติเป็นจุดเด่น
        <section className="card" aria-label="เครื่องรออนุมัติ">
          <div className="card-head">
            <h2>เครื่องรออนุมัติ</h2>
            <span className="badge badge-warn">{pending.length} เครื่อง</span>
          </div>
          <div className={styles.approveList}>
          {pending.map((d) => (
            <ApproveDevice
              key={d.id}
              device={d}
              canApprove={isOwner}
              onLocked={(text) => {
                // คำขอถูกยกเลิก → การ์ดหายจากรายการ · ข้อความย้ายมาเป็นแถบบนหน้า
                setNotice({ kind: 'warn', text });
                void load();
              }}
              onApprove={async (code) => {
                // error ของรหัสแสดงที่การ์ดเครื่อง (จำนวนครั้งที่เหลือ) · โยนต่อให้การ์ดจัดการ
                await guard(() => api.post(`/v1/devices/${d.id}/approve`, { code }));
                setNotice({ kind: 'ok', text: `อนุมัติ ${d.name} แล้ว` });
                await load();
              }}
            />
          ))}
          </div>
        </section>
      )}

      <div className="split">
        <div className="split-main">
        <section className="card" style={{ minWidth: 0 }}>
          <div className="card-head">
            <h2>บัญชีพนักงาน</h2>
          </div>
          <div className="scroll-x">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th scope="col">ชื่อ</th>
                  <th scope="col">ชื่อผู้ใช้</th>
                  <th scope="col">สิทธิ์</th>
                  <th scope="col">สถานะ</th>
                  <th scope="col">ฝึกปล่อยรถ</th>
                  {isOwner && <th scope="col"><span className="sr-only">จัดการ</span></th>}
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId} className={m.status === 'closed' ? styles.closed : undefined}>
                    <td>
                      <span className={styles.person}>
                        <span className="avatar">{initials(m.displayName)}</span>
                        <b>{m.displayName}</b>
                      </span>
                    </td>
                    <td className="muted" data-label="ชื่อผู้ใช้">{m.username}</td>
                    <td data-label="สิทธิ์">
                      <span className={m.role === 'owner' ? 'badge badge-owner' : 'badge badge-neutral'}>{ROLE_LABEL[m.role]}</span>
                    </td>
                    <td data-label="สถานะ">
                      {m.status === 'active' ? (
                        <span className="badge badge-ok">ใช้งาน</span>
                      ) : (
                        <span className="badge badge-neutral">ปิดแล้ว {m.closedAt ? dateTimeOf(m.closedAt) : ''}</span>
                      )}
                    </td>
                    <td data-label="ฝึกปล่อยรถ">
                      <PracticeBadge role={m.role} p={practice?.get(m.userId)} loaded={!!practice} />
                    </td>
                    {isOwner && (
                      <td>
                        {m.status === 'active' && m.userId !== me.user.id && (
                          <span className={styles.actions}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                run(async () => {
                                  const { data } = await guard(() => api.post<{ url: string; expiresAt: string }>(`/v1/members/${m.userId}/reset-link`));
                                  setLink({ title: `ลิงก์ตั้งรหัสใหม่ของ ${m.displayName}`, url: data.url, expiresAt: data.expiresAt });
                                }, 'สร้างลิงก์ตั้งรหัสใหม่แล้ว')
                              }
                            >
                              ลิงก์ตั้งรหัสใหม่
                            </button>
                            <ConfirmButton
                              label="ออกจากทุกเครื่อง"
                              onConfirm={() => run(() => api.post(`/v1/members/${m.userId}/sign-out-everywhere`), `${m.displayName} ออกจากระบบทุกเครื่องแล้ว`)}
                            />
                            <ConfirmButton
                              label="ปิดบัญชี"
                              danger
                              onConfirm={() => run(() => api.post(`/v1/members/${m.userId}/close`), `ปิดบัญชี ${m.displayName} แล้ว · ประวัติงานยังอยู่ครบ`)}
                            />
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {invites.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <span className={styles.person}>
                        <span className="avatar" style={{ background: 'var(--info-soft)', color: 'var(--info-text)' }}>{initials(i.displayName)}</span>
                        <b>{i.displayName}</b>
                      </span>
                    </td>
                    <td className="muted" data-label="ชื่อผู้ใช้">{i.username}</td>
                    <td data-label="สิทธิ์">
                      <span className="badge badge-neutral">{ROLE_LABEL[i.role]}</span>
                    </td>
                    <td data-label="สถานะ">
                      <span className="badge badge-info">{i.kind === 'reset' ? 'รอตั้งรหัสใหม่' : 'รอตั้งรหัส'} · ถึง {dateTimeOf(i.expiresAt)}</span>
                    </td>
                    <td data-label="ฝึกปล่อยรถ" className="muted">
                      –
                    </td>
                    {isOwner && (
                      <td>
                        <ConfirmButton label="ยกเลิกลิงก์" danger onConfirm={() => run(() => api.post(`/v1/invitations/${i.id}/revoke`), 'ยกเลิกลิงก์แล้ว')} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 12, padding: '10px 16px' }}>
            ลบบัญชีไม่ได้ ทำได้แค่ปิด เพื่อให้บิลและประวัติเดิมยังบอกได้ว่าใครทำ
            <br />
            พนักงานฝึกปล่อยรถเองได้จากเมนูผู้ใช้ › เปิดโหมดฝึก (ไม่บังคับ ไม่คิดเงิน) · ดูว่าพนักงานเห็นอะไร: <Link href="/practice">เปิดโหมดฝึก</Link>
          </p>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>เครื่องที่อนุญาต</h2>
            <span className="muted" style={{ fontSize: 13 }}>เข้าระบบได้เฉพาะเครื่องในรายการนี้</span>
          </div>
          <div className="scroll-x">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th scope="col">เครื่อง</th>
                  <th scope="col">ขอโดย</th>
                  <th scope="col">อนุมัติเมื่อ</th>
                  <th scope="col">สถานะ</th>
                  {isOwner && <th scope="col"><span className="sr-only">จัดการ</span></th>}
                </tr>
              </thead>
              <tbody>
                {others.map((d) => (
                  <tr key={d.id} className={d.status === 'revoked' ? styles.closed : undefined}>
                    <td>
                      <b>{d.name}</b>
                      {d.id === me.deviceId && <span className="badge badge-info" style={{ marginLeft: 8 }}>เครื่องนี้</span>}
                    </td>
                    <td data-label="ขอโดย">{d.requestedBy}</td>
                    <td data-label="อนุมัติเมื่อ">{d.approvedAt ? dateTimeOf(d.approvedAt) : '—'}</td>
                    <td data-label="สถานะ">{d.status === 'approved' ? <span className="badge badge-ok">อนุญาต</span> : <span className="badge badge-danger">ตัดสิทธิ์แล้ว</span>}</td>
                    {isOwner && (
                      <td>
                        {d.status === 'approved' && d.id !== me.deviceId && (
                          <ConfirmButton
                            label="ตัดสิทธิ์"
                            danger
                            onConfirm={() => run(() => api.post(`/v1/devices/${d.id}/revoke`), `ตัดสิทธิ์ ${d.name} แล้ว · เครื่องนั้นออกจากระบบทันที`)}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        </div>

        <aside className="split-side">
          {link && <LinkCard link={link} onClose={() => setLink(null)} />}
          {/* ฟอร์มเชิญเป็นแถวเดียว กดแล้วเปิด popup · สร้างลิงก์แล้วปิดเอง ลิงก์ขึ้นการ์ดด้านบน */}
          {isOwner && (
            <Fold title="+ เพิ่มพนักงาน" summary="สร้างลิงก์เชิญ · พนักงานตั้งรหัสผ่านเอง">
              {(close) => (
                <InviteForm guard={guard}
                  onCreated={(l) => {
                    setLink(l);
                    void load();
                    close();
                  }}
                />
              )}
            </Fold>
          )}
        </aside>
      </div>
    </div>
    </>
  );
}

function ApproveDevice({ device, canApprove, onApprove, onLocked }: { device: Device; canApprove: boolean; onApprove: (code: string) => Promise<void>; onLocked: (text: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errId = `code-${device.id}-err`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onApprove(code);
      setCode('');
    } catch (err) {
      // เดาผิดได้จำกัด (FIX-SET-06e): บอกครั้งที่เหลือ · ครบแล้วคำขอถูกยกเลิก เครื่องนั้นต้องเข้าสู่ระบบใหม่
      if (err instanceof ApiError && err.code === 'approval_code_mismatch' && typeof err.data.remainingAttempts === 'number') {
        setError(`รหัสไม่ตรงกับเครื่องนี้ เหลือ ${err.data.remainingAttempts} ครั้ง · ครบแล้ว${device.requestedBy}ต้องขอรหัสใหม่จากหน้าเข้าระบบ`);
      } else if (err instanceof ApiError && err.code === 'approval_attempts_exceeded') {
        onLocked(`${device.name}: ใส่ผิดเกินกำหนด · คำขอนี้ถูกยกเลิก ให้${device.requestedBy}กด “เข้าสู่ระบบ” ใหม่เพื่อได้รหัสใหม่ · บันทึกในประวัติแล้ว`);
      } else {
        setError(messageFor(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.approve} onSubmit={(e) => void submit(e)}>
      <div style={{ minWidth: 0 }}>
        <h3 className={styles.approveName}>{device.name}</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          ขอโดย {device.requestedBy} · {dateTimeOf(device.createdAt)}
        </span>
      </div>
      {canApprove ? (
        <span className={styles.approveRow}>
          <label className="sr-only" htmlFor={`code-${device.id}`}>รหัสเครื่อง 4 ตัวที่แสดงบน {device.name}</label>
          <input
            id={`code-${device.id}`}
            className={`input ${styles.codeInput}`}
            placeholder="รหัส 4 ตัว"
            maxLength={4}
            autoCapitalize="characters"
            value={code}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errId : undefined}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button className="btn btn-primary" disabled={code.length !== 4 || busy}>
            อนุมัติ
          </button>
        </span>
      ) : (
        <span className="badge badge-neutral">รอเจ้าของร้านอนุมัติ</span>
      )}
      {error && (
        <span id={errId} role="alert" className="field-error" style={{ flexBasis: '100%', fontSize: 13 }}>
          {error}
        </span>
      )}
    </form>
  );
}

function InviteForm({ onCreated, guard }: { onCreated: (l: InviteLink) => void; guard: <T>(fn: () => Promise<T>) => Promise<T> }) {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'staff' | 'manager'>('staff');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // กฎเดียวกับ server/หน้าสมัคร · แจ้งตรงช่อง (FIX-SET-06c)
  const [fieldErr, setFieldErr] = useState<{ username?: string; phone?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fe = { username: usernameProblem(username) ?? undefined, phone: phoneProblem(phone) ?? undefined };
    setFieldErr(fe);
    if (fe.username || fe.phone) {
      document.getElementById(fe.username ? 'invite-username' : 'invite-phone')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const cleanPhone = normalizePhone(phone);
      const { data } = await guard(() =>
        api.post<{ url: string; expiresAt: string }>('/v1/invitations', {
          displayName: displayName.trim(),
          username: username.trim(),
          role,
          ...(cleanPhone ? { phone: cleanPhone } : {}),
        }),
      );
      onCreated({ title: `ลิงก์เชิญ ${displayName.trim()}`, url: data.url, expiresAt: data.expiresAt, phone: cleanPhone || undefined });
      setDisplayName('');
      setUsername('');
      setPhone('');
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.invite} onSubmit={submit}>
      <div className={styles.twoCol}>
        <label className="field">
          ชื่อเล่น
          <input className="input" required maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label className="field">
          ชื่อผู้ใช้
          <input
            id="invite-username"
            className="input"
            required
            autoCapitalize="none"
            value={username}
            aria-invalid={fieldErr.username ? true : undefined}
            aria-describedby={fieldErr.username ? 'invite-username-err' : undefined}
            onChange={(e) => {
              setUsername(e.target.value);
              setFieldErr((f) => ({ ...f, username: undefined }));
            }}
          />
          {fieldErr.username && (
            <small id="invite-username-err" className="field-error">
              {fieldErr.username}
            </small>
          )}
        </label>
      </div>
      <label className="field">
        WhatsApp / เบอร์โทร <span className="muted" style={{ fontWeight: 'var(--w-body)' }}>(ไม่บังคับ)</span>
        <input
          id="invite-phone"
          className="input"
          inputMode="tel"
          placeholder="+66812345678"
          value={phone}
          aria-invalid={fieldErr.phone ? true : undefined}
          aria-describedby={fieldErr.phone ? 'invite-phone-err' : undefined}
          onChange={(e) => {
            setPhone(e.target.value);
            setFieldErr((f) => ({ ...f, phone: undefined }));
          }}
        />
        {fieldErr.phone && (
          <small id="invite-phone-err" className="field-error">
            {fieldErr.phone}
          </small>
        )}
      </label>
      <fieldset className={styles.roles}>
        <legend className="sr-only">สิทธิ์</legend>
        {(['staff', 'manager'] as const).map((r) => (
          <label key={r} className={styles.roleOption} data-on={role === r}>
            <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} />
            {ROLE_LABEL[r]}
          </label>
        ))}
      </fieldset>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? <Busy>กำลังสร้าง…</Busy> : 'สร้างลิงก์เชิญ'}</button>
      <span className="muted" style={{ fontSize: 12 }}>ลิงก์ใช้ได้ครั้งเดียว หมดอายุ 24 ชม. · พนักงานตั้งรหัสเอง</span>
    </form>
  );
}

function LinkCard({ link, onClose }: { link: InviteLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `${link.title}\nเปิดลิงก์นี้เพื่อตั้งรหัสผ่าน (ใช้ได้ครั้งเดียว หมดอายุ ${dateTimeOf(link.expiresAt)})\n${link.url}`;
  const wa = `https://wa.me/${(link.phone ?? '').replace(/^\+/, '')}?text=${encodeURIComponent(text)}`;
  return (
    <section className="card" style={{ borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' }} aria-live="polite">
      <div className="card-head">
        <h2>{link.title}</h2>
        <button type="button" className="btn btn-sm" onClick={onClose}>ปิด</button>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <code className={styles.url}>{link.url}</code>
        <span className="muted" style={{ fontSize: 12 }}>ลิงก์นี้แสดงครั้งเดียว ปิดแล้วต้องสร้างใหม่</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a className="btn btn-primary" href={wa} target="_blank" rel="noreferrer">ส่งทาง WhatsApp</a>
          <button
            type="button"
            className="btn"
            onClick={() =>
              navigator.clipboard
                .writeText(link.url)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }
          >
            {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
          </button>
        </div>
      </div>
    </section>
  );
}

/** กดครั้งแรกถาม กดครั้งที่สองทำจริง · กันกดพลาดโดยไม่ต้องมีหน้าต่างเด้ง */
function ConfirmButton({ label, danger, onConfirm }: { label: string; danger?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      className={`btn btn-sm${danger ? ' btn-danger' : ''}`}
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

/** คอลัมน์ "ฝึกปล่อยรถ" (ร้านเปิดใช้เอง ส่วนที่ 3) · เจ้าของไม่ต้องฝึก */
function PracticeBadge({ role, p, loaded }: { role: Member['role']; p: StaffPractice | undefined; loaded: boolean }) {
  if (role === 'owner') return <span className="badge badge-neutral">ไม่ต้องฝึก</span>;
  if (!loaded) return <span className="muted">–</span>;
  if (p?.complete && p.completedAt) return <span className="badge badge-ok">ฝึกครบ {dateTimeOf(p.completedAt)}</span>;
  if (p?.done.length) return <span className="badge badge-warn">ฝึกถึงขั้น {p.done.length}/5</span>;
  return <span className="badge badge-neutral">ยังไม่เริ่ม</span>;
}
