'use client';

import { useEffect, useState } from 'react';
import { Fold } from '@/components/fold';
import { Skeleton } from '@/components/motion';
import { countDirty, SaveBar } from '@/components/save-bar';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrgSettings, SettingsResponse } from '@/lib/api-p2';
import { baht, parseBaht } from '@/lib/format';
import { ROLE_LABEL } from '@/lib/messages';
import { Row } from '../form-row';
import f from '../settings-form.module.css';
import styles from '../shop/shop.module.css';
import { useShopSettings, type Run } from '../use-settings';
import { moneyInput, onlyDigits } from '@rental/core';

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
const baht0 = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v / 100));

/** ตั้งค่า · กฎเช่าและเงิน (ช่วง 5) · ค่าคืนช้า มัดจำ ส่วนลด เพดานเงินสดในลิ้นชัก เตือนเอกสารรถ · เจ้าของเท่านั้น */
export default function RulesSettingsPage() {
  const { isOwner, data, notice, run, version } = useShopSettings();
  if (!isOwner) {
    return (
      <div className={f.page}>
        <PageHeader title="กฎเช่าและเงิน" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const d = data.data;
  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="กฎเช่าและเงิน" />
      <Notice notice={notice ?? (data.error ? { kind: 'danger', text: data.error } : null)} />
      {!d && !data.error && <Skeleton h={320} />}
      {d && (
        <>
          <RulesForm key={version} s={d.settings} run={run} />
          <StaffLimits staff={d.staff} cap={d.settings.staffDiscountCap} run={run} />
        </>
      )}
    </div>
  );
}

function RulesForm({ s, run }: { s: OrgSettings; run: Run }) {
  const init = {
    grace: String(s.lateGraceMinutes),
    half: String(s.lateHalfDayUntilMinutes),
    maxDays: s.maxRentalDays?.toString() ?? '',
    deposit: baht0(s.depositNonGuest),
    cap: baht0(s.staffDiscountCap),
    drawer: baht0(s.cashDrawerCap),
    warn: String(s.expiryWarnDays ?? 30),
  };
  const [v, setV] = useState(init);
  const set = (k: keyof typeof init, digits = false) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: digits ? onlyDigits(e.target.value) : moneyInput(e.target.value) })); // ADR 0004: ทุกช่องในหน้านี้เป็นตัวเลข/เงิน
  const [error, setError] = useState<string | null>(null);
  // ครึ่งวันสั้นกว่าผ่อนผัน → แจ้งใต้ช่อง "คิดครึ่งวันถึง" (mock NRulesFieldError · ตรวจรับ P02 A3)
  const [halfError, setHalfError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const g = Number(v.grace) || 0;
  const h = Number(v.half) || 0;
  // ตัวอย่างใช้ราคาประเภทแรกของร้าน · ยังไม่มีประเภท = ตัวอย่างราคา ฿250 (FIX-SET-02c)
  const types = useLoad(() => api.get<Array<{ name: string; pricePerDay: number }>>('/v1/asset-types').then((r) => r.data));
  const first = Array.isArray(types.data) ? types.data[0] : undefined;
  const perDay = first?.pricePerDay ?? 25_000;
  const exampleTitle = first ? `ตัวอย่าง (${first.name} ${baht(perDay)}/วัน)` : `ตัวอย่างราคา ${baht(perDay)}/วัน`;
  const dirty = countDirty(v, init);

  async function submit() {
    setError(null);
    setHalfError(null);
    const patch: Record<string, unknown> = {};
    // กฎเวลา: แก้ช่องใดช่องหนึ่ง = ส่งทั้งชุด (ตรวจคู่ผ่อนผัน/ครึ่งวันพร้อมกัน)
    if (v.grace !== init.grace || v.half !== init.half || v.maxDays !== init.maxDays) {
      const md = v.maxDays.trim() === '' ? null : Number(v.maxDays);
      if (md !== null && (!Number.isInteger(md) || md < 1)) return setError('จำนวนวันเช่าสูงสุดไม่ถูกต้อง');
      if (!Number.isInteger(g) || !Number.isInteger(h) || g < 0 || h < 0) return setError('นาทีต้องเป็นจำนวนเต็ม');
      if (h < g) {
        setHalfError(`ต้องไม่น้อยกว่าช่องผ่อนผัน (${g} นาที)`);
        document.getElementById('rules-half')?.focus();
        return;
      }
      Object.assign(patch, { lateGraceMinutes: g, lateHalfDayUntilMinutes: h, maxRentalDays: md });
    }
    if (v.deposit !== init.deposit || v.cap !== init.cap) {
      const dep = v.deposit.trim() === '' ? null : parseBaht(v.deposit);
      const c = parseBaht(v.cap);
      if (v.deposit.trim() !== '' && dep === null) return setError('มัดจำไม่ถูกต้อง');
      if (c === null) return setError('เพดานส่วนลดไม่ถูกต้อง');
      Object.assign(patch, { depositNonGuest: dep, staffDiscountCap: c });
    }
    if (v.drawer !== init.drawer) {
      const dc = v.drawer.trim() === '' ? null : parseBaht(v.drawer);
      if (v.drawer.trim() !== '' && (dc === null || dc <= 0)) return setError('เพดานเงินสดในลิ้นชักไม่ถูกต้อง');
      patch.cashDrawerCap = dc;
    }
    if (v.warn !== init.warn) {
      const w = Number(v.warn);
      if (v.warn.trim() === '' || !Number.isInteger(w) || w < 0 || w > 365) return setError('เตือนล่วงหน้าใส่ 0–365 วัน');
      patch.expiryWarnDays = w;
    }
    if (!Object.keys(patch).length) return;
    setBusy(true);
    await run(() => api.patch('/v1/settings', patch), 'บันทึกกฎเช่าและเงินแล้ว', { remount: true });
    setBusy(false);
  }

  return (
    <>
      <form
        id="rules-form"
        className={`card ${f.form}`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 className={f.h2}>กฎเวลาและค่าคืนช้า</h2>
        <p className="muted" style={{ fontSize: 12.5 }}>
          ระบบเสนอค่าคืนช้าตามกฎนี้ตอนรับคืน · พนักงานแก้ได้แต่ต้องใส่เหตุผล
        </p>
        <Row title="ผ่อนผันและครึ่งวัน" hint="เลยไม่เกินผ่อนผัน = ไม่คิด · ไม่เกินช่วงครึ่งวัน = ครึ่งวัน">
          <div className={f.twoCol}>
            <label className="field">
              ผ่อนผัน (นาที)
              <input
                className="input"
                inputMode="numeric"
                value={v.grace}
                onChange={(e) => {
                  set('grace', true)(e);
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
                value={v.half}
                aria-invalid={halfError ? true : undefined}
                aria-describedby={halfError ? 'rules-half-err' : undefined}
                onChange={(e) => {
                  set('half', true)(e);
                  setHalfError(null);
                }}
              />
              {halfError && (
                <span id="rules-half-err" className={f.fieldErr}>
                  {halfError}
                </span>
              )}
            </label>
          </div>
          <div className={f.example} aria-live="polite">
            <b>{exampleTitle}</b>
            <ul>
              {[30, 100, 240, 300, 1500].map((m) => (
                <li key={m}>
                  เลย {hm(m)} → <b>{baht(lateFeeExample(perDay, m, g, h))}</b>
                </li>
              ))}
            </ul>
          </div>
        </Row>
        <Row title="เช่าได้นานสุด" hint="ว่าง = ไม่จำกัด">
          <label className="field">
            เช่าได้นานสุด (วัน)
            <input className="input" inputMode="numeric" value={v.maxDays} onChange={set('maxDays', true)} />
          </label>
        </Row>

        <h2 className={f.h2}>เงิน</h2>
        <Row title="มัดจำลูกค้าที่ไม่ใช่คู่ค้า" hint="ว่าง = ยังไม่ตั้ง">
          <label className="field">
            มัดจำลูกค้านอกโรงแรม (บาท)
            <input className="input" inputMode="decimal" value={v.deposit} onChange={set('deposit')} />
          </label>
        </Row>
        <Row title="เพดานส่วนลดของพนักงาน" hint="ส่วนลดเกินเพดาน พนักงานทำเองไม่ได้ ต้องให้เจ้าของทำ">
          <label className="field">
            เพดานส่วนลดของพนักงาน (บาท ต่อครั้ง)
            <input className="input" inputMode="decimal" required value={v.cap} onChange={set('cap')} />
          </label>
        </Row>
        <Row title="เงินสดในลิ้นชักไม่ควรเกิน" hint="ใช้ในรายงานความเสี่ยง · ว่าง = ไม่ใช้">
          <label className="field">
            เพดานเงินสดในลิ้นชัก (บาท)
            <input className="input" inputMode="decimal" value={v.drawer} onChange={set('drawer')} />
          </label>
        </Row>

        <h2 className={f.h2}>รถ</h2>
        <Row title="เตือน พ.ร.บ./ภาษีล่วงหน้า" hint="หน้าซ่อมบำรุงและรายงานความเสี่ยงเตือนก่อนหมดกี่วัน">
          <label className="field">
            เตือนล่วงหน้า (วัน)
            <input className="input" inputMode="numeric" value={v.warn} onChange={set('warn', true)} />
          </label>
        </Row>
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}
      </form>
      <SaveBar
        dirty={dirty}
        busy={busy}
        formId="rules-form"
        onReset={() => {
          setV(init);
          setError(null);
          setHalfError(null);
        }}
      />
    </>
  );
}

function StaffLimits({ staff, cap, run }: { staff: SettingsResponse['staff']; cap: number; run: Run }) {
  // ยังไม่มีพนักงาน (มีแต่เจ้าของซึ่งไม่มีเพดาน) = ไม่มีอะไรให้ตั้ง · ไม่แสดงตาราง (เจ้าของ 27 พ.ย.)
  const others = staff.filter((m) => m.role !== 'owner');
  if (others.length === 0) return null;
  const custom = others.filter((m) => m.discountLimit !== null).length;
  return (
    <Fold
      title="เพดานส่วนลดรายคน"
      summary={custom ? `ตั้งเฉพาะ ${custom} คน · ที่เหลือใช้ค่าของร้าน ${baht(cap)}` : `ทุกคนใช้ค่าของร้าน ${baht(cap)} · กดเพื่อตั้งรายคน`}
      defaultOpen={custom > 0}
    >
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
            {others.map((m) => (
              <tr key={m.userId}>
                <td>
                  <b>{m.displayName}</b> <span className="muted">{m.username}</span>
                </td>
                <td data-label="สิทธิ์">
                  <span className="badge badge-neutral">{ROLE_LABEL[m.role]}</span>
                </td>
                <td data-label="เพดานส่วนลด">
                  <LimitEditor m={m} cap={cap} run={run} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span className="muted" style={{ fontSize: 12.5 }}>
        ว่าง = ใช้ค่าของร้าน ({baht(cap)}) · เจ้าของไม่มีเพดาน
      </span>
    </Fold>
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
      <input id={`lim-${m.userId}`} className="input" inputMode="decimal" placeholder={`ค่าร้าน ${baht(cap)}`} value={v} onChange={(e) => setV(moneyInput(e.target.value))} />
      <button className="btn btn-sm">บันทึก</button>
    </form>
  );
}
