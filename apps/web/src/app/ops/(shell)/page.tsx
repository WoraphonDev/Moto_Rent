'use client';

import Link from 'next/link';
import { useOpsLoad } from '@/components/ops-me';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { baht, type OpsOverview } from '@/lib/api-ops';
import { OPS_ICON, opsIcon } from '@/components/ops-icons';
import { OpsEmpty, OpsHead } from '@/components/ops-ui';
import styles from '../ops.module.css';

/**
 * PLT-02 · ภาพรวมแพลตฟอร์ม · ทุกตัวเลขมีนิยามใต้ตัวเลขและกดไปรายการได้
 * ไม่มี MRR / แพ็กเกจ / ช่วงทดลอง (ขัด ADR 0002)
 * การ์ดบิล/เรื่องช่วยเหลือ/แจ้งเตือน มาพร้อมชุด B5–B8 (ยังไม่แสดงตัวเลขแทน)
 */
export default function OpsOverviewPage() {
  const { data, error, reload } = useOpsLoad(() => api.get<OpsOverview>('/v1/ops/overview').then((r) => r.data));
  const month = new Date().toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });

  const todo = data
    ? [
        { n: data.invoices.awaitingCheck, href: '/ops/payments', t: 'ตรวจการแจ้งโอน', s: 'จับคู่กับรายการเงินเข้าจาก statement ธนาคาร', tone: 'badge-warn' },
        { n: data.invoices.openCases, href: '/ops/support', t: 'เรื่องช่วยเหลือที่ยังไม่ปิด', s: 'รวมโต้แย้งยอดบิล', tone: 'badge-warn' },
        { n: data.invoices.overdue, href: '/ops/receivables', t: 'บิลเลยกำหนด', s: 'ส่งเตือนการชำระได้จากหน้ายอดค้าง', tone: 'badge-danger' },
        { n: data.notReady.count, href: '/ops/shops?ready=not_ready', t: 'ร้านยังไม่พร้อมปล่อยรถ', s: 'ช่วยแนะนำขั้นที่ยังขาด', tone: 'badge-info' },
      ].filter((x) => x.n > 0)
    : [];
  const hot = (n: number) => (n > 0 ? '' : undefined);

  return (
    <>
      <OpsHead
        title="ภาพรวมแพลตฟอร์ม"
        sub={new Date().toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
        actions={
          <button type="button" className="btn" onClick={reload}>
            รีเฟรช
          </button>
        }
      />
      {error && <LoadFailed what="ภาพรวม" error={error} onRetry={reload} />}
      {!data && !error && <div className="skeleton" style={{ height: 140 }} />}
      {data && data.shops.total === 0 && (
        <div className="card">
          <OpsEmpty title="ยังไม่มีร้านในระบบ" sub="ร้านสมัครเองที่หน้าสมัคร · ทีมงานไม่สร้างร้านแทน" />
        </div>
      )}
      {data && data.shops.total > 0 && (
        <>
          <div className={styles.kpis}>
            <Link href="/ops/shops?status=active" className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>ร้านใช้งานอยู่</span>
              <span className={styles.kpiValue}>{data.shops.active}</span>
              <span className={styles.kpiSub}>
                ระงับ {data.shops.suspended} · ปิด {data.shops.closed}
              </span>
              <span className={styles.kpiDef}>นิยาม: นับร้านตามสถานะ</span>
            </Link>
            <Link href="/ops/shops?ready=not_ready" className={`card ${styles.kpi}`} data-hot={hot(data.notReady.count)}>
              <span className={styles.kpiLabel}>
                ยังไม่พร้อมปล่อยรถ {data.notReady.count > 0 && <span className="badge badge-warn">ต้องดู</span>}
              </span>
              <span className={styles.kpiValue}>{data.notReady.count}</span>
              <span className={styles.kpiSub}>
                {data.notReady.sample.length ? data.notReady.sample.map((s) => `${s.name} · ${s.readiness}/5`).join(', ') : 'ทุกร้านพร้อมแล้ว'}
              </span>
              <span className={styles.kpiDef}>นิยาม: ร้านที่ใช้งานอยู่ ยังไม่เคยปล่อยรถ และขั้นเตรียมร้านไม่ครบ</span>
            </Link>
            <Link href="/ops/shops" className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>ปล่อยรถที่นับ เดือนนี้</span>
              <span className={styles.kpiValue}>{data.releasesMonth.count} คัน</span>
              <span className={styles.kpiSub}>
                {month} · {baht(data.releasesMonth.amount)} บาท
              </span>
              <span className={styles.kpiDef}>นิยาม: ปล่อยรถ − ยกเลิกภายใน 15 นาที ทุกร้าน ตามเขตเวลาของแต่ละร้าน</span>
            </Link>
            <Link href="/ops/payments" className={`card ${styles.kpi}`} data-hot={hot(data.invoices.awaitingCheck)}>
              <span className={styles.kpiLabel}>
                บิลรอตรวจเงิน {data.invoices.awaitingCheck > 0 && <span className="badge badge-warn">ต้องดู</span>}
              </span>
              <span className={styles.kpiValue}>{data.invoices.awaitingCheck}</span>
              <span className={styles.kpiDef}>นิยาม: บิลที่มีการแจ้งโอนแต่ยังไม่ยืนยันกับบัญชีธนาคาร</span>
            </Link>
            <Link href="/ops/receivables" className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>บิลเลยกำหนด</span>
              <span className={styles.kpiValue}>{data.invoices.overdue}</span>
              <span className={styles.kpiDef}>นิยาม: บิลรอชำระที่เลย 15 วันหลังออกบิล (Q7)</span>
            </Link>
            <Link href="/ops/support" className={`card ${styles.kpi}`}>
              <span className={styles.kpiLabel}>เรื่องช่วยเหลือที่ยังไม่ปิด</span>
              <span className={styles.kpiValue}>{data.invoices.openCases}</span>
              <span className={styles.kpiDef}>นิยาม: เรื่องจากร้าน (รวมโต้แย้งยอดบิล) ที่ยังไม่ปิด</span>
            </Link>
          </div>
          <section className="card" aria-labelledby="todo-h">
            <div className="card-head">
              <h2 id="todo-h">ต้องทำตอนนี้</h2>
            </div>
            {todo.length === 0 ? (
              <OpsEmpty title="ไม่มีงานค้าง" sub="ไม่มีการแจ้งโอนรอตรวจ เรื่องช่วยเหลือ บิลเลยกำหนด หรือร้านที่ยังไม่พร้อม" />
            ) : (
              <ul className={styles.rows}>
                {todo.map((x) => (
                  <li key={x.href}>
                    <span className={`badge ${x.tone}`}>{x.n}</span>
                    <Link href={x.href} className={styles.grow} style={{ color: 'inherit', textDecoration: 'none' }}>
                      <b>{x.t}</b>
                      <small>{x.s}</small>
                    </Link>
                    <span className={styles.chev} aria-hidden="true">
                      {opsIcon(OPS_ICON.chev)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <p className={styles.note}>ทีมงานเห็นเฉพาะข้อมูลระดับร้าน ไม่เห็นลูกค้า สัญญา บิลค่าเช่า หรือพาสปอร์ต · ทุกการเปิดดูถูกบันทึกในประวัติการกระทำ</p>
    </>
  );
}
