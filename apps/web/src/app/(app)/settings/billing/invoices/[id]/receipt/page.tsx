'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageSkeleton } from '@/components/motion';
import { Notice, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { PlatformInvoice } from '@/lib/api-owner';
import { baht, dateText } from '@/lib/format';

/**
 * ใบรับเงินค่าบริการระบบ (Q5: "ใบรับเงิน" · ไม่ใช่ใบกำกับภาษี) · พิมพ์/บันทึกเป็น PDF จากเบราว์เซอร์ (ฟรี)
 * แสดงเฉพาะบิลที่ตรวจเงินเข้าครบแล้ว
 */
export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const inv = useLoad(() => api.get<PlatformInvoice>(`/v1/billing/invoices/${id}`).then((r) => r.data), [id]);
  if (inv.error) return <Notice notice={{ kind: 'danger', text: inv.error }} />;
  if (!inv.data) return <PageSkeleton />;
  const d = inv.data;
  if (d.status !== 'paid') return <Notice notice={{ kind: 'warn', text: 'บิลนี้ยังไม่ได้ชำระครบ · ใบรับเงินออกได้เมื่อทีมงานตรวจเงินเข้าแล้ว' }} />;
  const active = d.payment.confirmations.filter((c) => c.status === 'active');
  return (
    <div style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="no-print" style={{ display: 'flex', gap: 8 }}>
        <Link className="btn btn-sm" href={`/settings/billing/invoices/${d.id}`}>
          ‹ กลับ
        </Link>
        <button className="btn btn-sm btn-primary" onClick={() => window.print()}>
          พิมพ์ / บันทึกเป็น PDF
        </button>
      </div>
      <section className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>ใบรับเงิน</h1>
        <p style={{ margin: 0 }}>
          ผู้รับเงิน: {d.provider ?? 'ทีมผู้ให้บริการ'}
          <br />
          อ้างอิงใบแจ้งค่าบริการ {d.number} · เดือน {d.period}
        </p>
        <table className="table">
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.description}</td>
                <td style={{ textAlign: 'right' }}>{baht(l.amount)}</td>
              </tr>
            ))}
            <tr>
              <td>
                <b>รับเงินแล้ว</b>
              </td>
              <td style={{ textAlign: 'right' }}>
                <b>{baht(d.total)}</b>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          รับเงิน {active.map((c) => `${baht(c.amount)} (${dateText(c.at)})`).join(' · ')} · ชำระครบ {d.paidAt ? dateText(d.paidAt) : ''} · เอกสารนี้ไม่ใช่ใบกำกับภาษี
        </p>
      </section>
    </div>
  );
}
