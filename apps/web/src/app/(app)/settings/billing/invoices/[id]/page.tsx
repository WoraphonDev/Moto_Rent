'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageSkeleton } from '@/components/motion';
import { useMe } from '@/components/shell';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { PlatformInvoice } from '@/lib/api-owner';
import { baht, dateText } from '@/lib/format';
import { DisputeSection } from './dispute-section';
import { PaySection } from './pay-section';

const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const monthLong = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${(y ?? 0) + 543}`;
};

/**
 * BIL-02 · ใบแจ้งค่าบริการ (Q5 ชื่อเอกสาร) · ยอดตรึงตอนออกบิล ร้านแก้ไม่ได้
 * จ่ายด้วย PromptPay / แจ้งโอน (B6) · โต้แย้งยอด (B8 BIL-04)
 */
export default function PlatformInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const inv = useLoad(() => api.get<PlatformInvoice>(`/v1/billing/invoices/${id}`).then((r) => r.data), [id]);
  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'หน้านี้สำหรับเจ้าของร้านและผู้จัดการ' }} />;
  if (inv.error) return <Notice notice={{ kind: 'danger', text: inv.error }} />;
  if (!inv.data) return <PageSkeleton />;
  const d = inv.data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 720 }}>
      <Link href="/settings/billing" className="muted">
        ‹ ค่าบริการระบบ
      </Link>
      <PageHeader
        kicker={`ใบแจ้งค่าบริการ · ${monthLong(d.period)}`}
        title={
          <>
            {d.number}{' '}
            <span className={`badge ${d.status === 'paid' ? 'badge-ok' : d.status === 'issued' ? 'badge-warn' : 'badge-neutral'}`}>
              {d.status === 'paid' ? 'ชำระแล้ว' : d.status === 'issued' ? 'รอชำระ' : 'ไม่มียอดต้องจ่าย'}
            </span>
          </>
        }
      />
      <section className="card">
        <div className="card-head">
          <h2>รายการ</h2>
          <a className="btn btn-sm" href={`/api/v1/billing/invoices/${d.id}/usage.csv`} download>
            ดูทุกรายการ (CSV)
          </a>
        </div>
        <table className="table">
          <tbody>
            {d.lines.length === 0 && (
              <tr>
                <td className="muted">ไม่มีรายการ</td>
                <td />
              </tr>
            )}
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.description}
                  {l.kind === 'adjustment' && l.reason && (
                    <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                      {l.reference ? `${l.reference} · ` : ''}
                      {l.reason}
                    </span>
                  )}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{baht(l.amount)}</td>
              </tr>
            ))}
            <tr>
              <td>
                <b>ยอดสุทธิ</b>
              </td>
              <td style={{ textAlign: 'right' }}>
                <b>{baht(d.total)}</b>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: 12, padding: '0 16px 12px' }}>
          ออก {dateText(d.issuedAt)} · ครบกำหนด {dateText(d.dueAt)} · ผู้ออก: {d.provider ?? 'ทีมผู้ให้บริการ (ยังไม่ได้ตั้งชื่อบนเอกสาร)'} · ยอดมาจากรายการ {d.usageCount} รายการที่ตรึงไว้ตอนออกบิล ร้านแก้ไม่ได้ · ต่อเวลาไม่คิดค่าบริการ
        </p>
      </section>
      <PaySection inv={d} onChange={(next) => inv.setData(next)} canReport={me.role === 'owner'} />
      {d.status !== 'zero' && <DisputeSection invoiceId={d.id} total={d.total} canDispute={me.role === 'owner'} />}
    </div>
  );
}
