'use client';

import { useState } from 'react';
import { Skeleton } from '@/components/motion';
import { countDirty, SaveBar } from '@/components/save-bar';
import { Notice, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrgSettings } from '@/lib/api-p2';
import { Row } from '../form-row';
import f from '../settings-form.module.css';
import { useShopSettings, type Run } from '../use-settings';

/** ตั้งค่า · เอกสารและความปลอดภัย (ช่วง 5 · ย้ายออกจากกฎร้าน) · เจ้าของเท่านั้น */
export default function SecuritySettingsPage() {
  const { isOwner, data, notice, run } = useShopSettings();
  if (!isOwner) {
    return (
      <div className={f.page}>
        <PageHeader title="เอกสารและความปลอดภัย" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของร้านเท่านั้น</div>
      </div>
    );
  }
  const d = data.data;
  return (
    <div className={f.page}>
      <PageHeader kicker="ตั้งค่า · เจ้าของเท่านั้น · ทุกการเปลี่ยนแปลงเข้าประวัติการใช้งาน" title="เอกสารและความปลอดภัย" />
      <Notice notice={notice ?? (data.error ? { kind: 'danger', text: data.error } : null)} />
      {!d && !data.error && <Skeleton h={220} />}
      {d && <SecurityForm key={`${d.settings.docRetentionDays}-${d.settings.idleLockMinutes}`} s={d.settings} run={run} />}
    </div>
  );
}

function SecurityForm({ s, run }: { s: OrgSettings; run: Run }) {
  const init = { retention: String(s.docRetentionDays), idle: String(s.idleLockMinutes) };
  const [v, setV] = useState(init);
  // กรอกผิดแจ้งตรงช่อง (FIX-SET-02a) · ช่วงเดียวกับ server
  const [fe, setFe] = useState<{ retention?: string; idle?: string }>({});
  const [busy, setBusy] = useState(false);
  return (
    <>
      <form
        id="security-form"
        className={`card ${f.form}`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const r = Number(v.retention);
          const i = Number(v.idle);
          const next = {
            retention: v.retention.trim() === '' || !Number.isInteger(r) || r < 1 || r > 3650 ? 'ใส่ 1–3650 วัน' : undefined,
            idle: v.idle.trim() === '' || !Number.isInteger(i) || i < 1 || i > 240 ? 'ใส่ 1–240 นาที' : undefined,
          };
          setFe(next);
          if (next.retention || next.idle) {
            document.getElementById(next.retention ? 'sec-retention' : 'sec-idle')?.focus();
            return;
          }
          setBusy(true);
          void run(() => api.patch('/v1/settings', { docRetentionDays: r, idleLockMinutes: i }), 'บันทึกการตั้งค่าความปลอดภัยแล้ว').finally(() => setBusy(false));
        }}
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          รูปพาสปอร์ต/ใบขับขี่ลบเองเมื่อครบกำหนด (PDPA) · ลบแล้วกู้คืนไม่ได้
        </p>
        <Row title="เก็บรูปเอกสาร" hint="นับจากวันคืนรถครั้งล่าสุด">
          <label className="field">
            ลบรูปเอกสารหลังคืนรถ (วัน)
            <input
              id="sec-retention"
              className="input"
              inputMode="numeric"
              value={v.retention}
              aria-invalid={fe.retention ? true : undefined}
              aria-describedby={fe.retention ? 'sec-retention-err' : 'sec-retention-hint'}
              onChange={(e) => {
                setV((x) => ({ ...x, retention: e.target.value.replace(/\D/g, '') }));
                setFe((x) => ({ ...x, retention: undefined }));
              }}
            />
            {fe.retention ? (
              <span id="sec-retention-err" className={f.fieldErr}>
                {fe.retention}
              </span>
            ) : (
              <span id="sec-retention-hint" className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
                ใส่ 1–3650 วัน · รูปพาสปอร์ตลบภายใน 30 วันหลังคืนรถเสมอ แม้ตั้งนานกว่านี้
              </span>
            )}
          </label>
        </Row>
        <Row title="ล็อกหน้าจอ" hint="เครื่องที่วางทิ้งไว้ล็อกเอง ต้องใส่รหัสใหม่">
          <label className="field">
            ล็อกหน้าจอเมื่อไม่ได้แตะ (นาที)
            <input
              id="sec-idle"
              className="input"
              inputMode="numeric"
              value={v.idle}
              aria-invalid={fe.idle ? true : undefined}
              aria-describedby={fe.idle ? 'sec-idle-err' : undefined}
              onChange={(e) => {
                setV((x) => ({ ...x, idle: e.target.value.replace(/\D/g, '') }));
                setFe((x) => ({ ...x, idle: undefined }));
              }}
            />
            {fe.idle && (
              <span id="sec-idle-err" className={f.fieldErr}>
                {fe.idle}
              </span>
            )}
          </label>
        </Row>
      </form>
      <SaveBar
        dirty={countDirty(v, init)}
        busy={busy}
        formId="security-form"
        onReset={() => {
          setV(init);
          setFe({});
        }}
      />
    </>
  );
}
