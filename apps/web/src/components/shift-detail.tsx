'use client';

import { emptyReason, ReasonPicker, reasonPayload, reasonReady, type ReasonValue } from '@/components/reason-picker';
import Link from 'next/link';
import { useState } from 'react';
import { useLoad } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import type { Shift } from '@/lib/api-owner';
import { baht, dateTimeText, timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { Busy } from '@/components/busy';
import { TextArea } from '@/components/fields';

/**
 * รายละเอียดกะ (FIX-DAY-11b · ใช้ในภาพรวมร้านด้วย)
 * ทุกรายการเงินสดของกะ รวมกัน = เงินที่ควรมี · ลิงก์ไปบิล/สัญญา · เจ้าของเปิดกะที่ปิดแล้วใหม่ได้พร้อมเหตุผล
 */
export function ShiftDetail({ id, data, canReopen, onChanged }: { id: string; data?: Shift; canReopen?: boolean; onChanged?: () => void }) {
  // data = กะจากคำตอบเดียวกับตัวเลขบนการ์ด (ภาพรวมร้าน) · ไม่โหลดซ้ำ ยอดจึงตรงกันเสมอ (Codex B2/B3 ข้อ 6)
  const given = !!data;
  const s = useLoad(() => (given ? Promise.resolve(null) : api.get<Shift>(`/v1/shifts/${id}`).then((r) => r.data)), [id, given]);
  if (!data && s.error) return <div className="alert alert-danger" role="alert">{s.error}</div>;
  const sh = data ?? s.data;
  if (!sh) return <p className="muted">กำลังโหลด…</p>;
  const sum = sh.lines.reduce((t, l) => t + l.amount, 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p style={{ fontSize: 14 }}>
        <b>กะของ{sh.userName}</b> · เปิด {dateTimeText(sh.openedAt)}
        {sh.closedAt ? ` · ปิด ${timeText(sh.closedAt)}` : ' · เปิดอยู่'}
      </p>
      <div className="scroll-x">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">เวลา</th>
              <th scope="col">รายการ</th>
              <th scope="col" style={{ textAlign: 'right' }}>
                บาท
              </th>
            </tr>
          </thead>
          <tbody>
            {sh.lines.map((l, i) => (
              <tr key={i}>
                <td>{timeText(l.at)}</td>
                <td>{l.billId ? <Link href={`/bills/${l.billId}`}>{l.label}</Link> : l.rentalId ? <Link href={`/rentals/${l.rentalId}`}>{l.label}</Link> : l.label}</td>
                <td style={{ textAlign: 'right' }}>{baht(l.amount)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" colSpan={2}>
                รวม = เงินที่ควรมี
              </th>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{baht(sum)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        ไม่รวม PromptPay / โอน / บัตร
      </p>
      {sh.closedAt && (
        <p style={{ fontSize: 14 }}>
          นับได้ {baht(sh.countedCash ?? 0)} · ควรมี {baht(sh.expectedCash)} ·{' '}
          <b>{sh.difference ? `${sh.difference < 0 ? 'ขาด' : 'เกิน'} ${baht(Math.abs(sh.difference))}` : 'ตรง'}</b>
          {sh.note ? <span className="muted"> · เหตุผล “{sh.note}”</span> : null}
          {sh.floatLeft !== null ? <span className="muted"> · เงินทอนที่ทิ้งไว้ {baht(sh.floatLeft)}</span> : null}
        </p>
      )}
      {sh.reopenedAt && (
        <p className="muted" style={{ fontSize: 13 }}>
          เคยเปิดใหม่ {dateTimeText(sh.reopenedAt)} · {sh.reopenReason}
        </p>
      )}
      {canReopen && sh.closedAt && (
        <Reopen
          id={sh.id}
          name={sh.userName}
          onDone={() => {
            if (!given) void s.reload();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

function Reopen({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReasonValue>(emptyReason);
  const [error, setError] = useState<string | null>(null);
  // error ของ server (ไม่ใช่ช่องเหตุผลผิด) แยกจาก error ของช่อง
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
        เปิดกะใหม่
      </button>
    );
  }
  async function submit() {
    if (!reasonReady(reason)) return setError('เลือกหรือพิมพ์เหตุผล (บังคับ)');
    setBusy(true);
    setError(null);
    setServerError(null);
    try {
      await api.post(`/v1/shifts/${id}/reopen`, reasonPayload(reason));
      setOpen(false);
      onDone();
    } catch (e) {
      setServerError(
        e instanceof ApiError && e.code === 'shift_already_open' ? `${name}ยังมีกะที่เปิดอยู่ · ให้${name}ปิดกะนั้นก่อน แล้วค่อยเปิดกะนี้ใหม่` : messageFor(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="alert alert-warn" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <b>เปิดกะของ{name}ใหม่</b>
      <span style={{ fontSize: 13 }}>
        ผลที่จะเกิด: กะกลับเป็น “เปิดอยู่” · {name}ต้องนับและปิดใหม่ · ค่าเดิมเก็บในประวัติ แก้ไม่ได้ · บันทึกเป็นรายการเสี่ยง
      </span>
      <div className="field">
        <ReasonPicker
          kind="shift_reopen"
          label="เหตุผล (บังคับ)"
          value={reason}
          onChange={(v) => {
            setReason(v);
            setError(null);
          }}
        />
        {error && (
          <span id={`reopen-${id}-err`} className="field-error">
            {error}
          </span>
        )}
      </div>
      {serverError && (
        <span role="alert" style={{ fontSize: 13, fontWeight: 600 }}>
          เปิดกะใหม่ไม่ได้ · {serverError}
        </span>
      )}
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>
          ยกเลิก
        </button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void submit()}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'เปิดกะใหม่'}
        </button>
      </span>
    </div>
  );
}
