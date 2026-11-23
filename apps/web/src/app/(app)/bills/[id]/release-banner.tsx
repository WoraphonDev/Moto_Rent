'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Rental } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { listQueued, OUTBOX_EVENT } from '@/lib/offline';

type State =
  | { kind: 'waiting' }
  | { kind: 'failed'; text: string }
  | { kind: 'checking' }
  | { kind: 'unconfirmed' }
  | { kind: 'released' }
  | { kind: 'notReleased' };

const RELEASE = /^\/v1\/rentals\/([^/]+)\/release$/;

/**
 * ป้ายปล่อยรถตอนเน็ตหลุด (?released=offline) บนหน้าบิล · FIX-DAY-03 + ข้อแก้ B1 หลัง Codex review ข้อ 2 (V1B1PayFix)
 * หายจากกล่องรอส่ง ≠ สำเร็จ · "ปล่อยรถแล้ว" ขึ้นเมื่อสัญญาบอกว่าปล่อยแล้วจริงเท่านั้น · ถูกปฏิเสธ = แดง + ลิงก์สัญญา
 */
export function ReleaseBanner({ rentalId: given }: { rentalId: string | null }) {
  const [rentalId, setRentalId] = useState<string | null>(given);
  const [state, setState] = useState<State>({ kind: 'checking' });

  const confirm = useCallback(async (id: string) => {
    try {
      const { data } = await api.get<Rental>(`/v1/rentals/${id}`);
      setState(data.releasedAt ? { kind: 'released' } : { kind: 'notReleased' });
    } catch {
      setState({ kind: 'unconfirmed' });
    }
  }, []);

  const sync = useCallback(async () => {
    const items = (await listQueued().catch(() => [])).filter((i) => {
      const m = RELEASE.exec(i.path);
      return !!m && (!rentalId || m[1] === rentalId);
    });
    const id = rentalId ?? (items[0] ? RELEASE.exec(items[0].path)![1]! : null);
    if (id && id !== rentalId) setRentalId(id);
    const bad = items.find((i) => i.failed);
    if (bad) return setState({ kind: 'failed', text: messageFor(new ApiError(bad.failed!.status, bad.failed!.code)) });
    if (items.some((i) => !i.failed)) return setState({ kind: 'waiting' });
    if (id) return confirm(id);
    setState({ kind: 'unconfirmed' });
  }, [rentalId, confirm]);

  useEffect(() => {
    void sync();
    window.addEventListener(OUTBOX_EVENT, sync);
    return () => window.removeEventListener(OUTBOX_EVENT, sync);
  }, [sync]);

  const link = rentalId && (
    <Link className="btn btn-sm" href={`/rentals/${rentalId}`}>
      เปิดสัญญาเพื่อแก้
    </Link>
  );

  switch (state.kind) {
    case 'checking':
      return null;
    case 'waiting':
      return (
        <div className="alert alert-warn" role="status">
          <span>
            <b>ปล่อยรถรอส่ง · ยังไม่ยืนยันกับระบบ</b> · บันทึกการปล่อยรถไว้ในเครื่องแล้ว จะส่งเองเมื่อเน็ตกลับมา · ดูรายการรอส่งที่แถบด้านบน
          </span>
        </div>
      );
    case 'failed':
      return (
        <div className="alert alert-danger" role="alert" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <b>ปล่อยรถไม่สำเร็จ · รถยังไม่ออกในระบบ</b>
          <span>คำสั่งปล่อยรถที่รอส่งถูกปฏิเสธ: {state.text} · ยังไม่คิดค่าบริการ</span>
          {link}
        </div>
      );
    case 'unconfirmed':
      return (
        <div className="alert alert-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <span>
            <b>ส่งคำสั่งปล่อยรถแล้ว · ยังยืนยันกับสัญญาไม่ได้</b> · โหลดสัญญาไม่ได้ (เน็ตยังไม่นิ่ง)
          </span>
          {rentalId && (
            <button type="button" className="btn btn-sm" onClick={() => void confirm(rentalId)}>
              ตรวจอีกครั้ง
            </button>
          )}
        </div>
      );
    case 'notReleased':
      return (
        <div className="alert alert-danger" role="alert" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <b>ยังไม่ได้ปล่อยรถในระบบ</b>
          <span>คำสั่งปล่อยรถไม่อยู่ในกล่องรอส่งแล้ว แต่สัญญายังไม่ขึ้นว่าออก · เปิดสัญญาแล้วกดปล่อยรถอีกครั้ง</span>
          {link}
        </div>
      );
    case 'released':
      return (
        <div className="alert alert-ok" role="status">
          ปล่อยรถแล้ว · ยืนยันกับระบบ
        </div>
      );
  }
}
