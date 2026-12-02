'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useMe } from '@/components/shell';
import { Modal, Skeleton } from '@/components/motion';
import { ShiftDetail } from '@/components/shift-detail';
import { Empty, Notice, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { AuditItem, AuditPage } from '@/lib/api-p2';
import { baht, dateTimeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './audit.module.css';
import { Busy } from '@/components/busy';
import { DateInput } from '@/components/date-input';
import { useWideMd } from '@/components/auto-select';

/** ชื่อเหตุการณ์เป็นภาษาไทย · ไม่รู้จัก = แสดงรหัสเดิม */
const ACTION_LABEL: Record<string, string> = {
  'auth.login': 'เข้าระบบ',
  'auth.invitation_accepted': 'ตั้งรหัสจากลิงก์เชิญ',
  'auth.password_reset': 'ตั้งรหัสผ่านใหม่',
  'org.created': 'สร้างร้าน',
  'org.updated': 'แก้ข้อมูลร้าน',
  'settings.updated': 'แก้กฎของร้าน',
  'rental.created': 'ปล่อยเช่า',
  'rental.extended': 'ต่อวัน',
  'rental.returned': 'รับคืน',
  'rental.cancelled': 'ยกเลิกสัญญา',
  'rental.signed': 'ลูกค้าเซ็นสัญญา',
  'bill.discount': 'ให้ส่วนลด',
  'bill.payment': 'รับเงิน',
  'bill.voided': 'ยกเลิกบิล',
  'bill.line_added': 'เพิ่มรายการในบิล',
  'device.requested': 'ขอเพิ่มเครื่อง',
  'device.approved': 'อนุมัติเครื่อง',
  'device.revoked': 'ตัดสิทธิ์เครื่อง',
  'device.owner_self_approved': 'เจ้าของอนุมัติเครื่องตัวเอง',
  'member.closed': 'ปิดบัญชีพนักงาน',
  'member.signed_out_everywhere': 'ออกจากทุกเครื่อง',
  'member.reset_link_created': 'ส่งลิงก์ตั้งรหัสใหม่',
  'member.discount_limit_changed': 'แก้เพดานส่วนลดรายคน',
  'invitation.created': 'สร้างลิงก์เชิญ',
  'invitation.revoked': 'ยกเลิกลิงก์เชิญ',
  'asset.created': 'เพิ่มรถ/ของ',
  'asset.updated': 'แก้ข้อมูลรถ/ของ',
  'asset.service_info_updated': 'แก้กำหนดซ่อมบำรุง',
  'asset_type.created': 'เพิ่มประเภทของให้เช่า',
  'asset_type.updated': 'แก้ประเภทของให้เช่า',
  'asset_type.price_changed': 'เปลี่ยนราคา',
  'asset_type.service_interval_changed': 'แก้รอบเปลี่ยนน้ำมันเครื่อง',
  'asset_variant.created': 'เพิ่มไซส์',
  'asset_variant.updated': 'แก้ชื่อไซส์',
  'stock.adjusted': 'ปรับสต็อก',
  'maintenance.recorded': 'บันทึกงานซ่อม',
  'customer.created': 'เพิ่มลูกค้า',
  'customer.updated': 'แก้ข้อมูลลูกค้า',
  'customer.flagged_do_not_rent': 'ติดธง “ไม่ให้เช่า”',
  'customer.unflagged': 'เอาธง “ไม่ให้เช่า” ออก',
  'document.viewed': 'เปิดดูรูปเอกสาร',
  'media.uploaded': 'อัปโหลดรูป',
  'media.purged': 'ลบรูปเอกสารตามกำหนด',
  'day_close.closed': 'ปิดยอดสิ้นวัน',
  'booking.confirmed': 'ยืนยันคำขอจอง',
  'booking.rejected': 'ปฏิเสธคำขอจอง',
  // FIX-DAY-16: เหตุการณ์ที่ยังไม่มีคำไทย
  'rental.released': 'ปล่อยรถออก',
  'rental.customer_mode_started': 'ยื่นเครื่องให้ลูกค้าเซ็น',
  'rental.customer_mode_ended': 'พนักงานรับเครื่องคืนจากลูกค้า',
  'shift.opened': 'เปิดกะเงินสด',
  'shift.closed': 'ส่งปิดยอดกะ',
  'shift.reopened': 'เจ้าของเปิดกะใหม่',
  'fleet.counted': 'นับรถเสร็จ',
  'day.closed': 'ปิดยอดสิ้นวัน',
  'device.approval_locked': 'ใส่รหัสอนุมัติเครื่องผิดเกินกำหนด',
  'device.owner_approved_totp': 'เจ้าของเพิ่มเครื่องด้วยรหัส 6 หลัก',
  'auth.totp_enabled': 'เปิดยืนยันตัวตน 2 ชั้น',
  'auth.totp_disabled': 'ปิดยืนยันตัวตน 2 ชั้น',
  'auth.totp_verified': 'ยืนยันรหัส 6 หลัก',
  'auth.totp_backup_regenerated': 'สร้างรหัสสำรองชุดใหม่',
  'auth.signup_recovered': 'กู้การสมัครร้านที่ค้าง',
  'asset.qr_rotated': 'ออก QR ใหม่',
  'asset.cover_removed': 'เอารูปรถออก',
  'asset_type.cover_removed': 'เอารูปหน้าปกออก',
  'booking.picked_up': 'ลูกค้ามารับตามคำขอจอง',
  'booking.no_show': 'ลูกค้าไม่มาตามคำขอจอง',
  'media.purge_now': 'สั่งลบรูปเอกสารทันที',
  'message_template.updated': 'แก้ข้อความส่งลูกค้า',
};

/** แถวที่อ้างสัญญา/บิล/กะ/ลูกค้า/รถ → ลิงก์ไปดูต้นทาง (FIX-DAY-16) */
function entityHref(i: AuditItem): string | null {
  if (!i.entityId) return null;
  switch (i.entityType) {
    case 'rental':
      return `/rentals/${i.entityId}`;
    case 'bill':
      return `/bills/${i.entityId}`;
    case 'customer':
      return `/customers/${i.entityId}`;
    case 'asset':
      return `/fleet?asset=${i.entityId}`;
    default:
      return null;
  }
}

const ACTION_GROUPS: Array<[string, string]> = [
  ['', 'ทุกเหตุการณ์'],
  ['bill', 'บิล / เงิน / ส่วนลด'],
  ['rental', 'สัญญาเช่า'],
  ['rental.released', '· ปล่อยรถออก'],
  ['rental.cancelled', '· ยกเลิกสัญญา'],
  ['rental.customer_mode_*', '· ยื่นเครื่องให้ลูกค้าเซ็น'],
  ['shift', 'กะเงินสด'],
  ['fleet', 'นับรถ'],
  ['auth', 'เข้าระบบ'],
  ['device', 'เครื่อง'],
  ['member', 'พนักงาน'],
  ['settings', 'กฎของร้าน'],
  ['asset', 'รถ/ของ'],
  ['asset_type', 'ประเภท / ราคา'],
  ['stock', 'สต็อก'],
  ['maintenance', 'ซ่อมบำรุง'],
  ['customer', 'ลูกค้า'],
  ['document', 'เปิดดูเอกสาร'],
  ['booking', 'การจอง'],
];

const MONEY_KEYS = /amount|price|total|cap|limit|deposit|cost|fee|fuel|damage/i;
const FIELD_LABEL: Record<string, string> = {
  pricePerDay: 'ราคา/วัน',
  staffDiscountCap: 'เพดานส่วนลด',
  discountLimit: 'เพดานส่วนลด',
  maxRentalDays: 'วันเช่าสูงสุด',
  lateGraceMinutes: 'ผ่อนผัน (นาที)',
  lateHalfDayUntilMinutes: 'ครึ่งวันถึง (นาที)',
  depositNonGuest: 'มัดจำ',
  docRetentionDays: 'เก็บเอกสาร (วัน)',
  idleLockMinutes: 'ล็อกจอ (นาที)',
  status: 'สถานะ',
  quantity: 'จำนวน',
  dueAt: 'วันคืน',
  name: 'ชื่อ',
  timezone: 'เขตเวลา',
  odometer: 'ไมล์',
  nextServiceOdometer: 'รอบน้ำมันถัดไป',
  lateFee: 'ค่าคืนช้า',
  suggestedLateFee: 'ค่าคืนช้าที่ระบบคิด',
  amount: 'ยอด',
  method: 'ช่องทาง',
  reason: 'เหตุผล',
  description: 'รายการ',
  payLater: 'จ่ายภายหลังได้',
  noDeposit: 'ไม่ต้องมัดจำ',
  enabled: 'เปิดใช้',
  month: 'เดือน',
  rentalId: 'สัญญา',
  customerId: 'ลูกค้า',
  code: 'รหัส',
  plate: 'ทะเบียน',
  color: 'สี',
  model: 'รุ่น',
  marks: 'จุดสังเกต',
  notes: 'หมายเหตุ',
  kind: 'ประเภท',
  days: 'จำนวนวัน',
  doNotRent: 'ไม่ให้เช่า',
  openTime: 'เวลาเปิดร้าน',
  closeTime: 'เวลาปิดร้าน',
  cashDrawerCap: 'เพดานเงินสดในลิ้นชัก',
  expiryWarnDays: 'เตือนเอกสารล่วงหน้า (วัน)',
  insuranceExpiresOn: 'พ.ร.บ. หมด',
  taxExpiresOn: 'ภาษีหมด',
  role: 'บทบาท',
};

const VALUE_LABEL: Record<string, string> = { cash: 'เงินสด', promptpay: 'PromptPay', transfer: 'โอน', card: 'บัตร', passport: 'พาสปอร์ต', none: 'ไม่มี', available: 'พร้อมใช้', maintenance: 'ส่งซ่อม', retired: 'ปลดระวาง', owner: 'เจ้าของ', manager: 'ผู้จัดการ', staff: 'พนักงาน', thai: 'คนไทย', foreign: 'ต่างชาติ' };

/** ค่าเป็นภาษาคน: เงิน = ฿ · เวลา · ใช่/ไม่ · รหัสที่รู้จักเป็นคำไทย · ก้อนข้อมูล = คีย์: ค่า */
function fmt(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่';
  if (typeof v === 'number' && MONEY_KEYS.test(key)) return baht(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return dateTimeText(v);
  if (typeof v === 'string' && VALUE_LABEL[v]) return VALUE_LABEL[v];
  if (Array.isArray(v)) return v.map((x) => fmt(key, x)).join(', ');
  if (typeof v === 'object')
    return Object.entries(v as Record<string, unknown>)
      .slice(0, 6)
      .map(([k, x]) => `${FIELD_LABEL[k] ?? k} ${fmt(k, x)}`)
      .join(' · ');
  return String(v);
}

/** ทำไมรายการนี้ถูกนับว่าเสี่ยง (ตามเหตุการณ์) */
const RISK_REASON: Record<string, string> = {
  'rental.cancelled': 'ยกเลิกสัญญา · ตรวจว่ารถออกไปแล้วหรือยัง',
  'rental.returned': 'แก้ค่าคืนช้าตอนรับคืน',
  'bill.discount': 'ให้ส่วนลด',
  'bill.voided': 'ยกเลิกบิล',
  'customer.unflagged': 'เอาธง “ไม่ให้เช่า” ออก',
  'shift.reopened': 'เปิดกะที่ปิดยอดแล้ว',
  'settings.updated': 'แก้กฎเงินของร้าน',
  'asset_type.price_changed': 'เปลี่ยนราคา',
  'accommodation.updated': 'เปลี่ยนสิทธิ์ที่พักคู่ค้า',
  'risk.threshold_updated': 'ปิดหรือแก้เกณฑ์ความเสี่ยง',
  'device.owner_self_approved': 'เจ้าของอนุมัติเครื่องตัวเอง',
  'auth.totp_disabled': 'ปิดยืนยันตัวตน 2 ชั้น',
  'media.purge_now': 'สั่งลบรูปเอกสารทันที',
};
function riskReason(i: AuditItem): string {
  const b = i.before ?? {};
  const a = i.after ?? {};
  if (typeof b.lateFee === 'number' && typeof a.lateFee === 'number' && a.lateFee < b.lateFee) return `ลดค่าคืนช้าจาก ${baht(b.lateFee)} เหลือ ${baht(a.lateFee)}`;
  return RISK_REASON[i.action] ?? 'ระบบทำเครื่องหมายว่าเสี่ยง';
}
const label = (i: AuditItem) => ACTION_LABEL[i.action] ?? i.action;

/** สรุปค่าเดิม → ค่าใหม่ แบบสั้น (เฉพาะช่องที่มีทั้งสองฝั่งหรือมีฝั่งใหม่) */
function Diff({ item }: { item: AuditItem }) {
  const before = item.before ?? {};
  const after = item.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].slice(0, 6);
  if (!keys.length) return <span className="muted">—</span>;
  return (
    <ul className={styles.diff}>
      {keys.map((k) => (
        <li key={k}>
          <span className="muted">{FIELD_LABEL[k] ?? k}:</span>{' '}
          {k in before && k in after ? (
            <>
              <s>{fmt(k, before[k])}</s> → <b>{fmt(k, after[k])}</b>
            </>
          ) : k in after ? (
            <b>{fmt(k, after[k])}</b>
          ) : (
            <s>{fmt(k, before[k])}</s>
          )}
        </li>
      ))}
    </ul>
  );
}

const STEP = 30;
type Period = 'all' | 'today' | '7d' | 'month' | 'custom';
function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function periodRange(p: Period): [string, string] {
  const now = new Date();
  if (p === 'today') return [ymd(now), ymd(now)];
  if (p === '7d') return [ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), ymd(now)];
  if (p === 'month') return [ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(now)];
  return ['', ''];
}
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/**
 * ประวัติการใช้งาน แบบ 2 (mock audit): รายการซ้ายแบ่งตามวัน · รายละเอียดขวา (ค่าเดิม→ใหม่เป็นภาษาคน · เหตุผลที่เสี่ยง · เรื่องเดียวกันก่อน–หลัง)
 * ลบหรือแก้ไม่ได้ (บังคับที่ฐานข้อมูล) · เจ้าของและผู้จัดการเท่านั้น
 */
export default function AuditPage() {
  const { me } = useMe();
  const allowed = me.role === 'owner' || me.role === 'manager';
  const [period, setPeriod] = useState<Period>('all');
  const [[from, to], setRange] = useState<[string, string]>(['', '']);
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');
  const [risky, setRisky] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<AuditItem[]>([]);
  const [riskyCount, setRiskyCount] = useState<number | null>(null);
  const [sel, setSel] = useState<AuditItem | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [actors, setActors] = useState<AuditPage['actors']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // เริ่มที่ "กำลังโหลด" · เดิมเริ่ม false = เห็น "ไม่มีรายการ" แวบหนึ่งก่อน skeleton แล้วค่อยมีรายการ (กระพริบ)
  const [loading, setLoading] = useState(true);
  const [shown, setShown] = useState(STEP);

  const query = useCallback(
    (c?: string | null) => {
      const p = new URLSearchParams();
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (actor) p.set('actor', actor);
      if (action) p.set('action', action);
      if (risky) p.set('risk', 'risky');
      if (c) p.set('cursor', c);
      return p.toString();
    },
    [from, to, actor, action, risky],
  );

  const load = useCallback(
    async (more = false) => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<AuditPage & { riskyCount?: number }>(`/v1/audit?${query(more ? cursor : null)}`);
        setItems((prev) => (more ? [...prev, ...data.items] : data.items));
        if (!more) setShown(STEP);
        setCursor(data.nextCursor);
        if (!more) {
          setActors(data.actors);
          setRiskyCount(data.riskyCount ?? null);
        }
      } catch (e) {
        setError(messageFor(e));
      } finally {
        setLoading(false);
      }
    },
    [query, cursor],
  );

  useEffect(() => {
    if (allowed) void load(false);
    // โหลดใหม่เมื่อเปลี่ยนตัวกรอง (ไม่ใช่เมื่อ cursor เปลี่ยน)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, from, to, actor, action, risky]);

  if (!allowed) {
    return (
      <div className={styles.page}>
        <PageHeader title="ประวัติการใช้งาน" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของและผู้จัดการเท่านั้น</div>
      </div>
    );
  }

  // ค้นในรายการที่โหลดแล้ว (ชื่อ เหตุการณ์ เหตุผล ค่า)
  const needle = q.trim().toLowerCase();
  const visible = (needle ? items.filter((i) => [i.actorName, label(i), i.reason, JSON.stringify(i.before ?? {}), JSON.stringify(i.after ?? {}), i.entityId].some((x) => x?.toLowerCase().includes(needle))) : items).slice(0, shown);
  // นุ่ม v2: คอมยังไม่เลือก = ฝั่งขวาแสดงรายการแรกแทนการ์ดว่าง · มือถือไม่แสดง (และไม่โหลดเส้นเวลาที่มองไม่เห็น)
  const wide = useWideMd();
  const shownSel = sel ?? (wide ? visible[0] : null) ?? null;
  const days: Array<{ day: string; rows: AuditItem[] }> = [];
  for (const i of visible) {
    const d = ymd(new Date(i.createdAt));
    const last = days[days.length - 1];
    if (last && last.day === d) last.rows.push(i);
    else days.push({ day: d, rows: [i] });
  }

  return (
    <div className={styles.page}>
      <PageHeader
        kicker="ทุกการแก้ยอด ส่วนลด ยกเลิก เข้าระบบ · ไม่มีใครลบหรือแก้ได้ รวมถึงเจ้าของ"
        title="ประวัติการใช้งาน"
        actions={
          <a className="btn" href={`/api/v1/audit.csv?${query(null)}`} download>
            ส่งออก CSV
          </a>
        }
      />

      <form className={styles.filters} onSubmit={(e) => e.preventDefault()} aria-label="ตัวกรอง">
        <select
          className="input"
          aria-label="ช่วงเวลา"
          value={period}
          onChange={(e) => {
            const p = e.target.value as Period;
            setPeriod(p);
            if (p !== 'custom') setRange(periodRange(p));
          }}
        >
          <option value="all">ทุกช่วงเวลา</option>
          <option value="today">วันนี้</option>
          <option value="7d">7 วัน</option>
          <option value="month">เดือนนี้</option>
          <option value="custom">กำหนดเอง</option>
        </select>
        {period === 'custom' && (
          <>
            <DateInput className="input" aria-label="ตั้งแต่" value={from} onChange={(e) => setRange([e.target.value, to])} />
            <DateInput className="input" aria-label="ถึง" value={to} onChange={(e) => setRange([from, e.target.value])} />
          </>
        )}
        <select className="input" aria-label="ใครทำ" value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">ทุกคน</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}
            </option>
          ))}
        </select>
        <select className="input" aria-label="เรื่อง" value={action} onChange={(e) => setAction(e.target.value)}>
          {ACTION_GROUPS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input className={`input ${styles.search}`} type="search" aria-label="ค้นในรายการ" placeholder="ค้นชื่อ เหตุผล ค่า" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className={`btn ${styles.riskBtn}`} aria-pressed={risky} onClick={() => setRisky((v) => !v)}>
          เฉพาะรายการเสี่ยง{riskyCount !== null ? ` ${riskyCount}` : ''}
        </button>
      </form>

      <Notice notice={error ? { kind: 'danger', text: error } : null} />

      <div className={styles.md} data-sel={sel ? '' : undefined}>
        <section className={`card ${styles.listCol}`} aria-label="รายการ">
          {items.length === 0 && loading && (
            <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} h={40} />
              ))}
            </div>
          )}
          {visible.length === 0 && !loading ? (
            <Empty>ไม่มีรายการตามตัวกรองนี้</Empty>
          ) : (
            days.map((d) => (
              <div key={d.day}>
                <h3 className={styles.day}>{dayLabel(d.rows[0]!.createdAt)}</h3>
                <ul className={styles.rows}>
                  {d.rows.map((i) => (
                    <li key={i.id}>
                      <button type="button" className={styles.row} data-risky={i.risk === 'risky' || undefined} aria-current={shownSel?.id === i.id || undefined} data-first={!sel && shownSel?.id === i.id ? '' : undefined} onClick={() => setSel(i)}>
                        <span className={styles.time}>{new Date(i.createdAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span className={styles.sentence}>
                          <b>{i.actorName ?? 'ระบบ'}</b> <span>{label(i)}</span>
                          {i.reason && <small>“{i.reason}”</small>}
                        </span>
                        {i.risk === 'risky' && <span className="badge badge-warn">เสี่ยง</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
          {(shown < items.length || cursor) && (
            <div className="card-body" style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={loading}
                onClick={() => {
                  if (shown >= items.length && cursor) void load(true);
                  setShown((n) => n + STEP);
                }}
              >
                {loading ? <Busy>กำลังดึงรายการ…</Busy> : `แสดงอีก ${STEP} รายการ`}
              </button>
            </div>
          )}
        </section>

        <div className={styles.detailCol}>
          {shownSel ? (
            <AuditDetail item={shownSel} onBack={() => setSel(null)} onShift={setShiftId} onPick={setSel} />
          ) : (
            <section className="card">
              <Empty>เลือกรายการทางซ้ายเพื่อดูรายละเอียด · ค่าเดิม→ค่าใหม่ · เรื่องเดียวกันก่อน–หลัง</Empty>
            </section>
          )}
        </div>
      </div>

      <Modal open={!!shiftId} onClose={() => setShiftId(null)} title="รายละเอียดกะ" width={680} labelledBy="audit-shift-title">
        {shiftId && (
          <div className="dialog-body">
            <ShiftDetail id={shiftId} canReopen={me.role === 'owner'} />
          </div>
        )}
      </Modal>
    </div>
  );
}

/** รายละเอียดรายการ + เส้นเวลาเรื่องเดียวกัน */
function AuditDetail({ item: i, onBack, onShift, onPick }: { item: AuditItem; onBack: () => void; onShift: (id: string) => void; onPick: (i: AuditItem) => void }) {
  const href = entityHref(i);
  const [timeline, setTimeline] = useState<AuditItem[] | null>(null);
  useEffect(() => {
    let alive = true;
    setTimeline(null);
    if (!i.entityId || !/^[a-z_]+$/.test(i.entityType)) {
      setTimeline([]);
      return;
    }
    api
      .get<AuditPage>(`/v1/audit?entityType=${encodeURIComponent(i.entityType)}&entityId=${encodeURIComponent(i.entityId)}`)
      .then((r) => alive && setTimeline([...r.data.items].reverse()))
      .catch(() => alive && setTimeline([]));
    return () => {
      alive = false;
    };
  }, [i.entityType, i.entityId]);

  return (
    <section className={`card ${styles.detail}`} aria-labelledby="audit-detail-title">
      <button type="button" className={`btn btn-sm ${styles.back}`} onClick={onBack}>
        ← รายการ
      </button>
      <h2 id="audit-detail-title">
        {i.actorName ?? 'ระบบ'} · {label(i)}
      </h2>
      {i.risk === 'risky' && (
        <div className="alert alert-warn" role="note">
          <b>รายการเสี่ยง</b> · {riskReason(i)}
        </div>
      )}
      <dl className={styles.facts}>
        <dt>เวลา</dt>
        <dd>{dateTimeText(i.createdAt)}</dd>
        <dt>ใคร</dt>
        <dd>{i.actorName ?? 'ระบบ'}</dd>
        <dt>เครื่อง</dt>
        <dd>{i.deviceName ?? '—'}</dd>
        <dt>เปลี่ยนอะไร</dt>
        <dd>
          <Diff item={i} />
        </dd>
        <dt>เหตุผล</dt>
        <dd>{i.reason ?? '—'}</dd>
      </dl>
      <div className={styles.acts}>
        {href && (
          <Link className="btn btn-sm" href={href}>
            เปิด{i.entityType === 'rental' ? 'สัญญา' : i.entityType === 'bill' ? 'บิล' : i.entityType === 'customer' ? 'ลูกค้า' : 'รถ'} ›
          </Link>
        )}
        {i.entityType === 'cash_shift' && i.entityId && (
          <button type="button" className="btn btn-sm" onClick={() => onShift(i.entityId!)}>
            ดูกะ
          </button>
        )}
      </div>
      {i.entityId && (
        <div>
          <h3 className={styles.tlHead}>เรื่องนี้ก่อน–หลัง</h3>
          {timeline === null ? (
            <Skeleton h={60} />
          ) : timeline.length <= 1 ? (
            <p className="muted" style={{ fontSize: 13 }}>
              ไม่มีรายการอื่นของเรื่องนี้
            </p>
          ) : (
            <ol className={styles.timeline}>
              {timeline.map((t) => (
                <li key={t.id} data-current={t.id === i.id || undefined} data-risky={t.risk === 'risky' || undefined}>
                  <button type="button" onClick={() => onPick(t)} aria-current={t.id === i.id || undefined}>
                    <span>{label(t)}</span>
                    <small>
                      {dateTimeText(t.createdAt)} · {t.actorName ?? 'ระบบ'}
                    </small>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
