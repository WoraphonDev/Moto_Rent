'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { HelpButton } from '@/components/help-button';
import { AssetPopup, GearPopup } from '@/components/asset-popup';
import { AssetImage, visualKind, type VisualKind } from '@/components/asset-visual';
import { CountUp, PageSkeleton, Segmented, Skeleton } from '@/components/motion';
import { QrScanner } from '@/components/qr-scanner';
import { useMe } from '@/components/shell';
import { CloseIcon, Empty, getCached, Notice, PageHeader, pageCacheOwner, putCached, Stepper, useLoad, useReady } from '@/components/ui';
import { useScanResolver } from '@/components/use-scan';
import { ColorDot, VehicleTile } from '@/components/vehicle-chip';
import {
  api,
  ApiError,
  isUncertainOutcome,
  type Accommodation,
  type Asset,
  type AssetType,
  type Customer,
  type CustomerKind,
  type CustomerSummary,
  type PayLaterReason,
  type Rental,
} from '@/lib/api';
import { baht, dateText, dueText, newId, parseBaht, STATE_LABEL, timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import type { StaffBooking } from '@/lib/api-p3';
import { saveDraft } from '@/lib/release-draft';
import { vehicleModel, type VehicleRef } from '@/lib/vehicle';
import styles from './checkout.module.css';
import { allowedDeposit, defaultTermsForStay, isRiskyTermsForStay, type DepositMethod, type PartnerStay, type PaymentMode } from '@/lib/rental-terms';
import { Busy } from '@/components/busy';
import { Fold } from '@/components/fold';
import { customerFieldErrors, emptyCustomer } from '../customers/customer-form';
import { DateInput } from '@/components/date-input';
import { canonicalPhone, countryName, isCountryCode, formatThaiId, isValidPassportNo, moneyInput, normalizePassportNo, onlyDigits } from '@rental/core';
import { PhoneField, SearchSelect, TextArea } from '@/components/fields';
import { SlotGrid, useDrawerSlots } from '@/components/drawer-slots';
import { COUNTRY_OPTIONS, DIAL_OPTIONS, PROVINCE_OPTIONS } from '@/lib/choices';
import { Picker } from '@/components/picker';

interface Picked {
  id: string;
  fullName: string;
  hotelRoom: string | null;
  checkoutDate: string | null;
  doNotRent: boolean;
  kind: CustomerKind;
  kindConfirmed: boolean;
  /** ยอดค้างในบิลที่เปิดอยู่ (สตางค์) · QA U2: เตือนตอนเลือกลูกค้า */
  balance: number;
  /** ที่พักของสัญญาล่าสุด ("ชื่อที่พัก · ห้อง 215") · QA U3: เติมที่พักให้เหมือนเลขห้อง */
  lastStay: string | null;
}

const pickedOf = (c: Customer | CustomerSummary): Picked => ({
  id: c.id,
  fullName: c.fullName,
  hotelRoom: c.hotelRoom,
  checkoutDate: c.checkoutDate,
  doNotRent: c.doNotRent,
  kind: c.kind ?? 'foreign',
  kindConfirmed: c.kindConfirmed ?? false,
  balance: 'balance' in c ? (c.balance ?? 0) : (c.openBill?.balance ?? 0),
  lastStay:
    'lastStay' in c
      ? (c.lastStay ?? null)
      : ([...(('rentals' in c && c.rentals) || [])].filter((r) => r.status !== 'cancelled').sort((a, b) => b.startAt.localeCompare(a.startAt))[0]?.stayName ?? null),
});

/** ชื่อที่พักใน lastStay ตรงกับที่พักในรายการของร้านไหม ("ชื่อ" หรือ "ชื่อ · ห้อง …") */
function stayMatches(lastStay: string | null, name: string): boolean {
  return !!lastStay && (lastStay === name || lastStay.startsWith(`${name} · `));
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const OTHER = 'other';

/**
 * ปล่อยเช่า 1/2 (mock checkout แบบ 2 · เลือกรถซ้าย สัญญาขวา)
 * กระดานรถเต็ม (คันไม่ว่างจาง + เวลาคืน) · แตะไทล์ = เลือก · i = popup รถ + "เลือกคันนี้"
 * แผงสัญญา: ลูกค้า → ที่พัก → วัน → จ่าย (จ่ายภายหลังต้องมีเหตุผล) → มัดจำ → ต่อไป: ถ่ายรูปรถ
 * ค่าเริ่มต้นการจ่าย/มัดจำมาจากสิทธิ์ที่พักคู่ค้า (server ตัดสินจริง)
 */
export default function CheckoutPage() {
  const router = useRouter();
  const { me } = useMe();
  // ร้านไม่ได้ตั้งเพดาน = ใช้เพดานเดียวกับ server (365 วัน) · FIX-DAY-02b
  const maxDays = me.settings.maxRentalDays ?? 365;
  const draftId = useRef(newId());

  const [customer, setCustomer] = useState<Picked | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [qty, setQty] = useState<Record<string, number>>({});
  const [days, setDays] = useState(1);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('pay_now');
  const [depositMethod, setDepositMethod] = useState<DepositMethod>('passport');
  const [passportNo, setPassportNo] = useState('');
  const [passportName, setPassportName] = useState('');
  const [drawerSlot, setDrawerSlot] = useState('');
  // ADR 0004 ขั้น 4: ร้านที่ตั้งช่องลิ้นชักแล้ว = เลือกจากตาราง (ช่องที่มีพาสปอร์ตอยู่เลือกไม่ได้)
  const slots = useDrawerSlots();
  const hasSlots = Array.isArray(slots.data?.slots) && slots.data.slots.some((x) => x.active);
  // พิมพ์ช่องไว้ระหว่างตารางยังโหลด แล้วตารางมา = ล้างค่าที่ไม่อยู่ในตาราง (ไม่ส่งค่าที่ระบบจะปฏิเสธ)
  useEffect(() => {
    if (hasSlots && drawerSlot && !slots.data?.slots.some((x) => x.active && x.label === drawerSlot.trim().toUpperCase())) setDrawerSlot('');
  }, [hasSlots, slots.data, drawerSlot]);
  const [cashDeposit, setCashDeposit] = useState('');
  // ที่พักของสัญญานี้ (ช่วง 2a) · เลือกจากรายการ (id) หรือพิมพ์ชื่อเอง (OTHER + name)
  const [stayPick, setStayPick] = useState<string>('');
  const [stayName, setStayName] = useState('');
  const [stayRoom, setStayRoom] = useState('');
  const [stayCheckout, setStayCheckout] = useState('');
  // เหตุผลจ่ายภายหลัง (ช่วง 2b) · id จากรายการ หรือ OTHER + ข้อความ
  const [reasonPick, setReasonPick] = useState('');
  const [reasonText, setReasonText] = useState('');
  // ค่าเริ่มต้นจากลูกค้า + ที่พัก (ตั้งใหม่เมื่อเปลี่ยน) · พนักงานเปลี่ยนได้
  const [terms, setTerms] = useState<{ key: string; paymentMode: PaymentMode; depositMethod: DepositMethod } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'danger' | 'warn' | 'ok'; text: string } | null>(null);
  // ส่งสัญญาแล้วไม่รู้ผล (คำตอบไม่ครบ/server ล้ม) · เลขสัญญามาจากเครื่อง ตรวจได้และส่งซ้ำไม่สร้างซ้ำ (FIX-DAY-02a)
  const [unsure, setUnsure] = useState<{ checked: string | null } | null>(null);
  /** ปล่อยเช่าจากคำขอจอง (เฟส 3) */
  const [booking, setBooking] = useState<{ id: string; code: string } | null>(null);
  const [tab, setTab] = useState<'units' | 'gear'>('units');
  const [search, setSearch] = useState('');
  const [infoId, setInfoId] = useState<string | null>(null);
  const [gearId, setGearId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  // รถว่าง/ราคา = จากเครือข่ายเสมอ (ไม่ใช้ของที่จำไว้ · ราคาหรือสถานะรถเก่าห้ามขึ้นตอนปล่อยเช่า)
  const assets = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data));
  const types = useLoad(() => api.get<AssetType[]>('/v1/asset-types').then((r) => r.data));
  // ที่พักคู่ค้า/เหตุผลจ่ายภายหลัง กำหนดเงื่อนไขเริ่มต้น (จ่ายทีหลัง · ไม่มัดจำ · ต้องถามเหตุผล) = จากเครือข่ายเสมอ ไม่ใช้ของที่จำไว้
  const stays = useLoad(() => api.get<Accommodation[]>('/v1/accommodations').then((r) => r.data.filter((x) => x.active)));
  const reasons = useLoad(() => api.get<PayLaterReason[]>('/v1/pay-later-reasons').then((r) => r.data.filter((x) => !x.hidden)));

  const stayAcc = stays.data?.find((s) => s.id === stayPick) ?? null;
  const partner: PartnerStay | null = stayAcc && (stayAcc.payLater || stayAcc.noDeposit) ? { payLater: stayAcc.payLater, noDeposit: stayAcc.noDeposit } : null;
  const depositChoices = customer ? allowedDeposit(customer.kind, customer.kindConfirmed) : (['passport', 'cash', 'none'] as DepositMethod[]);

  // ค่าเริ่มต้นใหม่เมื่อเปลี่ยนลูกค้าหรือที่พัก
  useEffect(() => {
    if (!customer) return;
    const key = `${customer.id}|${stayPick}`;
    if (terms?.key === key) return;
    const d = defaultTermsForStay(partner, me.settings.depositNonGuest);
    setPaymentMode(d.paymentMode);
    setDepositMethod(d.depositMethod);
    setCashDeposit(d.depositAmount ? String(d.depositAmount / 100) : '');
    // คู่ค้าที่จ่ายภายหลังได้ → เลือกเหตุผล "แขกที่พักคู่ค้า" ให้เอง
    const def = partner?.payLater ? reasons.data?.find((r) => r.partnerDefault) : undefined;
    setReasonPick(def ? def.id : '');
    setReasonText('');
    setTerms({ key, paymentMode: d.paymentMode, depositMethod: d.depositMethod });
  }, [customer, stayPick, partner, terms?.key, me.settings.depositNonGuest, reasons.data]);
  // รายการเหตุผลโหลดเสร็จทีหลังที่พักคู่ค้าถูกเลือกแล้ว → เติมเหตุผลตั้งต้นให้ (ไม่ทับที่พนักงานเลือกเอง)
  useEffect(() => {
    if (!reasons.data || !partner?.payLater || paymentMode !== 'at_checkout' || reasonPick) return;
    const def = reasons.data.find((r) => r.partnerDefault);
    if (def) setReasonPick(def.id);
  }, [reasons.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // คนไทยมัดจำพาสปอร์ตไม่ได้
  useEffect(() => {
    if (!depositChoices.includes(depositMethod)) setDepositMethod('cash');
  }, [depositChoices, depositMethod]);
  const risky = !!customer && isRiskyTermsForStay(partner, { paymentMode, depositMethod });

  // เปิดจากหน้าอื่นพร้อมเลือกลูกค้า/รถไว้แล้ว (?customer=…&asset=…)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get('customer');
    const a = params.get('asset');
    const b = params.get('booking');
    if (a) setSelected(new Set([a]));
    if (b) {
      api
        .get<StaffBooking>(`/v1/bookings/${encodeURIComponent(b)}`)
        .then(async ({ data }) => {
          setBooking({ id: data.id, code: data.code });
          setDays(data.days);
          setSelected(new Set(data.items.filter((i) => i.assetId).map((i) => i.assetId as string)));
          setQty(Object.fromEntries(data.items.filter((i) => i.variantId).map((i) => [i.variantId as string, i.quantity])));
          if (data.customerId) {
            const { data: cu } = await api.get<Customer>(`/v1/customers/${data.customerId}`);
            setCustomer(pickedOf(cu));
          }
        })
        .catch((e) => setNotice({ kind: 'danger', text: messageFor(e) }));
    }
    if (c) {
      api
        .get<Customer>(`/v1/customers/${encodeURIComponent(c)}`)
        .then(({ data }) => setCustomer(pickedOf(data)))
        .catch((e) => setNotice({ kind: 'danger', text: messageFor(e) }));
    }
  }, []);

  // ห้อง/วันเช็คเอาท์ที่ลูกค้าเคยให้ไว้ เติมให้ (แก้ได้)
  useEffect(() => {
    if (!customer) return;
    setStayRoom(customer.hotelRoom ?? '');
    setStayCheckout(customer.checkoutDate ?? '');
  }, [customer]);
  // QA U3: เติมที่พักจากสัญญาล่าสุดด้วย (เดิมเติมแค่ห้อง ที่พักขึ้น "ไม่ระบุ" → สิทธิ์ที่พักคู่ค้าไม่ทำงาน)
  // เติมครั้งเดียวต่อการเลือกลูกค้า · เฉพาะลูกค้าที่ยังไม่เลยวันเช็คเอาท์ · พนักงานเปลี่ยนเองได้
  const stayAutoFor = useRef<string | null>(null);
  useEffect(() => {
    if (!customer || !stays.data || stayAutoFor.current === customer.id) return;
    stayAutoFor.current = customer.id;
    if (customer.checkoutDate && customer.checkoutDate < localDate(new Date())) return;
    const hit = stays.data.find((s) => stayMatches(customer.lastStay, s.name));
    if (hit) setStayPick(hit.id);
  }, [customer, stays.data]);

  const all = useMemo(() => (assets.data ?? []).filter((a) => a.status !== 'retired'), [assets.data]);
  const available = useMemo(() => all.filter((a) => a.state === 'available'), [all]);
  const gearTypes = useMemo(() => (types.data ?? []).filter((t) => t.tracking === 'quantity' && t.variants.length > 0), [types.data]);

  const resolveScan = useScanResolver(assets.data ?? []);
  // รอรถ + ประเภทก่อนแสดงทั้งหน้า (ไม่เกิน 0.8 วิ · เน็ตช้าก็แสดงหน้าพร้อม skeleton ของกระดาน ไม่ค้างทั้งหน้า)
  const dataReady = useReady([assets, types].every((x) => x.data !== null || x.error !== null));
  const lines = useMemo(() => {
    const out: Array<{ key: string; label: string; sub: string; amount: number; cover: string | null; kind: VisualKind; color: string | null; gear: boolean }> = [];
    for (const a of available.filter((x) => selected.has(x.id))) {
      out.push({
        key: a.id,
        label: `${a.code} · ${vehicleModel(a)}${a.color ? ` · ${a.color}` : ''}`,
        sub: `${a.plate ? `${a.plate} · ` : ''}${baht(a.pricePerDay)} × ${days} วัน`,
        amount: a.pricePerDay * days,
        cover: a.coverMediaId ?? null,
        kind: visualKind(a.typeName),
        color: a.color,
        gear: false,
      });
    }
    for (const t of gearTypes) {
      for (const v of t.variants) {
        const n = qty[v.id] ?? 0;
        if (n > 0) out.push({ key: v.id, label: `${t.name} ${v.label} × ${n}`, sub: `${baht(t.pricePerDay)} × ${days} วัน`, amount: t.pricePerDay * days * n, cover: t.coverMediaId ?? null, kind: 'gear', color: null, gear: true });
      }
    }
    return out;
  }, [available, selected, gearTypes, qty, days]);
  const removeLine = (key: string) => {
    setSelected((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
    setQty((x) => ({ ...x, [key]: 0 }));
  };
  const total = lines.reduce((s, l) => s + l.amount, 0);

  const due = new Date(Date.now() + days * 86_400_000);
  const pastCheckout = !!stayCheckout && localDate(due) > stayCheckout;
  const cashMinor = cashDeposit.trim() ? parseBaht(cashDeposit) : null;
  const depositOk =
    depositMethod === 'none' ||
    (depositMethod === 'passport' && isValidPassportNo(passportNo) && passportName.trim().length > 0 && drawerSlot.trim().length > 0) ||
    (depositMethod === 'cash' && !!cashMinor && cashMinor > 0);
  const reasonOk = paymentMode !== 'at_checkout' || (reasonPick === OTHER ? reasonText.trim().length > 0 : !!reasonPick);
  const stayOk = stayPick !== OTHER || stayName.trim().length > 0;
  const ready = !!customer && !customer.doNotRent && lines.length > 0 && depositOk && reasonOk && stayOk && !busy;
  /** เหตุผลที่ยังกดต่อไม่ได้ (ตามลำดับขั้น) */
  const notReadyReason = !customer
    ? 'ยังยืนยันไม่ได้: เลือกลูกค้าก่อน'
    : customer.doNotRent
      ? 'ยังยืนยันไม่ได้: ลูกค้านี้ถูกระงับการเช่า'
      : lines.length === 0
        ? 'ยังยืนยันไม่ได้: เลือกรถหรืออุปกรณ์อย่างน้อย 1 รายการ'
        : !stayOk
          ? 'ยังยืนยันไม่ได้: ใส่ชื่อที่พัก หรือเลือก "ไม่ระบุ"'
          : !reasonOk
            ? 'ยังยืนยันไม่ได้: เลือกเหตุผลจ่ายภายหลัง'
            : depositMethod === 'passport'
              ? 'ยังยืนยันไม่ได้: ใส่เลขพาสปอร์ต ชื่อ และช่องลิ้นชักให้ครบ'
              : 'ยังยืนยันไม่ได้: ใส่ยอดมัดจำเงินสด';
  // ชื่อในพาสปอร์ตตั้งต้นจากชื่อลูกค้า (แก้ได้)
  useEffect(() => {
    if (customer) setPassportName((n) => n || customer.fullName.toUpperCase());
  }, [customer]);

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  /** สัญญาถึงระบบแล้ว → ไปถ่ายรูปรถ (หรือปล่อยเลยถ้ามีแต่อุปกรณ์) */
  async function proceed(data: Rental, units: Array<{ assetId: string; code: string }>, depositText: string) {
    const next = paymentMode === 'pay_now' && data.billId ? `/bills/${data.billId}` : null;
    if (units.length === 0) {
      // อุปกรณ์อย่างเดียว ไม่ต้องถ่ายรูปรถ · กดปล่อยให้เลย (ส่งซ้ำได้ ไม่นับซ้ำ)
      await api.post(`/v1/rentals/${data.id}/release`, { releasedAt: new Date().toISOString() });
      router.push(next ?? `/rentals/${data.id}`);
      return;
    }
    saveDraft(data.id, { units, customerName: customer!.fullName, deposit: depositText, next });
    router.push(`/rentals/${data.id}/release`);
  }

  const depositTextOf = () =>
    depositMethod === 'passport' ? `พาสปอร์ต ช่อง ${drawerSlot.trim().toUpperCase()}` : depositMethod === 'cash' ? `มัดจำเงินสด ${baht(cashMinor ?? 0)}` : 'ไม่มีมัดจำ';
  const unitsOf = () =>
    [...selected].filter((id) => available.some((a) => a.id === id)).map((id) => ({ assetId: id, code: available.find((a) => a.id === id)?.code ?? '' }));

  /** ตรวจว่าสัญญาเลขนี้ถึงระบบแล้วหรือยัง · ถึงแล้ว = ไปขั้นต่อไปเหมือนสำเร็จ */
  async function checkCreated() {
    if (!customer) return;
    setBusy(true);
    try {
      const { data } = await api.get<Rental>(`/v1/rentals/${draftId.current}`);
      setUnsure(null);
      await proceed(data, unitsOf(), depositTextOf());
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 404) setUnsure({ checked: 'ผลตรวจ: ยังไม่ถึงระบบ · กดปุ่ม “ต่อไป” อีกครั้งได้ ระบบใช้เลขสัญญาเดิม ไม่สร้างซ้ำ' });
      else setUnsure({ checked: `ตรวจผลไม่ได้: ${messageFor(err)}` });
    }
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!ready || !customer) return;
    setBusy(true);
    setNotice(null);
    const units = unitsOf();
    const depositText = depositTextOf();
    try {
      const items = [
        ...units.map((u) => ({ assetId: u.assetId })),
        ...Object.entries(qty)
          .filter(([, n]) => n > 0)
          .map(([variantId, quantity]) => ({ variantId, quantity })),
      ];
      const stay = {
        ...(stayAcc ? { accommodationId: stayAcc.id } : stayPick === OTHER && stayName.trim() ? { name: stayName.trim() } : {}),
        ...(stayRoom.trim() ? { room: stayRoom.trim() } : {}),
        ...(stayCheckout ? { checkoutDate: stayCheckout } : {}),
      };
      const { data } = await api.post<Rental>('/v1/rentals', {
        id: draftId.current,
        customerId: customer.id,
        days,
        paymentMode,
        items,
        // เวลาที่กดจริง · ถ้าเน็ตหลุดแล้วส่งทีหลัง สัญญายังเริ่มตามเวลานี้
        startAt: new Date().toISOString(),
        depositMethod,
        stay,
        ...(paymentMode === 'at_checkout' ? (reasonPick === OTHER ? { payLaterReasonText: reasonText.trim() } : { payLaterReasonId: reasonPick }) : {}),
        ...(depositMethod === 'passport' ? { passport: { no: passportNo.trim(), name: passportName.trim(), drawerSlot: drawerSlot.trim().toUpperCase() } } : {}),
        ...(depositMethod === 'cash' ? { deposit: cashMinor } : {}),
        ...(booking ? { bookingId: booking.id, channel: 'booking_page' } : {}),
        ...(risky ? { termsReason: (reasonPick === OTHER ? reasonText : reasons.data?.find((r) => r.id === reasonPick)?.label ?? '').trim() || undefined } : {}),
      });
      await proceed(data, units, depositText);
    } catch (err) {
      // เน็ตหลุด: สัญญาเก็บรอส่งในเครื่องแล้ว · ถ่ายรูปต่อได้ (รูปและคำสั่งปล่อยต่อคิวตามหลังสัญญา)
      if (err instanceof ApiError && err.code === 'queued_offline') {
        saveDraft(draftId.current, { units, customerName: customer.fullName, deposit: depositText, next: null });
        router.push(`/rentals/${draftId.current}/release`);
        return;
      }
      if (isUncertainOutcome(err)) {
        setUnsure({ checked: null });
        setBusy(false);
        return;
      }
      setNotice({ kind: 'danger', text: messageFor(err) });
      void assets.reload();
      // ช่องเพิ่งถูกใช้ไป/ปิด = โหลดตารางช่องใหม่ ให้เห็นสถานะจริง
      if (err instanceof ApiError && (err.code === 'drawer_slot_taken' || err.code === 'drawer_slot_unknown')) {
        setDrawerSlot('');
        void slots.reload();
      }
      void types.reload();
      setBusy(false);
    }
  }

  const pickTab = gearTypes.length > 0 ? tab : 'units';
  const q = search.trim().toLowerCase();
  const filtered = q ? all.filter((a) => [a.code, a.color, a.plate, a.model, a.typeName].some((x) => (x ?? '').toLowerCase().includes(q))) : all;
  const groups = useMemo(() => {
    const m = new Map<string, Asset[]>();
    for (const a of filtered) m.set(vehicleModel(a), [...(m.get(vehicleModel(a)) ?? []), a]);
    return [...m.entries()];
  }, [filtered]);
  const availableIds = available.map((a) => a.id);

  /** สแกน/พิมพ์รหัส/ยิงเครื่องสแกน → ใส่รถคันนั้น (ไม่สลับออกถ้าเลือกอยู่แล้ว) */
  async function addByScan(text: string) {
    const r = await resolveScan(text);
    if ('error' in r) return setNotice({ kind: 'danger', text: r.error });
    const a = r.asset;
    if (a.state !== 'available') return setNotice({ kind: 'warn', text: `${a.code} ไม่ว่าง (${STATE_LABEL[a.state]})` });
    setSelected((s) => new Set(s).add(a.id));
    setNotice({ kind: 'ok', text: `เพิ่ม ${a.code} แล้ว` });
    setTab('units');
  }

  const ref = (a: Asset): VehicleRef => ({ id: a.id, code: a.code, typeName: a.typeName, model: a.model, color: a.color, plate: a.plate, coverMediaId: a.coverMediaId ?? null });

  const stayFoldOpen = (stays.data?.length ?? 0) > 0 || !!(customer?.hotelRoom || customer?.lastStay || customer?.checkoutDate);
  // รอข้อมูลหลักครบก่อนแสดงทั้งหน้าในครั้งเดียว (ล้มก็แสดง พร้อมข้อความ) · ไม่ให้การ์ดที่พัก/วันกระโดดตามข้อมูลที่มาทีหลัง
  if (!dataReady) return <PageSkeleton />;

  return (
    <form onSubmit={submit} className={styles.page}>
      <PageHeader
        kicker="1/2 · เลือกรถ แล้วกรอกสัญญา"
        title="ปล่อยเช่า"
        actions={
          <>
            <button type="button" className="btn" onClick={() => setScanning(true)}>
              ⌗ สแกน QR
            </button>
            <HelpButton screen="checkout" />
          </>
        }
      />
      {booking && (
        <div className="alert alert-ok" role="status">
          จากคำขอจอง <b>{booking.code}</b> · เลือกคันที่กำหนดไว้ให้แล้ว ตรวจแล้วกดยืนยันได้เลย
        </div>
      )}
      <Notice notice={notice} />
      {unsure && (
        <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <b>ไม่แน่ใจว่าบันทึกสัญญาแล้วหรือยัง</b>
          <span>ส่งถึงระบบแล้วแต่คำตอบกลับมาไม่ครบ · กด “ตรวจผล” ก่อน อย่าเริ่มสัญญาใหม่ให้ลูกค้าคนนี้</span>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void checkCreated()}>
            ตรวจผล
          </button>
          {unsure.checked && <span style={{ fontSize: 13 }}>{unsure.checked}</span>}
        </div>
      )}
      {(assets.error || types.error) && <Notice notice={{ kind: 'danger', text: assets.error ?? types.error ?? '' }} />}

      <div className={styles.layout}>
        {/* ซ้าย: กระดานรถ / อุปกรณ์ */}
        <section className={`card ${styles.board}`} aria-labelledby="sec-items">
          <div className="card-head" style={{ flexWrap: 'wrap' }}>
            <h2 id="sec-items">เลือกรถ / ของ</h2>
            {gearTypes.length > 0 && (
              <Segmented
                label="ชนิดของ"
                value={pickTab}
                onChange={setTab}
                options={[
                  { value: 'units', label: 'รถ', count: available.length },
                  { value: 'gear', label: 'อุปกรณ์', count: gearTypes.length },
                ]}
              />
            )}
          </div>
          {pickTab === 'units' ? (
            <div className="card-body motion-swap" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                className="input"
                type="search"
                placeholder="ค้นรหัส สี ทะเบียน หรือสแกน"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (search.trim()) void addByScan(search).then(() => setSearch(''));
                }}
                aria-label="ค้นหารถ"
              />
              {!assets.data && (
                <div className={styles.tiles}>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} h={56} />
                  ))}
                </div>
              )}
              {assets.data && available.length === 0 && (
                <Empty>
                  ไม่มีรถที่ว่างตอนนี้ · รถที่เหลือเช่าอยู่หรือส่งซ่อม <Link href="/rentals">ดูสัญญาที่เช่าอยู่และเวลาคืน →</Link>
                </Empty>
              )}
              {assets.data && available.length > 0 && filtered.length === 0 && <Empty>ไม่พบรถที่ค้นหา</Empty>}
              {groups.map(([name, list], gi) => (
                <div key={name || `g${gi}`} className={styles.group}>
                  <h3>
                    {name}
                    <span>
                      ว่าง {list.filter((a) => a.state === 'available').length} จาก {list.length}
                    </span>
                  </h3>
                  <div className={`${styles.tiles} motion-list`}>
                    {list.map((a) => {
                      const free = a.state === 'available';
                      return (
                        <VehicleTile
                          key={a.id}
                          v={ref(a)}
                          state={free ? (selected.has(a.id) ? undefined : 'available') : a.state}
                          pressed={selected.has(a.id)}
                          disabled={!free}
                          ariaLabel={free ? `เลือก ${a.code} · ${vehicleModel(a)}${a.color ? ` ${a.color}` : ''}${a.plate ? ` · ${a.plate}` : ''}` : `${a.code} ไม่ว่าง`}
                          label={free ? `${baht(a.pricePerDay)}/วัน` : a.dueAt ? dueText(a.dueAt).replace('คืน ', 'คืน ') : STATE_LABEL[a.state]}
                          onClick={free ? toggle : undefined}
                          onOpen={setInfoId}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
              <span className="muted" style={{ fontSize: 12 }}>
                แตะไทล์ = เลือก · ปุ่ม i = ดูรูปสภาพล่าสุดและรายละเอียด · คันไม่ว่างแสดงจางพร้อมเวลาคืน
              </span>
            </div>
          ) : (
            <div className="card-body motion-swap">
              <div className={`${styles.gearCards} motion-list`}>
                {gearTypes.map((t) => (
                  <div key={t.id} className={styles.gearCard}>
                    <button type="button" className={styles.gearImg} onClick={() => setGearId(t.id)} aria-label={`ดูรายละเอียด ${t.name}`}>
                      <AssetImage mediaId={t.coverMediaId} kind="gear" alt={t.name} ratio={16 / 10} />
                    </button>
                    <div className={styles.gearHead}>
                      <b>{t.name}</b>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {baht(t.pricePerDay)}/วัน
                      </span>
                    </div>
                    {t.variants.map((v) => (
                      <div key={v.id} className={styles.gearRow}>
                        <span className={styles.gearLabel}>
                          <b>{v.label}</b>
                          <span className={v.available > 0 ? 'badge badge-ok' : 'badge badge-danger'}>ว่าง {v.available}</span>
                        </span>
                        <Stepper label={`${t.name} ${v.label}`} value={qty[v.id] ?? 0} min={0} max={Math.max(0, v.available)} onChange={(n) => setQty((x) => ({ ...x, [v.id]: n }))} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* ขวา: แผงสัญญา */}
        <aside className={styles.panel} aria-label="สัญญา">
          <CustomerSection customer={customer} onPick={setCustomer} />

          {/* ร้านที่ไม่มีรายการที่พัก + ลูกค้าไม่มีที่พักเดิม = แถวเดียว กดแล้วเปิด popup (ไม่บังคับ) · เปิดเองเมื่อร้านตั้งที่พักไว้หรือลูกค้ามีข้อมูลเดิม
              key ผูกกับลูกค้า/รายการที่พักเท่านั้น (ไม่ผูกกับช่องที่กำลังพิมพ์ ไม่งั้นช่องหลุดโฟกัส) */}
          <Fold
            key={`stay-${stayFoldOpen ? 'open' : 'closed'}-${customer?.id ?? ''}`}
            title="ที่พัก"
            defaultOpen={stayFoldOpen}
            summary={
              stayFoldOpen
                ? undefined
                : [stayPick === OTHER ? stayName.trim() : stays.data?.find((x) => x.id === stayPick)?.name, stayRoom.trim() && `ห้อง ${stayRoom.trim()}`, stayCheckout && `เช็คเอาท์ ${dateText(stayCheckout)}`].filter(Boolean).join(' · ') ||
                  'ไม่บังคับ · ชื่อที่พัก ห้อง วันเช็คเอาท์ของลูกค้า'
            }
            status={partner ? <span className="badge badge-ok">ที่พักคู่ค้า</span> : undefined}
          >
            <div className={styles.fields}>
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                ที่พัก
                <Picker
                  title="เลือกที่พัก"
                  value={stayPick}
                  onChange={setStayPick}
                  options={[
                    { value: '', label: 'ไม่ระบุ' },
                    ...(stays.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: [s.payLater ? 'จ่ายทีหลังได้' : '', s.noDeposit ? 'ไม่ต้องมัดจำ' : ''].filter(Boolean).join(' · ') || undefined })),
                    { value: OTHER, label: 'ที่อื่น (พิมพ์เอง)' },
                  ]}
                />
              </label>
              {stayPick === OTHER && (
                <label className="field" style={{ gridColumn: '1 / -1' }}>
                  ชื่อที่พัก
                  <input className="input" value={stayName} onChange={(e) => setStayName(e.target.value)} maxLength={80} />
                </label>
              )}
              <label className="field">
                ห้อง
                <input className="input" value={stayRoom} onChange={(e) => setStayRoom(e.target.value)} maxLength={20} />
              </label>
              <label className="field">
                วันเช็คเอาท์
                <DateInput className="input" value={stayCheckout} onChange={(e) => setStayCheckout(e.target.value)} />
              </label>
              {(stays.data ?? []).some((x) => x.payLater || x.noDeposit) && (
                <span className="muted" style={{ fontSize: 12, gridColumn: '1 / -1' }}>
                  ★ = ที่พักคู่ค้า (ร้านตั้งให้จ่ายภายหลัง/ไม่ต้องมัดจำได้)
                </span>
              )}
            </div>
          </Fold>

          <section className="card" aria-labelledby="sec-days">
            <div className="card-head">
              <h2 id="sec-days">วัน · การจ่าย</h2>
              <span className="muted" style={{ fontSize: 13 }}>
                สูงสุด {maxDays} วัน
              </span>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Stepper label="จำนวนวัน" value={days} min={1} max={maxDays} unit="วัน" onChange={setDays} />
              <div className={styles.dueRow}>
                <span className="muted">คืนรถ</span>
                <b>
                  {dateText(due.toISOString())} · {timeText(due.toISOString())}
                </b>
              </div>
              {pastCheckout && (
                <div className="alert alert-warn" role="alert">
                  คืนหลังวันเช็คเอาท์ ({dateText(stayCheckout)}) · ควรเก็บเงินก่อน หรือยืนยันกับลูกค้า
                </div>
              )}
              {customer && terms && (
                <span className={`badge ${paymentMode === terms.paymentMode ? 'badge-ok' : 'badge-warn'}`} style={{ alignSelf: 'flex-start' }}>
                  {paymentMode === terms.paymentMode ? `ค่าเริ่มต้น · ${partner?.payLater ? 'ที่พักคู่ค้า' : 'ไม่ใช่ที่พักคู่ค้า'}` : 'เปลี่ยนจากค่าเริ่มต้น'}
                </span>
              )}
              <div className={styles.payModes} role="radiogroup" aria-label="วิธีจ่าย">
                {(
                  [
                    ['pay_now', 'จ่ายเลย', 'ไปหน้ารับเงินทันทีหลังปล่อยเช่า'],
                    ['at_checkout', 'จ่ายภายหลัง', 'ยอดเข้าบิลของลูกค้า · ต้องเลือกเหตุผล'],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className={styles.payOption} data-on={paymentMode === value}>
                    <input type="radio" name="paymentMode" value={value} checked={paymentMode === value} onChange={() => setPaymentMode(value)} />
                    <span>
                      <b>{label}</b>
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {paymentMode === 'at_checkout' && (
                <>
                  <label className="field">
                    เหตุผลจ่ายภายหลัง
                    <Picker
                      title="เหตุผลจ่ายภายหลัง"
                      placeholder="เลือกเหตุผล"
                      value={reasonPick}
                      onChange={setReasonPick}
                      options={[{ value: '', label: 'ยังไม่เลือก' }, ...(reasons.data ?? []).map((r) => ({ value: r.id, label: r.label })), { value: OTHER, label: 'อื่นๆ (กรอกเอง)' }]}
                    />
                  </label>
                  {reasonPick === OTHER && (
                    <label className="field">
                      เหตุผล
                      <TextArea value={reasonText} onChange={(v) => setReasonText(v)} max={200} />
                    </label>
                  )}
                </>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="sec-deposit">
            <div className="card-head">
              <h2 id="sec-deposit">มัดจำ</h2>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {customer && terms && (
                <span
                  className={`badge ${depositMethod !== terms.depositMethod || (depositMethod === 'none' && !partner?.noDeposit) ? 'badge-warn' : 'badge-ok'}`}
                  style={{ alignSelf: 'flex-start' }}
                >
                  {depositMethod === terms.depositMethod
                    ? partner?.noDeposit
                      ? 'ค่าเริ่มต้น · ที่พักคู่ค้า ไม่ต้องมัดจำ'
                      : terms.depositMethod === 'cash'
                        ? 'ค่าเริ่มต้น · มัดจำที่ร้านตั้ง'
                        : terms.depositMethod === 'none'
                          ? 'ค่าเริ่มต้น · ร้านยังไม่ได้ตั้งยอดมัดจำ'
                          : 'ค่าเริ่มต้น'
                    : 'เปลี่ยนจากค่าเริ่มต้น'}
                </span>
              )}
              {/* QA U1: ร้านยังไม่ตั้งยอดมัดจำ → ค่าเริ่มต้นเป็นไม่มัดจำ (กติกา Q2-A) · บอกให้เห็นชัด ไม่เปลี่ยนเงียบ ๆ */}
              {customer && terms?.depositMethod === 'none' && !partner?.noDeposit && depositMethod === 'none' && (
                <span className="muted" style={{ fontSize: 13 }}>
                  ยังไม่มีมัดจำ · เลือก &quot;ยึดพาสปอร์ต&quot; หรือ &quot;เงินสด&quot; ได้
                  {me.role === 'owner' ? (
                    <>
                      {' '}· ตั้งยอดมัดจำเริ่มต้นที่ <Link href="/settings/rules">ตั้งค่า › กฎเช่าและเงิน</Link>
                    </>
                  ) : null}
                </span>
              )}
              <div className={styles.payModes} role="radiogroup" aria-label="มัดจำ">
                {(
                  [
                    ['passport', 'ยึดพาสปอร์ต', 'ใส่ลิ้นชัก จดเลขช่อง'],
                    ['cash', 'เงินสด', 'เข้าลิ้นชัก คืนตอนรับรถ'],
                    ['none', 'ไม่มีมัดจำ', 'ที่พักคู่ค้า / ลูกค้าประจำ'],
                  ] as const
                )
                  .filter(([value]) => depositChoices.includes(value))
                  .map(([value, label, hint]) => (
                    <label key={value} className={styles.payOption} data-on={depositMethod === value}>
                      <input type="radio" name="depositMethod" value={value} checked={depositMethod === value} onChange={() => setDepositMethod(value)} />
                      <span>
                        <b>{label}</b>
                        <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                          {hint}
                        </span>
                      </span>
                    </label>
                  ))}
              </div>
              {customer?.kind === 'thai' && customer.kindConfirmed && <span className="muted" style={{ fontSize: 12 }}>ลูกค้าคนไทย: มัดจำเงินสด หรือไม่มัดจำ (ไม่ยึดบัตรประชาชน)</span>}
              {depositMethod === 'passport' && (
                <div className={styles.fields}>
                  <label className="field">
                    เลขพาสปอร์ต
                    <input className="input" value={passportNo} onChange={(e) => setPassportNo(normalizePassportNo(e.target.value).slice(0, 20))} autoCapitalize="characters" placeholder="เช่น P1234567" />
                  </label>
                  {!hasSlots && (
                    <label className="field">
                      ช่องลิ้นชัก
                      <input className="input" value={drawerSlot} onChange={(e) => setDrawerSlot(e.target.value.toUpperCase())} maxLength={12} placeholder="เช่น A-07" />
                    </label>
                  )}
                  <label className="field" style={{ gridColumn: hasSlots ? undefined : '1 / -1' }}>
                    ชื่อในพาสปอร์ต
                    <input className="input" value={passportName} onChange={(e) => setPassportName(e.target.value)} maxLength={120} />
                  </label>
                  {hasSlots && slots.data && (
                    <div className="field" style={{ gridColumn: '1 / -1' }}>
                      <span>ช่องลิ้นชัก</span>
                      <SlotGrid data={slots.data} value={drawerSlot} onChange={setDrawerSlot} />
                    </div>
                  )}
                  <span className="muted" style={{ fontSize: 12, gridColumn: '1 / -1' }}>
                    ช่องที่มีพาสปอร์ตเล่มอื่นอยู่จะใช้ซ้ำไม่ได้ · ตอนคืนรถต้องยืนยันคืนพาสปอร์ตก่อนรับคืน
                  </span>
                </div>
              )}
              {depositMethod === 'cash' && (
                <label className="field" style={{ maxWidth: 240 }}>
                  ยอดมัดจำ (บาท)
                  <input className="input" inputMode="decimal" value={cashDeposit} onChange={(e) => setCashDeposit(moneyInput(e.target.value))} placeholder="เช่น 2000" />
                </label>
              )}
              {risky && (
                <div className="alert alert-warn" role="status">
                  <span>
                    <b>จ่ายภายหลัง · ไม่มัดจำ · ไม่ใช่ที่พักคู่ค้า</b> · ทำต่อได้ · รายการนี้จะขึ้นในหน้าภาพรวมร้าน พร้อมชื่อคนปล่อยและเหตุผล
                  </span>
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>รถ / ของ · {lines.length} รายการ</h2>
              <span className="badge badge-neutral">{days} วัน</span>
            </div>
            {lines.length === 0 ? (
              <p className="muted" style={{ fontSize: 13, padding: '12px 16px' }}>
                ยังไม่ได้เลือกรถหรืออุปกรณ์
              </p>
            ) : (
              <ul className={`${styles.lines} motion-list`}>
                {lines.map((l) => (
                  <li key={l.key}>
                    <span className={styles.thumb}>
                      <AssetImage mediaId={l.cover} kind={l.kind} color={l.color} alt="" ratio={52 / 40} />
                    </span>
                    <span className={styles.lineMain}>
                      <b>{l.label}</b>
                      <span className="muted">
                        {!l.gear && <ColorDot color={l.color} />} {l.sub}
                      </span>
                    </span>
                    <b>{baht(l.amount)}</b>
                    <button type="button" className={styles.remove} aria-label={`เอา ${l.label} ออก`} onClick={() => removeLine(l.key)}>
                      <CloseIcon size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.total}>
              <span>รวม</span>
              <b>
                <CountUp value={total} format={baht} />
              </b>
            </div>
          </section>

          {/* ปุ่มต่อไปติดล่างของแผง (มือถือติดล่างจอ) */}
          <div className={styles.submitBar}>
            <div className={styles.submitInfo}>
              <span className="muted" style={{ fontSize: 12 }}>
                {lines.length} รายการ · {days} วัน · {paymentMode === 'pay_now' ? 'จ่ายเลย' : 'จ่ายภายหลัง'}
              </span>
              <b className={styles.mobileTotal}>{baht(total)}</b>
            </div>
            <button className="btn btn-primary" disabled={!ready} aria-describedby={!ready && !busy ? 'checkout-why' : undefined}>
              {busy ? <Busy>กำลังบันทึก…</Busy> : 'ต่อไป: ถ่ายรูปรถ'}
            </button>
          </div>
          {!ready && !busy && (
            <span id="checkout-why" className="muted" role="status" style={{ fontSize: 13 }}>
              {notReadyReason}
            </span>
          )}
        </aside>
      </div>

      <AssetPopup
        assetId={infoId}
        ids={availableIds.includes(infoId ?? '') ? availableIds : all.map((a) => a.id)}
        onNavigate={setInfoId}
        onClose={() => setInfoId(null)}
        picked={!!infoId && selected.has(infoId)}
        onPick={(id) => {
          toggle(id);
          setInfoId(null);
        }}
      />
      <GearPopup
        typeId={gearId}
        onClose={() => setGearId(null)}
        onPick={(variantId) => {
          const v = gearTypes.flatMap((t) => t.variants).find((x) => x.id === variantId);
          setQty((x) => ({ ...x, [variantId]: Math.min(v?.available ?? 0, (x[variantId] ?? 0) + 1) }));
        }}
      />
      <QrScanner open={scanning} onClose={() => setScanning(false)} onResult={(t) => void addByScan(t)} footer={selected.size > 0 ? <div className="alert alert-ok">เลือกแล้ว {selected.size} คัน · สแกนต่อได้</div> : undefined} />
    </form>
  );
}

const KIND_LABEL: Record<CustomerKind, string> = { thai: 'คนไทย', foreign: 'ต่างชาติ' };

const RECENT_KEY = 'customers:recent';

function CustomerSection({ customer, onPick }: { customer: Picked | null; onPick: (c: Picked | null) => void }) {
  const [q, setQ] = useState('');
  // ลูกค้าล่าสุด (ยังไม่พิมพ์ค้น) จำไว้ · กลับมาหน้านี้เห็นทันที · ครั้งแรกจองที่ด้วย skeleton เท่าแถวจริง ไม่ให้การ์ดยืดดันการ์ดข้างล่าง
  const [results, setResults] = useState<CustomerSummary[] | null>(() => getCached<CustomerSummary[]>(RECENT_KEY));
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (customer) return;
    const term = q.trim();
    const owner = pageCacheOwner();
    // ยังไม่พิมพ์ = โหลดทันที (ไม่ต้องรอพิมพ์หยุด)
    const t = setTimeout(
      () => {
        api
          .get<CustomerSummary[]>(`/v1/customers?q=${encodeURIComponent(term)}`)
          .then(({ data }) => {
            if (!term) putCached(RECENT_KEY, data, owner);
            setResults(data);
            setError(null);
          })
          .catch((e) => {
            setResults((r) => r ?? []);
            setError(messageFor(e));
          });
      },
      term ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, customer]);

  return (
    <section className="card" aria-labelledby="sec-customer">
      <div className="card-head">
        <h2 id="sec-customer">ลูกค้า</h2>
        {customer ? (
          <button type="button" className="btn btn-sm" onClick={() => onPick(null)}>
            เปลี่ยน
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => setAdding((v) => !v)}>
            {adding ? 'ค้นลูกค้าเก่า' : '+ ลูกค้าใหม่'}
          </button>
        )}
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {customer ? (
          <div className={styles.pickedCustomer}>
            <span className="avatar">{customer.fullName.slice(0, 2).toUpperCase()}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <b>{customer.fullName}</b>
              <div className="muted" style={{ fontSize: 13 }}>
                {KIND_LABEL[customer.kind]}
                {!customer.kindConfirmed && ' · ยังไม่ระบุ'}
              </div>
              {customer.balance > 0 && (
                <div role="status" style={{ fontSize: 13, color: 'var(--warn-ink, #8a5a00)', marginTop: 2 }}>
                  ค้างจ่ายอยู่ {baht(customer.balance)} · เก็บก่อนปล่อย หรือแจ้งลูกค้าว่ายอดจะรวมบิลเดิม
                </div>
              )}
            </div>
            {customer.doNotRent && <span className="badge badge-danger">ไม่ให้เช่า</span>}
            {!customer.doNotRent && customer.balance > 0 && <span className="badge badge-warn">ค้าง {baht(customer.balance)}</span>}
          </div>
        ) : adding ? (
          <NewCustomerForm
            onCreated={(c) => {
              setAdding(false);
              onPick(c);
            }}
          />
        ) : (
          <>
            <label className="field">
              ค้นจากชื่อ ห้อง เบอร์ หรือเลขเอกสาร
              <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="เช่น Emma, 204" autoComplete="off" />
            </label>
            {error && <div className="alert alert-danger">{error}</div>}
            <ul className={styles.results} aria-busy={results === null || undefined}>
              {results === null &&
                [0, 1, 2, 3, 4].map((i) => (
                  <li key={i}>
                    <Skeleton h={52} />
                  </li>
                ))}
              {(results ?? []).slice(0, 5).map((c) => (
                <li key={c.id}>
                  <button type="button" className={styles.resultBtn} disabled={c.doNotRent} onClick={() => onPick(pickedOf(c))}>
                    <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                      <b>{c.fullName}</b>
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {KIND_LABEL[c.kind ?? 'foreign']}
                        {c.kindConfirmed === false ? ' (ยังไม่ระบุ)' : ''}
                        {c.hotelRoom ? ` · ห้อง ${c.hotelRoom}` : ''}
                        {c.nationality ? ` · ${countryName(c.nationality)}` : ''}
                        {c.balance > 0 ? ` · ค้าง ${baht(c.balance)}` : ''}
                      </span>
                    </span>
                    {c.doNotRent ? <span className="badge badge-danger">ไม่ให้เช่า</span> : <span className="badge badge-neutral">เลือก</span>}
                  </button>
                </li>
              ))}
              {results?.length === 0 && <li className="muted" style={{ fontSize: 13 }}>ไม่พบ · กด “+ ลูกค้าใหม่”</li>}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/** ลูกค้าใหม่ (mock stay ส่วนที่ 1): เลือกกลุ่มก่อน ช่องเปลี่ยนตามกลุ่ม · เลขเอกสาร/เบอร์ตรงกับลูกค้าเดิม = เสนอให้เลือกคนเดิม */
function NewCustomerForm({ onCreated }: { onCreated: (c: Picked) => void }) {
  const [kind, setKind] = useState<CustomerKind>('foreign');
  const [fullName, setFullName] = useState('');
  const [nationality, setNationality] = useState('');
  const [docNo, setDocNo] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [province, setProvince] = useState('');
  const [matches, setMatches] = useState<Array<CustomerSummary & { matchedBy: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function lookup() {
    if (docNo.trim().length < 4 && phone.trim().length < 8) return setMatches([]);
    const qs = new URLSearchParams({ ...(docNo.trim() ? { docNo: docNo.trim() } : {}), ...(phone.trim() ? { phone: phone.trim() } : {}) });
    try {
      const { data } = await api.get<Array<CustomerSummary & { matchedBy: string }>>(`/v1/customers/match?${qs}`);
      setMatches(data);
    } catch {
      setMatches([]);
    }
  }

  async function create() {
    if (!fullName.trim()) {
      setError('ใส่ชื่อลูกค้า');
      return;
    }
    // QA U5: บอกช่องที่ผิดก่อนส่ง (กติกาเดียวกับ API)
    const fe = customerFieldErrors({ ...emptyCustomer, kind, fullName, docNo, phone, email });
    const firstErr = fe.phone ?? fe.docNo ?? fe.email;
    if (firstErr) {
      setError(firstErr);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = { fullName: fullName.trim(), kind };
      if (docNo.trim()) body.docNo = docNo.trim();
      if (phone.trim()) body.phone = phone.trim();
      if (email.trim()) body.email = email.trim();
      if (kind === 'foreign') {
        if (nationality.trim()) body.nationality = nationality.trim();
      } else {
        body.nationality = 'TH';
        if (province.trim()) body.province = province.trim();
      }
      const { data } = await api.post<Customer>('/v1/customers', body);
      onCreated(pickedOf(data));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.newCustomer}>
      <div className="seg" role="radiogroup" aria-label="กลุ่มลูกค้า" style={{ gridColumn: '1 / -1' }}>
        {(['foreign', 'thai'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => {
            setKind(k);
            // สลับกลุ่มแล้วจัดเลขเอกสารให้เข้ากติกาของกลุ่มใหม่ (ไม่โชว์ค่าหนึ่งแต่ตรวจอีกค่า)
            setDocNo((d) => (k === 'thai' ? onlyDigits(d).slice(0, 13) : normalizePassportNo(d).slice(0, 20)));
          }}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <label className="field" style={{ gridColumn: '1 / -1' }}>
        {kind === 'foreign' ? 'ชื่อตามพาสปอร์ต' : 'ชื่อ-นามสกุล'}
        <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={100} />
      </label>
      {kind === 'foreign' && (
        <SearchSelect label="สัญชาติ" placeholder="พิมพ์เพื่อค้นหา เช่น ger หรือ เยอ" value={nationality} onChange={setNationality} options={COUNTRY_OPTIONS} emptyText="ไม่พบ · เลือกได้เฉพาะประเทศในรายการ" />
      )}
      <label className="field">
        {kind === 'foreign' ? 'เลขพาสปอร์ต' : 'เลขบัตรประชาชน'}
        {/* ADR 0004: ไทย = ตัวเลข 13 หลัก (ใส่ขีดให้) · ต่างชาติ = A–Z 0–9 */}
        <input
          className="input"
          inputMode={kind === 'thai' ? 'numeric' : 'text'}
          placeholder={kind === 'thai' ? '1-2345-67890-12-3' : 'เช่น C01X00T47'}
          value={kind === 'thai' ? formatThaiId(docNo) : docNo}
          onChange={(e) => setDocNo(kind === 'thai' ? onlyDigits(e.target.value).slice(0, 13) : normalizePassportNo(e.target.value).slice(0, 20))}
          onBlur={() => void lookup()}
        />
      </label>
      {/* ADR 0004 ขั้น 3: รหัสประเทศ + เลข · ไม่มีช่อง LINE ID (เชื่อม LINE ที่หน้าลูกค้าหลังปล่อยเช่า) */}
      <PhoneField
        label={kind === 'foreign' ? 'WhatsApp / เบอร์' : 'เบอร์โทร'}
        value={phone}
        onChange={setPhone}
        defaultIso={kind === 'thai' ? 'TH' : isCountryCode(nationality) ? nationality : ''}
        options={DIAL_OPTIONS}
        onBlur={() => void lookup()}
      />
      <label className="field">
        <span>
          อีเมล <span className="muted" style={{ fontWeight: 400 }}>(ใช้ส่งใบเสร็จ)</span>
        </span>
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
      </label>
      {kind === 'thai' && (
        <SearchSelect label="จังหวัด" placeholder="พิมพ์เพื่อค้นหา เช่น สุราษ" value={province} onChange={setProvince} options={PROVINCE_OPTIONS} emptyText="ไม่พบ · เลือกได้เฉพาะ 77 จังหวัด" />
      )}
      {matches.length > 0 && (
        <div className="alert alert-warn" role="status" style={{ gridColumn: '1 / -1', flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
          <b>อาจเป็นลูกค้าเดิม · เลือกคนเดิมเพื่อนับการกลับมาเช่าให้ถูก</b>
          {matches.map((m) => (
            <button key={m.id} type="button" className="btn btn-sm" onClick={() => onCreated(pickedOf(m))}>
              {m.fullName} · {m.matchedBy === 'doc' ? `เอกสาร ${m.docNoMasked ?? ''}` : 'เบอร์ตรงกัน'}
            </button>
          ))}
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert" style={{ gridColumn: '1 / -1' }}>
          {error}
        </div>
      )}
      <button type="button" className="btn btn-primary" style={{ minHeight: 48, gridColumn: '1 / -1' }} disabled={busy} onClick={create}>
        {busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกลูกค้าแล้วเลือก'}
      </button>
    </div>
  );
}
