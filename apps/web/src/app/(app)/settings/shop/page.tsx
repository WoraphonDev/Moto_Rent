'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMe } from '@/components/shell';
import { Skeleton } from '@/components/motion';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrgSettings, SettingsResponse } from '@/lib/api-p2';
import { baht, parseBaht } from '@/lib/format';
import { messageFor, ROLE_LABEL } from '@/lib/messages';
import styles from './shop.module.css';

type NoticeT = { kind: 'ok' | 'danger'; text: string } | null;

const TIMEZONES = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Kuala_Lumpur', 'Asia/Singapore', 'Asia/Manila', 'Asia/Yangon', 'Asia/Phnom_Penh', 'Asia/Tokyo', 'Europe/London', 'UTC'];

/**
 * ค่าคืนช้า (ตัวอย่างสด) · สูตรเดียวกับ packages/core lateFee:
 * เลยไม่เกินช่วงผ่อนผัน = 0 · ไม่เกินช่วงครึ่งวัน = ครึ่งวัน · เกินกว่านั้น = เต็มวันตามจำนวนวันที่เลย (ปัดขึ้น)
 */
function lateFeeExample(perDay: number, lateMinutes: number, grace: number, halfDayUntil: number): number {
  if (lateMinutes <= grace) return 0;
  if (lateMinutes <= halfDayUntil) return Math.round(perDay / 2);
  return perDay * Math.ceil(lateMinutes / 1440);
}

const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} ชม.`;

/** ตั้งค่า · กฎและข้อมูลร้าน (mock 2.03 / 2.W4) · เจ้าของเท่านั้น */
export default function ShopSettingsPage() {
  const { me, reload: reloadMe } = useMe();
  const isOwner = me.role === 'owner';
  const data = useLoad(() => api.get<SettingsResponse>('/v1/settings').then((r) => r.data));
  const [notice, setNotice] = useState<NoticeT>(null);

  /** คืน true เมื่อบันทึกสำเร็จ · ok = null ไม่ขึ้นข้อความ (ผู้เรียกแจ้งเอง) */
  async function run(action: () => Promise<unknown>, ok: string | null): Promise<boolean> {
    setNotice(null);
    try {
      await action();
      if (ok) setNotice({ kind: 'ok', text: ok });
      await data.reload();
      await reloadMe();
      return true;
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      return false;
    }
  }

  if (!isOwner) {
    return (
      <div className={styles.page}>
        <PageHeader title="กฎและข้อมูลร้าน" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }

  const d = data.data;
  return (
    <div className={styles.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="กฎและข้อมูลร้าน" />
      <Notice notice={notice ?? (data.error ? { kind: 'danger', text: data.error } : null)} />
      {!d && !data.error && (
        <div className="grid-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={260} />
          ))}
        </div>
      )}
      {d && (
        <div className="grid-2">
          <OrgCard org={d.org} settings={d.settings} run={run} />
          <RulesForm key={`rules-${d.settings.lateGraceMinutes}-${d.settings.lateHalfDayUntilMinutes}-${d.settings.maxRentalDays}`} s={d.settings} run={run} />
          <MoneyForm key={`money-${d.settings.staffDiscountCap}-${d.settings.depositNonGuest}`} s={d.settings} run={run} />
          <SecurityForm key={`sec-${d.settings.docRetentionDays}-${d.settings.idleLockMinutes}`} s={d.settings} run={run} />
          <StaffLimits staff={d.staff} cap={d.settings.staffDiscountCap} run={run} />
          <NotYetFeatures enabled={d.settings.publicBookingEnabled} slug={d.org.slug} run={run} />
        </div>
      )}
    </div>
  );
}

type Run = (f: () => Promise<unknown>, ok: string | null) => Promise<boolean>;

/** บันทึกพร้อมสถานะ "กำลังบันทึก…" (FIX-SET-02b) */
function useSave(run: Run) {
  const [busy, setBusy] = useState(false);
  const save = async (f: () => Promise<unknown>, ok: string | null) => {
    setBusy(true);
    try {
      return await run(f, ok);
    } finally {
      setBusy(false);
    }
  };
  return { busy, setBusy, save };
}

function Section({ title, hint, children, onSubmit, busy, submitLabel = 'บันทึก' }: { title: string; hint?: string; children: ReactNode; onSubmit: (e: FormEvent) => void; busy?: boolean; submitLabel?: string }) {
  return (
    <form className={`card ${styles.section}`} onSubmit={onSubmit} noValidate>
      <div>
        <h2>{title}</h2>
        {hint && <p className="muted" style={{ fontSize: 13 }}>{hint}</p>}
      </div>
      {children}
      <button className="btn btn-primary card-foot" disabled={busy}>
        {busy ? 'กำลังบันทึก…' : submitLabel}
      </button>
    </form>
  );
}

const phoneOk = (v: string) => v.trim() === '' || /^\+?[0-9]{8,15}$/.test(v.replace(/[\s-]/g, ''));
const cleanPhone = (v: string) => (v.trim() ? v.replace(/[\s-]/g, '') : null);

function OrgCard({ org, settings, run }: { org: SettingsResponse['org']; settings: OrgSettings; run: Run }) {
  const [name, setName] = useState(org.name);
  const [tz, setTz] = useState(org.timezone);
  // ช่องทางติดต่อร้าน: แสดงบนหน้าที่ลูกค้า/คนนอกสแกน QR ติดรถ
  const [wa, setWa] = useState(settings.contactWhatsapp ?? '');
  const [tel, setTel] = useState(settings.contactPhone ?? '');
  const [err, setErr] = useState<string | null>(null);
  // บันทึกสองส่วน (ข้อมูลร้าน + เบอร์) · ส่วนที่สองล้ม = บอกว่าอะไรบันทึกแล้ว (FIX-SET-02b)
  const [partial, setPartial] = useState<string | null>(null);
  // เปลี่ยนเขตเวลาต้องยืนยันก่อน (FIX-SET-02e)
  const [confirmTz, setConfirmTz] = useState(false);
  const { busy, setBusy } = useSave(run);

  async function save() {
    setConfirmTz(false);
    setPartial(null);
    const contactChanged = cleanPhone(wa) !== (settings.contactWhatsapp ?? null) || cleanPhone(tel) !== (settings.contactPhone ?? null);
    setBusy(true);
    try {
      const orgOk = await run(() => api.patch('/v1/orgs/current', { name: name.trim(), timezone: tz }), contactChanged ? null : 'บันทึกข้อมูลร้านแล้ว');
      if (!orgOk || !contactChanged) return;
      try {
        await api.patch('/v1/settings', { contactWhatsapp: cleanPhone(wa), contactPhone: cleanPhone(tel) });
        await run(async () => undefined, 'บันทึกข้อมูลร้านแล้ว');
      } catch (e) {
        setPartial(`ชื่อร้านและเขตเวลาบันทึกแล้ว · เบอร์ติดต่อยังไม่ได้บันทึก (${messageFor(e)}) · ลองบันทึกอีกครั้ง`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="ข้อมูลร้าน"
      hint={`ที่อยู่หน้าจอง: ${org.slug} · สกุลเงิน ${org.currency}`}
      busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length < 2) return setErr('ใส่ชื่อร้าน 2–80 ตัวอักษร');
        if (!phoneOk(wa) || !phoneOk(tel)) return setErr('เบอร์ใส่ตัวเลข 8–15 หลัก ขึ้นต้นด้วย + ได้ เช่น +66812345678');
        setErr(null);
        if (tz !== org.timezone) return setConfirmTz(true);
        void save();
      }}
    >
      <label className="field">
        ชื่อร้าน
        <input className="input" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        เขตเวลา <span className="muted" style={{ fontWeight: 400 }}>(ใช้นับ “วันนี้” ในรายงานและการปิดยอด)</span>
        <select
          className="input"
          value={tz}
          onChange={(e) => {
            setTz(e.target.value);
            setConfirmTz(false);
          }}
        >
          {[...new Set([tz, org.timezone, ...TIMEZONES])].map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </label>
      {confirmTz && (
        <div className="alert alert-warn" role="alertdialog" aria-label="ยืนยันเปลี่ยนเขตเวลา" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
          <span>
            เปลี่ยนเขตเวลาจาก {org.timezone} เป็น {tz} · เปลี่ยนเขตเวลาจะย้ายขอบ “วันนี้” การปิดกะ การนับรถ และเดือนของค่าบริการจะคิดตามเขตเวลาใหม่ทันที · ร้านส่วนใหญ่บนเกาะไม่ต้องเปลี่ยน
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setConfirmTz(false)}>
              ยกเลิก
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()}>
              ยืนยันเปลี่ยน
            </button>
          </span>
        </div>
      )}
      <div className={styles.twoCol}>
        <label className="field">
          WhatsApp ร้าน
          <input className="input" inputMode="tel" placeholder="+66812345678" value={wa} onChange={(e) => setWa(e.target.value)} />
        </label>
        <label className="field">
          เบอร์โทรร้าน
          <input className="input" inputMode="tel" placeholder="+66812345678" value={tel} onChange={(e) => setTel(e.target.value)} />
        </label>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        แสดงบนหน้าที่ลูกค้าหรือคนเจอรถสแกน QR ติดรถ · ไม่ใส่ = ไม่แสดง
      </p>
      {partial && (
        <div className="alert alert-warn" role="alert" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
          <b>บันทึกได้บางส่วน</b>
          <span>{partial}</span>
        </div>
      )}
      {err && (
        <div className="alert alert-danger" role="alert">
          {err}
        </div>
      )}
    </Section>
  );
}

/**
 * ฟีเจอร์ที่ยังไม่เปิด (FIX-SET-02d · 03d · ADR 0002 เลื่อนหน้าจองสาธารณะ/Marketplace)
 * ไม่ลบโค้ดหรือ API · ร้านที่เปิดหน้าจองอยู่แล้วยังเห็นสวิตช์และปิดได้ · ร้านที่ปิดอยู่ไม่มีสวิตช์เปิด
 */
function NotYetFeatures({ enabled, slug, run }: { enabled: boolean; slug: string; run: Run }) {
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const url = `${origin}/book/${slug}`;
  async function turnOff() {
    setBusy(true);
    await run(() => api.patch('/v1/settings', { publicBookingEnabled: false }), 'ปิดหน้าจองออนไลน์แล้ว');
    setBusy(false);
  }
  return (
    <details className={`card ${styles.section} ${styles.wide}`} open={enabled || undefined}>
      <summary>
        <b>ฟีเจอร์ที่ยังไม่เปิด (2)</b>
      </summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
        {enabled ? (
          <label className={styles.switchRow}>
            <input type="checkbox" role="switch" className={styles.switch} checked disabled={busy} onChange={() => void turnOff()} />
            <span>
              <b>หน้าจองออนไลน์สำหรับลูกค้า</b>
              <span className="muted" style={{ display: 'block', fontSize: 13 }}>
                เปิดอยู่ · ฟีเจอร์นี้เลื่อนไปก่อน (ADR 0002) · ปิดได้ แต่เปิดใหม่ไม่ได้จนกว่าจะเปิดให้บริการ
              </span>
              {origin && (
                <a href={url} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere', fontSize: 13 }}>
                  {url}
                </a>
              )}
            </span>
          </label>
        ) : (
          <p style={{ fontSize: 14 }}>
            <b>หน้าจองออนไลน์สำหรับลูกค้า</b> <span className="muted">เลื่อนไปก่อน (ADR 0002) · ร้านใหม่ปิดไว้</span>
          </p>
        )}
        <p style={{ fontSize: 14 }}>
          <b>ลงขาย Marketplace</b> <span className="muted">ยังไม่เปิดให้บริการ</span>
        </p>
      </div>
    </details>
  );
}

function intOrNull(v: string): number | null | 'bad' {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : 'bad';
}

function RulesForm({ s, run }: { s: OrgSettings; run: Run }) {
  const [grace, setGrace] = useState(String(s.lateGraceMinutes));
  const [half, setHalf] = useState(String(s.lateHalfDayUntilMinutes));
  const [maxDays, setMaxDays] = useState(s.maxRentalDays?.toString() ?? '');
  const [error, setError] = useState<string | null>(null);
  // ครึ่งวันสั้นกว่าผ่อนผัน → แจ้งใต้ช่อง "คิดครึ่งวันถึง" (mock NRulesFieldError · ตรวจรับ P02 A3)
  const [halfError, setHalfError] = useState<string | null>(null);
  const { busy, save } = useSave(run);
  const g = Number(grace) || 0;
  const h = Number(half) || 0;
  // ตัวอย่างใช้ราคาประเภทแรกของร้าน · ยังไม่มีประเภท = ตัวอย่างราคา ฿250 (FIX-SET-02c)
  const types = useLoad(() => api.get<Array<{ name: string; pricePerDay: number }>>('/v1/asset-types').then((r) => r.data));
  const first = Array.isArray(types.data) ? types.data[0] : undefined;
  const perDay = first?.pricePerDay ?? 25_000;
  const exampleTitle = first ? `ตัวอย่าง (${first.name} ${baht(perDay)}/วัน)` : `ตัวอย่างราคา ${baht(perDay)}/วัน`;
  const examples = [30, 100, 240, 300, 1500];

  return (
    <Section
      title="กฎเวลาและค่าคืนช้า"
      hint="ระบบเสนอค่าคืนช้าตามกฎนี้ตอนรับคืน · พนักงานแก้ได้แต่ต้องใส่เหตุผล"
      busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setHalfError(null);
        const md = intOrNull(maxDays);
        if (md === 'bad' || (md !== null && md < 1)) return setError('จำนวนวันเช่าสูงสุดไม่ถูกต้อง');
        if (!Number.isInteger(g) || !Number.isInteger(h) || g < 0 || h < 0) return setError('นาทีต้องเป็นจำนวนเต็ม');
        if (h < g) {
          setHalfError(`ต้องไม่น้อยกว่าช่องผ่อนผัน (${g} นาที)`);
          document.getElementById('rules-half')?.focus();
          return;
        }
        void save(() => api.patch('/v1/settings', { lateGraceMinutes: g, lateHalfDayUntilMinutes: h, maxRentalDays: md }), 'บันทึกกฎเวลาแล้ว');
      }}
    >
      <div className={styles.twoCol}>
        <label className="field">
          ผ่อนผัน (นาที)
          <input
            className="input"
            inputMode="numeric"
            value={grace}
            onChange={(e) => {
              setGrace(e.target.value.replace(/\D/g, ''));
              setHalfError(null);
            }}
          />
        </label>
        <label className="field">
          คิดครึ่งวันถึง (นาที)
          <input
            id="rules-half"
            className="input"
            inputMode="numeric"
            value={half}
            aria-invalid={halfError ? true : undefined}
            aria-describedby={halfError ? 'rules-half-err' : undefined}
            onChange={(e) => {
              setHalf(e.target.value.replace(/\D/g, ''));
              setHalfError(null);
            }}
          />
          {halfError && (
            <span id="rules-half-err" className={styles.fieldErr}>
              {halfError}
            </span>
          )}
        </label>
      </div>
      <label className="field">
        เช่าได้นานสุด (วัน) <span className="muted" style={{ fontWeight: 400 }}>(ว่าง = ไม่จำกัด)</span>
        <input className="input" inputMode="numeric" value={maxDays} onChange={(e) => setMaxDays(e.target.value.replace(/\D/g, ''))} />
      </label>
      <div className={styles.example} aria-live="polite">
        <b>{exampleTitle}</b>
        <ul>
          {examples.map((m) => (
            <li key={m}>
              เลย {hm(m)} → <b>{baht(lateFeeExample(perDay, m, g, h))}</b>
            </li>
          ))}
        </ul>
      </div>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
    </Section>
  );
}

function MoneyForm({ s, run }: { s: OrgSettings; run: Run }) {
  const [deposit, setDeposit] = useState(s.depositNonGuest === null ? '' : String(s.depositNonGuest / 100));
  const [cap, setCap] = useState(String(s.staffDiscountCap / 100));
  const [error, setError] = useState<string | null>(null);
  const { busy, save } = useSave(run);
  return (
    <Section
      title="มัดจำและส่วนลด"
      hint="ส่วนลดเกินเพดาน พนักงานทำเองไม่ได้ ต้องให้เจ้าของทำ"
      busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const dep = deposit.trim() === '' ? null : parseBaht(deposit);
        const c = parseBaht(cap);
        if (deposit.trim() !== '' && dep === null) return setError('มัดจำไม่ถูกต้อง');
        if (c === null) return setError('เพดานส่วนลดไม่ถูกต้อง');
        void save(() => api.patch('/v1/settings', { depositNonGuest: dep, staffDiscountCap: c }), 'บันทึกมัดจำและส่วนลดแล้ว');
      }}
    >
      <label className="field">
        มัดจำลูกค้านอกโรงแรม (บาท) <span className="muted" style={{ fontWeight: 400 }}>(ว่าง = ยังไม่ตั้ง)</span>
        <input className="input" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
      </label>
      <label className="field">
        เพดานส่วนลดของพนักงาน (บาท ต่อครั้ง)
        <input className="input" inputMode="decimal" required value={cap} onChange={(e) => setCap(e.target.value)} />
      </label>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
    </Section>
  );
}

function SecurityForm({ s, run }: { s: OrgSettings; run: Run }) {
  const [retention, setRetention] = useState(String(s.docRetentionDays));
  const [idle, setIdle] = useState(String(s.idleLockMinutes));
  // กรอกผิดแจ้งตรงช่อง (FIX-SET-02a · แบบเดียวกับ NRulesFieldError) · ช่วงเดียวกับ server
  const [fe, setFe] = useState<{ retention?: string; idle?: string }>({});
  const { busy, save } = useSave(run);
  return (
    <Section
      title="เอกสารและความปลอดภัย"
      hint="รูปพาสปอร์ต/ใบขับขี่ลบเองเมื่อครบกำหนด (PDPA) · ลบแล้วกู้คืนไม่ได้"
      busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        const r = Number(retention);
        const i = Number(idle);
        const next = {
          retention: retention.trim() === '' || !Number.isInteger(r) || r < 1 || r > 3650 ? 'ใส่ 1–3650 วัน' : undefined,
          idle: idle.trim() === '' || !Number.isInteger(i) || i < 1 || i > 240 ? 'ใส่ 1–240 นาที' : undefined,
        };
        setFe(next);
        if (next.retention || next.idle) {
          document.getElementById(next.retention ? 'sec-retention' : 'sec-idle')?.focus();
          return;
        }
        void save(() => api.patch('/v1/settings', { docRetentionDays: r, idleLockMinutes: i }), 'บันทึกการตั้งค่าความปลอดภัยแล้ว');
      }}
    >
      <label className="field">
        ลบรูปเอกสารหลังคืนรถ (วัน)
        <input
          id="sec-retention"
          className="input"
          inputMode="numeric"
          value={retention}
          aria-invalid={fe.retention ? true : undefined}
          aria-describedby={fe.retention ? 'sec-retention-err' : 'sec-retention-hint'}
          onChange={(e) => {
            setRetention(e.target.value.replace(/\D/g, ''));
            setFe((f) => ({ ...f, retention: undefined }));
          }}
        />
        {fe.retention ? (
          <span id="sec-retention-err" className={styles.fieldErr}>
            {fe.retention}
          </span>
        ) : (
          <span id="sec-retention-hint" className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
            ใส่ 1–3650 วัน · รูปพาสปอร์ตลบภายใน 30 วันหลังคืนรถเสมอ แม้ตั้งนานกว่านี้
          </span>
        )}
      </label>
      <label className="field">
        ล็อกหน้าจอเมื่อไม่ได้แตะ (นาที)
        <input
          id="sec-idle"
          className="input"
          inputMode="numeric"
          value={idle}
          aria-invalid={fe.idle ? true : undefined}
          aria-describedby={fe.idle ? 'sec-idle-err' : undefined}
          onChange={(e) => {
            setIdle(e.target.value.replace(/\D/g, ''));
            setFe((f) => ({ ...f, idle: undefined }));
          }}
        />
        {fe.idle && (
          <span id="sec-idle-err" className={styles.fieldErr}>
            {fe.idle}
          </span>
        )}
      </label>
    </Section>
  );
}

function StaffLimits({ staff, cap, run }: { staff: SettingsResponse['staff']; cap: number; run: Run }) {
  return (
    <section className={`card ${styles.wide}`}>
      <div className="card-head">
        <h2>เพดานส่วนลดรายคน</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          ว่าง = ใช้ค่าของร้าน ({baht(cap)}) · เจ้าของไม่มีเพดาน
        </span>
      </div>
      <div className="scroll-x">
        <table className="table table-stack">
          <thead>
            <tr>
              <th scope="col">พนักงาน</th>
              <th scope="col">สิทธิ์</th>
              <th scope="col">เพดานส่วนลด</th>
            </tr>
          </thead>
          <tbody>
            {staff.map((m) => (
              <tr key={m.userId}>
                <td>
                  <b>{m.displayName}</b> <span className="muted">{m.username}</span>
                </td>
                <td data-label="สิทธิ์">
                  <span className={m.role === 'owner' ? 'badge badge-owner' : 'badge badge-neutral'}>{ROLE_LABEL[m.role]}</span>
                </td>
                <td data-label="เพดานส่วนลด">{m.role === 'owner' ? <span className="muted">ไม่มีเพดาน</span> : <LimitEditor m={m} cap={cap} run={run} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LimitEditor({ m, cap, run }: { m: SettingsResponse['staff'][number]; cap: number; run: Run }) {
  const [v, setV] = useState(m.discountLimit === null ? '' : String(m.discountLimit / 100));
  useEffect(() => setV(m.discountLimit === null ? '' : String(m.discountLimit / 100)), [m.discountLimit]);
  return (
    <form
      className={styles.limitRow}
      onSubmit={(e) => {
        e.preventDefault();
        const limit = v.trim() === '' ? null : parseBaht(v);
        if (v.trim() !== '' && limit === null) return;
        void run(() => api.patch(`/v1/members/${m.userId}/discount-limit`, { limit }), `บันทึกเพดานส่วนลดของ ${m.displayName} แล้ว`);
      }}
    >
      <label className="sr-only" htmlFor={`lim-${m.userId}`}>
        เพดานส่วนลดของ {m.displayName} (บาท)
      </label>
      <input id={`lim-${m.userId}`} className="input" inputMode="decimal" placeholder={`ค่าร้าน ${baht(cap)}`} value={v} onChange={(e) => setV(e.target.value)} />
      <button className="btn btn-sm">บันทึก</button>
    </form>
  );
}
