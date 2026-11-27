'use client';

import Link from 'next/link';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useOpsFail, useOpsLoad, useOpsMe } from '@/components/ops-me';
import { ConfirmButton, LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { hasOpsRole, OPS_ROLE_LABEL, OPS_ROLES, thaiDateTime, type OperatorRole, type OpsInvitation, type OpsTeamRow } from '@/lib/api-ops';
import { OpsHead } from '@/components/ops-ui';
import styles from '../../ops.module.css';
import { Busy } from '@/components/busy';

type Dialog = { kind: 'invite' } | { kind: 'link'; url: string; username: string } | { kind: 'roles'; op: OpsTeamRow } | { kind: 'disable'; op: OpsTeamRow } | null;

/** PLT-12 · ทีมงานและสิทธิ์ (ผู้ดูแลเท่านั้น) */
export default function OpsTeamPage() {
  const me = useOpsMe();
  if (!hasOpsRole(me, 'admin')) {
    return (
      <>
        <OpsHead title="ทีมงาน" />
        <div className="card card-body">
          <b>หน้านี้สำหรับผู้ดูแลแพลตฟอร์ม</b>
          <p className="muted" style={{ margin: '4px 0 8px' }}>
            บัญชีของคุณ ({me.operator.displayName} · {me.operator.roles.map((r) => OPS_ROLE_LABEL[r]).join(', ')}) ดูได้เฉพาะประวัติการกระทำของตัวเอง
          </p>
          <Link href="/ops/audit" className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
            ดูประวัติของฉัน
          </Link>
        </div>
      </>
    );
  }
  return <TeamAdmin />;
}

function TeamAdmin() {
  const me = useOpsMe();
  const { data, error, reload } = useOpsLoad(() => api.get<{ rows: OpsTeamRow[]; invitations: OpsInvitation[] }>('/v1/ops/team').then((r) => r.data));
  const [dialog, setDialog] = useState<Dialog>(null);
  const activeAdmins = data?.rows.filter((o) => !o.disabled && o.roles.includes('admin')).length ?? 0;

  return (
    <>
      <OpsHead
        title="ทีมงาน"
        sub={data ? `${data.rows.filter((o) => !o.disabled).length} คนใช้งานอยู่ · ทุกบัญชีต้องเปิด 2 ชั้นก่อนใช้งาน` : undefined}
        actions={
          <button className="btn btn-primary" onClick={() => setDialog({ kind: 'invite' })}>
            + เชิญทีมงาน
          </button>
        }
      />
      {error && <LoadFailed what="ทีมงาน" error={error} onRetry={reload} />}
      {!data && !error && <div className="skeleton" style={{ height: 160 }} />}
      {data && (
        <div className="card scroll-x">
          <table className="table table-stack">
            <thead>
              <tr>
                <th>ชื่อ</th>
                <th>บทบาท</th>
                <th>2 ชั้น</th>
                <th>เข้าล่าสุด</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((o) => {
                const lastAdmin = !o.disabled && o.roles.includes('admin') && activeAdmins <= 1;
                return (
                  <tr key={o.id} style={o.disabled ? { background: 'var(--sunk)' } : undefined}>
                    <td data-label="ชื่อ">
                      <span>
                        <b>{o.displayName}</b>
                        <span className={styles.mono} style={{ display: 'block' }}>
                          {o.username}
                        </span>
                      </span>
                    </td>
                    <td data-label="บทบาท">
                      <span className={styles.chips}>
                        {o.roles.map((r) => (
                          <span key={r} className="badge badge-info">
                            {OPS_ROLE_LABEL[r]}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td data-label="2 ชั้น">
                      <span className={`badge ${o.totp ? 'badge-ok' : 'badge-warn'}`}>{o.totp ? 'เปิด' : 'ยังไม่ตั้ง'}</span>
                    </td>
                    <td data-label="เข้าล่าสุด">{o.disabled ? <span className="badge badge-neutral">ปิดบัญชีแล้ว</span> : thaiDateTime(o.lastLoginAt)}</td>
                    <td data-label="จัดการ">
                      {o.disabled ? (
                        '–'
                      ) : (
                        <span className={styles.actions}>
                          <button className="btn btn-sm" onClick={() => setDialog({ kind: 'roles', op: o })}>
                            แก้บทบาท
                          </button>
                          {o.id === me.operator.id ? (
                            <span className={styles.note}>บัญชีของคุณ</span>
                          ) : lastAdmin ? (
                            <span className={styles.note}>ปิดคนสุดท้ายไม่ได้</span>
                          ) : (
                            <button className="btn btn-sm btn-danger" onClick={() => setDialog({ kind: 'disable', op: o })}>
                              ปิดบัญชี
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.invitations.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2 style={{ fontSize: 15 }}>ลิงก์เชิญที่ยังไม่ถูกใช้</h2>
          </div>
          <div className="card-body" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {data.invitations.map((i) => (
              <InviteRow key={i.id} inv={i} onDone={reload} />
            ))}
          </div>
        </section>
      )}

      <section className="card card-body">
        <h2 style={{ fontSize: 15 }}>กฎแยกอำนาจ</h2>
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li>ปรับยอดกับยืนยันเงินของบิลเดียวกัน ต้องคนละคน</li>
          <li>ทุกบัญชีต้องเปิด 2 ชั้นก่อนใช้งาน · ใส่รหัส 6 หลักทุกครั้งที่เข้า</li>
          <li>ไม่มีบทบาทใดเห็นลูกค้า สัญญา บิลค่าเช่า หรือพาสปอร์ตของร้าน</li>
          <li>ไม่มีปุ่มเข้าระบบแทนผู้ใช้ร้าน และไม่มีปุ่มระงับร้าน</li>
          <li>เจ้าของร้านกู้บัญชีเองทางอีเมล · ทีมงานไม่อนุมัติหรือออกลิงก์กู้แทน</li>
        </ul>
      </section>

      {dialog?.kind === 'invite' && (
        <InviteDialog
          onClose={() => setDialog(null)}
          onCreated={(url, username) => {
            setDialog({ kind: 'link', url, username });
            void reload();
          }}
        />
      )}
      {dialog?.kind === 'link' && <LinkDialog url={dialog.url} username={dialog.username} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'roles' && (
        <RolesDialog
          op={dialog.op}
          lastAdmin={dialog.op.roles.includes('admin') && activeAdmins <= 1}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void reload();
          }}
        />
      )}
      {dialog?.kind === 'disable' && (
        <DisableDialog
          op={dialog.op}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void reload();
          }}
        />
      )}
    </>
  );
}

function InviteRow({ inv, onDone }: { inv: OpsInvitation; onDone: () => void }) {
  const fail = useOpsFail();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0' }}>
      <span style={{ flex: 1, minWidth: 200 }}>
        {inv.displayName} <span className={styles.mono}>{inv.username}</span> · {inv.roles.map((r) => OPS_ROLE_LABEL[r]).join(', ')} · หมด {thaiDateTime(inv.expiresAt)}
      </span>
      {/* เดิมกดแล้วยกเลิกทันที · ตอนนี้ถามยืนยันก่อน (ลิงก์ที่ยกเลิกแล้วเอาคืนไม่ได้) */}
      <ConfirmButton
        label="ยกเลิกลิงก์"
        danger
        className="btn btn-sm"
        onConfirm={async () => {
          if (busy) return;
          setBusy(true);
          try {
            await api.post(`/v1/ops/team/invitations/${inv.id}/revoke`);
            onDone();
          } catch (e) {
            setErr(fail(e));
          } finally {
            setBusy(false);
          }
        }}
      />
      {err && <span className="field-error">{err}</span>}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h2 style={{ fontSize: 17 }}>{title}</h2>
          <button className="icon-btn" aria-label="ปิด" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

function RoleChecks({ value, onChange }: { value: OperatorRole[]; onChange: (v: OperatorRole[]) => void }) {
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>บทบาท (เลือกได้หลายอย่าง)</legend>
      {OPS_ROLES.map((r) => (
        <label key={r} className="check">
          <input type="checkbox" checked={value.includes(r)} onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))} />
          {OPS_ROLE_LABEL[r]}
        </label>
      ))}
    </fieldset>
  );
}

const USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/;

function InviteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (url: string, username: string) => void }) {
  const fail = useOpsFail();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roles, setRoles] = useState<OperatorRole[]>(['support']);
  const [errors, setErrors] = useState<{ username?: string; displayName?: string; roles?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!USERNAME_RE.test(username.trim())) next.username = 'ชื่อผู้ใช้ 3–32 ตัว ใช้ a-z 0-9 . _ - ขึ้นต้นด้วยตัวอักษรหรือตัวเลข';
    if (!displayName.trim()) next.displayName = 'ใส่ชื่อที่แสดง';
    if (!roles.length) next.roles = 'เลือกอย่างน้อย 1 บทบาท';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ url: string }>('/v1/ops/team/invitations', { username: username.trim(), displayName: displayName.trim(), roles });
      onCreated(data.url, username.trim());
    } catch (err) {
      const msg = fail(err);
      setErrors((err as { code?: string }).code === 'username_taken' ? { username: msg } : { form: msg });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="เชิญทีมงาน" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="field">
          <label htmlFor="inv-username">ชื่อผู้ใช้ทีมงาน</label>
          <input id="inv-username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" aria-invalid={!!errors.username} aria-describedby={errors.username ? 'inv-username-err' : undefined} />
          {errors.username && <span id="inv-username-err" className="field-error">{errors.username}</span>}
        </div>
        <div className="field">
          <label htmlFor="inv-name">ชื่อที่แสดง</label>
          <input id="inv-name" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} aria-invalid={!!errors.displayName} aria-describedby={errors.displayName ? 'inv-name-err' : undefined} />
          {errors.displayName && <span id="inv-name-err" className="field-error">{errors.displayName}</span>}
        </div>
        <RoleChecks value={roles} onChange={setRoles} />
        {errors.roles && <span className="field-error">{errors.roles}</span>}
        {errors.form && <div className="alert alert-danger">{errors.form}</div>}
        <p className={styles.note}>ได้ลิงก์ใช้ครั้งเดียว หมดอายุ 72 ชม. · ผู้ถูกเชิญตั้งรหัสเอง แล้วต้องตั้ง 2 ชั้นตอนเข้าครั้งแรก</p>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? <Busy>กำลังสร้าง…</Busy> : 'สร้างลิงก์เชิญ'}
        </button>
      </form>
    </Modal>
  );
}

function LinkDialog({ url, username, onClose }: { url: string; username: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title="ลิงก์เชิญ" onClose={onClose}>
      <p style={{ marginTop: 0 }}>
        ส่งลิงก์นี้ให้ <b>{username}</b> ทางช่องทางที่ปลอดภัย · <b>แสดงครั้งเดียว</b> ปิดหน้าต่างนี้แล้วดูอีกไม่ได้
      </p>
      <div className={styles.secret}>{url}</div>
      <div className={styles.actions} style={{ marginTop: 12 }}>
        <button
          className="btn btn-primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
        </button>
        <button className="btn" onClick={onClose}>
          ปิด
        </button>
      </div>
    </Modal>
  );
}

function RolesDialog({ op, lastAdmin, onClose, onDone }: { op: OpsTeamRow; lastAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const fail = useOpsFail();
  const [roles, setRoles] = useState<OperatorRole[]>(op.roles);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const removingLastAdmin = lastAdmin && !roles.includes('admin');
  return (
    <Modal title={`แก้บทบาท · ${op.displayName}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!roles.length) return setErr('เลือกอย่างน้อย 1 บทบาท');
          setBusy(true);
          setErr(null);
          try {
            await api.patch(`/v1/ops/team/${op.id}`, { roles });
            onDone();
          } catch (e2) {
            setErr(fail(e2));
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <RoleChecks value={roles} onChange={setRoles} />
        {removingLastAdmin && <span className="field-error">ต้องมีผู้ดูแลแพลตฟอร์มที่ใช้งานอยู่อย่างน้อย 1 คน</span>}
        {err && <div className="alert alert-danger">{err}</div>}
        <p className={styles.note}>มีผลทันทีกับคำขอถัดไปของคนนั้น · บันทึกในประวัติการกระทำ</p>
        <button className="btn btn-primary" disabled={busy || removingLastAdmin || !roles.length}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกบทบาท'}
        </button>
      </form>
    </Modal>
  );
}

function DisableDialog({ op, onClose, onDone }: { op: OpsTeamRow; onClose: () => void; onDone: () => void }) {
  const fail = useOpsFail();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`ปิดบัญชี · ${op.displayName}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!reason.trim()) return setErr('ใส่เหตุผล');
          setBusy(true);
          setErr(null);
          try {
            await api.post(`/v1/ops/team/${op.id}/disable`, { reason: reason.trim() });
            onDone();
          } catch (e2) {
            setErr(fail(e2));
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <p style={{ margin: 0 }}>
          {op.displayName} จะหลุดจากระบบทุกเครื่องทันที และเข้าไม่ได้อีก · ประวัติการกระทำเดิมยังอยู่
        </p>
        <div className="field">
          <label htmlFor="dis-reason">เหตุผล</label>
          <input id="dis-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} aria-invalid={!!err && !reason.trim()} aria-describedby={err ? 'dis-reason-err' : undefined} />
          {err && <span id="dis-reason-err" className="field-error">{err}</span>}
        </div>
        <button className="btn btn-danger" disabled={busy}>
          {busy ? <Busy>กำลังปิด…</Busy> : 'ปิดบัญชี'}
        </button>
      </form>
    </Modal>
  );
}
