'use client';

import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/motion';
import { countDirty, SaveBar } from '@/components/save-bar';
import { Notice, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrgSettings, SettingsResponse } from '@/lib/api-p2';
import { messageFor } from '@/lib/messages';
import { Row } from '../form-row';
import f from '../settings-form.module.css';
import { useShopSettings, type Run } from '../use-settings';
import styles from './shop.module.css';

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
          <NotYetFeatures enabled={d.settings.publicBookingEnabled} slug={d.org.slug} run={run} />
        </>
      )}
    </div>
  );
}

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
  };
  const [v, setV] = useState(init);
  // ช่องทางที่กด "+ เพิ่ม" ในรอบนี้ (ยังไม่มีค่า) · ช่องที่มีค่าแสดงเองอยู่แล้ว
  const [added, setAdded] = useState<Array<(typeof CONTACTS)[number]['key']>>([]);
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
  };
  const before = {
    contactWhatsapp: settings.contactWhatsapp ?? null,
    contactPhone: settings.contactPhone ?? null,
    openTime: settings.openTime ?? null,
    closeTime: settings.closeTime ?? null,
    contactLine: settings.contactLine ?? null,
    contactMessenger: settings.contactMessenger ?? null,
    contactInstagram: settings.contactInstagram ?? null,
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
          setErr(null);
          setConfirmTz(false);
        }}
      />
    </>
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

