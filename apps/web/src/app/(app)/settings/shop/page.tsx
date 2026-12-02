'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Fold } from '@/components/fold';
import { Skeleton } from '@/components/motion';
import { countDirty, SaveBar } from '@/components/save-bar';
import { Notice, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrgSettings, SettingsResponse } from '@/lib/api-p2';
import { messageFor } from '@/lib/messages';
import { BOOKING_CHANGED } from '@/lib/use-booking';
import { Row } from '../form-row';
import f from '../settings-form.module.css';
import { useShopSettings, type Run } from '../use-settings';
import styles from './shop.module.css';
import { TextArea } from '@/components/fields';

/** ช่องทางติดต่อที่ลูกค้าเห็นบนหน้า QR ติดรถ */
const CONTACTS = [
  { key: 'line', label: 'LINE ID', ph: '@kohtaorent', tel: false },
  { key: 'wa', label: 'WhatsApp ร้าน', ph: '+66812345678', tel: true },
  { key: 'tel', label: 'เบอร์โทรร้าน', ph: '+66812345678', tel: true },
  { key: 'messenger', label: 'Messenger', ph: 'kohtaorent', tel: false },
  { key: 'instagram', label: 'Instagram', ph: 'kohtaorent', tel: false },
] as const;

const TIMEZONES = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Kuala_Lumpur', 'Asia/Singapore', 'Asia/Manila', 'Asia/Yangon', 'Asia/Phnom_Penh', 'Asia/Tokyo', 'Europe/London', 'UTC'];


/**
 * ตั้งค่า · ข้อมูลร้าน (mock settings แบบ 1 · ช่วง 5) · เจ้าของเท่านั้น
 * ชื่อร้าน · เขตเวลา (ยืนยันก่อนเปลี่ยน) · เวลาเปิด–ปิดร้าน · ช่องทางติดต่อที่ลูกค้าเห็นบนหน้า QR ติดรถ · แถบบันทึกจุดเดียว
 * กฎเงิน → /settings/rules · เอกสารและความปลอดภัย → /settings/security
 */
export default function ShopSettingsPage() {
  const { isOwner, data, notice, run, version, refresh } = useShopSettings();
  if (!isOwner) {
    return (
      <div className={styles.page}>
        <PageHeader title="ข้อมูลร้าน" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const d = data.data;
  return (
    <div className={styles.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="ข้อมูลร้าน" />
      <Notice notice={notice ?? (data.error ? { kind: 'danger', text: data.error } : null)} />
      {!d && !data.error && <Skeleton h={320} />}
      {d && (
        <>
          <ShopForm key={version} org={d.org} settings={d.settings} run={run} refresh={refresh} />
          <BookingFeature enabled={d.settings.publicBookingEnabled} slug={d.org.slug} run={run} />
        </>
      )}
    </div>
  );
}

/** ตรงกับ API (MAP_URL_RE) และ check ในฐานข้อมูล · Google Maps / Apple Maps แบบ https เท่านั้น */
const MAP_URL_RE = /^https:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}\/|maps\.apple\.com\/)[^\s<>"]*$/;
const phoneOk = (v: string) => v.trim() === '' || /^\+?[0-9]{8,15}$/.test(v.replace(/[\s-]/g, ''));
const cleanPhone = (v: string) => (v.trim() ? v.replace(/[\s-]/g, '') : null);
const clean = (v: string) => (v.trim() ? v.trim() : null);

function ShopForm({ org, settings, run, refresh }: { org: SettingsResponse['org']; settings: OrgSettings; run: Run; refresh: () => Promise<void> }) {
  const init = {
    name: org.name,
    tz: org.timezone,
    openTime: settings.openTime ?? '',
    closeTime: settings.closeTime ?? '',
    wa: settings.contactWhatsapp ?? '',
    tel: settings.contactPhone ?? '',
    line: settings.contactLine ?? '',
    messenger: settings.contactMessenger ?? '',
    instagram: settings.contactInstagram ?? '',
    address: settings.shopAddress ?? '',
    mapUrl: settings.mapUrl ?? '',
  };
  const [v, setV] = useState(init);
  // ช่องทางที่กด "+ เพิ่ม" ในรอบนี้ (ยังไม่มีค่า) · ช่องที่มีค่าแสดงเองอยู่แล้ว
  const [added, setAdded] = useState<Array<(typeof CONTACTS)[number]['key']>>([]);
  const [locOpen, setLocOpen] = useState(false);
  const showLoc = locOpen || !!(init.address || init.mapUrl || v.address || v.mapUrl);
  const set = (k: keyof typeof init) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const [err, setErr] = useState<string | null>(null);
  // บันทึกสองส่วน (ข้อมูลร้าน + ค่าร้าน) · ส่วนที่สองล้ม = บอกว่าอะไรบันทึกแล้ว (FIX-SET-02b)
  const [partial, setPartial] = useState<string | null>(null);
  // เปลี่ยนเขตเวลาต้องยืนยันก่อน (FIX-SET-02e)
  const [confirmTz, setConfirmTz] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = countDirty({ ...v, name: v.name.trim() }, init);
  const orgChanged = v.name.trim() !== org.name || v.tz !== org.timezone;
  const settingsPatch = {
    contactWhatsapp: cleanPhone(v.wa),
    contactPhone: cleanPhone(v.tel),
    openTime: clean(v.openTime),
    closeTime: clean(v.closeTime),
    contactLine: clean(v.line),
    contactMessenger: clean(v.messenger),
    contactInstagram: clean(v.instagram),
    shopAddress: clean(v.address),
    mapUrl: clean(v.mapUrl),
  };
  const before = {
    contactWhatsapp: settings.contactWhatsapp ?? null,
    contactPhone: settings.contactPhone ?? null,
    openTime: settings.openTime ?? null,
    closeTime: settings.closeTime ?? null,
    contactLine: settings.contactLine ?? null,
    contactMessenger: settings.contactMessenger ?? null,
    contactInstagram: settings.contactInstagram ?? null,
    shopAddress: settings.shopAddress ?? null,
    mapUrl: settings.mapUrl ?? null,
  };
  const changedSettings = Object.fromEntries(Object.entries(settingsPatch).filter(([k, x]) => x !== before[k as keyof typeof before]));

  async function save() {
    setConfirmTz(false);
    setPartial(null);
    setBusy(true);
    try {
      const hasSettings = Object.keys(changedSettings).length > 0;
      // ส่งทั้งสองส่วนก่อน แล้วค่อยโหลดใหม่ครั้งเดียว (โหลดกลางทางจะเริ่มฟอร์มใหม่ ข้อความบันทึกได้บางส่วนและค่าที่พิมพ์หาย)
      if (orgChanged) {
        try {
          await api.patch('/v1/orgs/current', { name: v.name.trim(), timezone: v.tz });
        } catch (e) {
          setErr(messageFor(e));
          return;
        }
        if (hasSettings) {
          try {
            await api.patch('/v1/settings', changedSettings);
          } catch (e) {
            setPartial(`ชื่อร้านและเขตเวลาบันทึกแล้ว · เวลาเปิดร้าน/ช่องทางติดต่อยังไม่ได้บันทึก (${messageFor(e)}) · ลองบันทึกอีกครั้ง`);
            // โหลดชื่อ/เขตเวลาใหม่เงียบๆ: ไม่นับว่ายังแก้อยู่ ส่งซ้ำไม่บันทึกซ้ำ · ค่าติดต่อที่พิมพ์ยังอยู่
            await refresh();
            return;
          }
        }
        await run(async () => undefined, 'บันทึกข้อมูลร้านแล้ว', { remount: true });
        return;
      }
      if (hasSettings) await run(() => api.patch('/v1/settings', changedSettings), 'บันทึกข้อมูลร้านแล้ว', { remount: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form
        id="shop-form"
        className={`card ${f.form}`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (v.name.trim().length < 2) return setErr('ใส่ชื่อร้าน 2–80 ตัวอักษร');
          if (!phoneOk(v.wa) || !phoneOk(v.tel)) return setErr('เบอร์ใส่ตัวเลข 8–15 หลัก ขึ้นต้นด้วย + ได้ เช่น +66812345678');
          if (!v.openTime !== !v.closeTime) return setErr('ใส่เวลาเปิดและเวลาปิดให้ครบทั้งคู่ หรือเว้นว่างทั้งคู่');
          if (v.openTime && v.openTime === v.closeTime) return setErr('เวลาเปิดกับเวลาปิดต้องไม่เท่ากัน');
          // รูปแบบเดียวกับ API (ไม่ส่งไปให้ล้มแบบไม่รู้ช่อง)
          if (v.line.trim() && !/^@?[A-Za-z0-9._-]{2,40}$/.test(v.line.trim())) return setErr('LINE ID ใช้ตัวอักษรอังกฤษ ตัวเลข . _ - (ขึ้นต้นด้วย @ ได้)');
          if (v.messenger.trim() && !/^[A-Za-z0-9.]{3,60}$/.test(v.messenger.trim())) return setErr('Messenger ใส่ชื่อผู้ใช้ของเพจ (ตัวอักษรอังกฤษ ตัวเลข .) ไม่ใส่ช่องว่าง');
          if (v.instagram.trim() && !/^@?[A-Za-z0-9._]{1,30}$/.test(v.instagram.trim())) return setErr('Instagram ใส่ชื่อบัญชี (ตัวอักษรอังกฤษ ตัวเลข . _)');
          if (v.address.trim() && v.address.trim().length < 3) return setErr('ที่อยู่ร้านใส่อย่างน้อย 3 ตัวอักษร');
          if (v.mapUrl.trim() && !MAP_URL_RE.test(v.mapUrl.trim())) return setErr('ลิงก์แผนที่ใช้ลิงก์ “แชร์” จาก Google Maps หรือ Apple Maps (ขึ้นต้นด้วย https://)');
          setErr(null);
          if (v.tz !== org.timezone) return setConfirmTz(true);
          void save();
        }}
      >
        <h2 className={f.h2}>ร้าน</h2>
        <Row title="ชื่อร้าน" hint={`ที่อยู่หน้าจอง: ${org.slug} · สกุลเงิน ${org.currency}`}>
          <label className="field">
            <span className="sr-only">ชื่อร้าน</span>
            <input className="input" aria-label="ชื่อร้าน" required minLength={2} maxLength={80} value={v.name} onChange={set('name')} />
          </label>
        </Row>
        <Row title="เขตเวลา" hint="ใช้นับ “วันนี้” ในรายงานและการปิดยอด">
          <label className="field">
            <span className="sr-only">เขตเวลา</span>
            <select
              className="input"
              aria-label="เขตเวลา"
              value={v.tz}
              onChange={(e) => {
                setV((x) => ({ ...x, tz: e.target.value }));
                setConfirmTz(false);
              }}
            >
              {[...new Set([v.tz, org.timezone, ...TIMEZONES])].map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
        </Row>
        {confirmTz && (
          <div className="alert alert-warn" role="alertdialog" aria-label="ยืนยันเปลี่ยนเขตเวลา" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
            <span>
              เปลี่ยนเขตเวลาจาก {org.timezone} เป็น {v.tz} · เปลี่ยนเขตเวลาจะย้ายขอบ “วันนี้” การปิดกะ การนับรถ และเดือนของค่าบริการจะคิดตามเขตเวลาใหม่ทันที · ร้านส่วนใหญ่บนเกาะไม่ต้องเปลี่ยน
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
        <Row title="เวลาเปิด–ปิดร้าน" hint="ใช้ในรายงานความเสี่ยง “ทำรายการนอกเวลาเปิดร้าน” · ว่างทั้งคู่ = ไม่ใช้">
          <div className={f.twoCol}>
            <label className="field">
              เปิด
              <input className="input" type="time" value={v.openTime} onChange={set('openTime')} />
            </label>
            <label className="field">
              ปิด
              <input className="input" type="time" value={v.closeTime} onChange={set('closeTime')} />
            </label>
          </div>
        </Row>

        {/* ปุ่มด่วน "ตำแหน่งร้าน" ในแชต · ยังไม่ใช้ = ปุ่มเดียว (เจ้าของ 27 พ.ย. ส่วนที่ยังไม่ใช้ให้หุบ) */}
        {showLoc ? (
          <>
            <h2 className={f.h2}>ตำแหน่งร้าน</h2>
            <p className="muted" style={{ fontSize: 12.5 }}>
              ใช้กับปุ่ม “ตำแหน่งร้าน” ในแชตลูกค้า · ไม่ใส่ = ไม่มีปุ่มนี้
            </p>
            <Row title="ที่อยู่ร้าน" hint="สั้น ๆ ให้ลูกค้าหาเจอ เช่น 12 หาดทรายรี ใกล้ 7-Eleven">
              <label className="field">
                <span className="sr-only">ที่อยู่ร้าน</span>
                <TextArea aria-label="ที่อยู่ร้าน" max={200} placeholder="12 Sairee Beach, Koh Tao" value={v.address} onChange={(address) => setV((x) => ({ ...x, address }))} />
              </label>
            </Row>
            <Row title="ลิงก์แผนที่" hint="เปิด Google Maps › ร้านของคุณ › แชร์ › คัดลอกลิงก์">
              <label className="field">
                <span className="sr-only">ลิงก์แผนที่</span>
                <input className="input" aria-label="ลิงก์แผนที่" inputMode="url" maxLength={300} placeholder="https://maps.app.goo.gl/…" value={v.mapUrl} onChange={set('mapUrl')} />
              </label>
            </Row>
          </>
        ) : (
          <div className={f.addChips}>
            <span className="muted">ตำแหน่งร้าน (ปุ่มในแชตลูกค้า):</span>
            <button type="button" className="btn btn-sm" onClick={() => setLocOpen(true)}>
              + ที่อยู่และลิงก์แผนที่
            </button>
          </div>
        )}

        <h2 className={f.h2}>ช่องทางติดต่อ</h2>
        <p className="muted" style={{ fontSize: 12.5 }}>
          แสดงบนหน้าที่ลูกค้าหรือคนเจอรถสแกน QR ติดรถ · ไม่ใส่ = ไม่แสดง
        </p>
        {/* เจ้าของ 27 พ.ย.: แสดงเฉพาะช่องทางที่ร้านใช้ · ที่เหลือเป็นปุ่ม "+ ช่องทาง" (เดิมกางช่องว่าง 5 ช่อง) */}
        <div className={f.contactGrid}>
          {CONTACTS.filter((c) => init[c.key] || v[c.key] || added.includes(c.key)).map((c) => (
            <label key={c.key} className="field">
              {c.label}
              <input className="input" inputMode={c.tel ? 'tel' : undefined} placeholder={c.ph} value={v[c.key]} onChange={set(c.key)} autoFocus={added.at(-1) === c.key} />
            </label>
          ))}
        </div>
        {CONTACTS.some((c) => !(init[c.key] || v[c.key] || added.includes(c.key))) && (
          <div className={f.addChips}>
            <span className="muted">เพิ่มช่องทาง:</span>
            {CONTACTS.filter((c) => !(init[c.key] || v[c.key] || added.includes(c.key))).map((c) => (
              <button key={c.key} type="button" className="btn btn-sm" onClick={() => setAdded((x) => [...x, c.key])}>
                + {c.label}
              </button>
            ))}
          </div>
        )}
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
      </form>
      <SaveBar
        dirty={dirty}
        busy={busy}
        formId="shop-form"
        onReset={() => {
          setV(init);
          setAdded([]);
          setLocOpen(false);
          setErr(null);
          setConfirmTz(false);
        }}
      />
    </>
  );
}

/**
 * หน้าจองออนไลน์ (/book/<slug>) · เจ้าของ 27 พ.ย.: ของที่ค้างทำให้ครบ · กดดูรายละเอียด = popup
 * ร้านเปิด/ปิดเองได้ · เปิดแล้วเมนู "การจอง" และ "โปสเตอร์ QR" โผล่ · ปิด = ลูกค้าเห็น "ร้านไม่รับจองออนไลน์"
 * (Marketplace ยังไม่มีในระบบ = ไม่แสดงเลย ไม่ขึ้นว่า "ยังไม่เปิด")
 */
function BookingFeature({ enabled, slug, run }: { enabled: boolean; slug: string; run: Run }) {
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const url = `${origin}/book/${slug}`;
  async function toggle(next: boolean) {
    setBusy(true);
    await run(() => api.patch('/v1/settings', { publicBookingEnabled: next }), next ? 'เปิดหน้าจองออนไลน์แล้ว · เมนู "การจอง" อยู่ในหน้าร้าน' : 'ปิดหน้าจองออนไลน์แล้ว');
    window.dispatchEvent(new Event(BOOKING_CHANGED));
    setBusy(false);
  }
  return (
    <Fold
      title="หน้าจองออนไลน์"
      summary={enabled ? 'ลูกค้าสแกน QR แล้วขอจองรถเองได้ · ร้านยืนยันก่อนกันรถ' : 'ยังไม่ได้ใช้ · ให้ลูกค้าขอจองรถเองผ่านลิงก์หรือ QR'}
      status={enabled ? <span className="badge badge-ok">เปิดอยู่</span> : <span className="badge badge-neutral">ปิด</span>}
      className={styles.wide}
    >
      <label className={styles.switchRow}>
        <input type="checkbox" role="switch" className={styles.switch} checked={enabled} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
        <span>
          <b>{enabled ? 'เปิดรับจองออนไลน์อยู่' : 'เปิดรับจองออนไลน์'}</b>
          <span className="muted" style={{ display: 'block', fontSize: 13 }}>
            ลูกค้าเลือกรถ วันรับ และจำนวนวันเอง · ไม่มีจ่ายเงินออนไลน์ · คำขอขึ้นที่เมนู “การจอง” ให้ร้านกดยืนยันหรือปฏิเสธ
          </span>
        </span>
      </label>
      {enabled && origin && (
        <p style={{ margin: 0, fontSize: 13 }}>
          ลิงก์หน้าจอง:{' '}
          <a href={url} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>
            {url}
          </a>
        </p>
      )}
      {enabled && (
        <p style={{ margin: 0, fontSize: 13 }}>
          <Link href="/settings/poster">พิมพ์โปสเตอร์ QR</Link> ติดหน้าร้านหรือโรงแรม · <Link href="/settings/messages">ข้อความยืนยันการจอง</Link>
        </p>
      )}
    </Fold>
  );
}

