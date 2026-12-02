'use client';

import { useMemo, useState } from 'react';
import { useMe } from '@/components/shell';
import Link from 'next/link';
import { Segmented, Skeleton, useShowMore } from '@/components/motion';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { RiskReport } from '@/lib/api-risk';
import type { ReportSummary } from '@/lib/api-p2';
import { baht, dateText, LINE_LABEL, METHOD_LABEL } from '@/lib/format';
import styles from './reports.module.css';
import { RiskTab } from './risk-tab';
import { DateInput } from '@/components/date-input';

type Preset = 'today' | '7d' | 'month' | 'custom';

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function rangeFor(p: Exclude<Preset, 'custom'>): [string, string] {
  const now = new Date();
  if (p === 'today') return [ymd(now), ymd(now)];
  if (p === '7d') {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return [ymd(s), ymd(now)];
  }
  return [ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(now)];
}

const CHANNEL_LABEL: Record<string, string> = { walk_in: 'หน้าร้าน', hotel: 'โรงแรม', booking_page: 'จองออนไลน์', marketplace: 'Marketplace' };

type Q = 'money' | 'fleet' | 'customers' | 'cost' | 'risk';

/**
 * รายงาน แบบ A (mock reports · การ์ดคำถามเป็นแท็บ)
 * 5 การ์ด: เงิน · รถ · ลูกค้า · ค่าใช้จ่าย · มีอะไรน่าห่วง? (ใบที่ 5 เจ้าของเท่านั้น · ผู้จัดการเห็น 4 ใบ)
 * เนื้อหาแต่ละแท็บ: ส่วนหลัก 2/3 + "สรุปให้" 1/3 · ตัวเลขจริงจากระบบ
 */
export default function ReportsPage() {
  const { me } = useMe();
  const allowed = me.role === 'owner' || me.role === 'manager';
  const isOwner = me.role === 'owner';
  const [q, setQ] = useState<Q>('money');
  const [preset, setPreset] = useState<Preset>('month');
  const [[from, to], setRange] = useState<[string, string]>(() => rangeFor('month'));
  const report = useLoad(() => (allowed ? api.get<ReportSummary>(`/v1/reports/summary?from=${from}&to=${to}`).then((r) => r.data) : Promise.resolve(null)), [from, to, allowed]);
  const months = useMemo(() => {
    const d = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
    });
  }, []);
  const [riskMonth, setRiskMonth] = useState(months[0]!);
  // ข้อมูลรายพนักงาน · เจ้าของเท่านั้น (ผู้จัดการไม่เรียก ไม่เพิ่มสิทธิ์)
  const risk = useLoad(() => (isOwner ? api.get<RiskReport>(`/v1/risk/report?month=${riskMonth}`).then((r) => r.data) : Promise.resolve(null)), [isOwner, riskMonth]);
  const assetRows = useShowMore(report.data?.assets ?? [], 8);

  if (!allowed) {
    return (
      <div className={styles.page}>
        <PageHeader title="รายงาน" />
        <div className="alert alert-warn">หน้านี้สำหรับเจ้าของและผู้จัดการเท่านั้น</div>
      </div>
    );
  }

  const r = report.data;
  const cards: Array<{ id: Q; question: string; value: string; sub: string; tone?: 'bad' }> = [
    { id: 'money', question: 'ได้เงินเท่าไร', value: r ? baht(r.totals.revenue) : '…', sub: r ? `เงินเข้าจริง ${baht(r.totals.payments)}` : '' },
    { id: 'fleet', question: 'รถคันไหนคุ้ม', value: r ? `${r.totals.avgUtilizationPct}%` : '…', sub: 'อัตราใช้รถเฉลี่ย' },
    { id: 'customers', question: 'ลูกค้ามาจากไหน', value: r ? `${r.totals.rentals} สัญญา` : '…', sub: r ? `แขกที่พัก ${r.channels.hotelGuests} · นอก ${r.channels.nonHotel}` : '' },
    { id: 'cost', question: 'จ่ายไปกับอะไร', value: r ? baht(r.totals.maintenanceCost) : '…', sub: 'ค่าซ่อมในช่วงนี้' },
    ...(isOwner
      ? [{ id: 'risk' as const, question: 'มีอะไรน่าห่วง?', value: risk.data ? `${risk.data.summary.high} เรื่องสูง` : '…', sub: risk.data ? `กลาง ${risk.data.summary.medium} เรื่อง · ${riskMonth === months[0] ? 'เดือนนี้' : new Date(`${riskMonth}-01T00:00:00`).toLocaleDateString('th-TH', { month: 'short', year: 'numeric' })}` : '', tone: risk.data?.summary.high ? ('bad' as const) : undefined }]
      : []),
  ];
  const best = r && r.assets.length ? r.assets.reduce((b, x) => (x.profit > b.profit ? x : b), r.assets[0]!) : null;
  const worst = r && r.assets.length ? r.assets.reduce((b, x) => (x.profit < b.profit ? x : b), r.assets[0]!) : null;
  const lowUse = r ? r.assets.filter((x) => x.utilizationPct < 20).length : 0;
  const costRows = r ? [...r.assets].filter((x) => x.maintenanceCost > 0).sort((a, b) => b.maintenanceCost - a.maintenanceCost) : [];
  const chMax = r ? Math.max(1, r.channels.hotelGuests, r.channels.nonHotel, ...r.channels.byChannel.map((c) => c.count)) : 1;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker={r ? `${dateText(r.range.from)} – ${dateText(r.range.to)} · เวลา ${r.range.timezone}` : 'รายได้ · เงินเข้า · รถคันไหนคุ้ม'}
        title="รายงาน"
        actions={
          <a className="btn" href={`/api/v1/reports/summary.csv?from=${from}&to=${to}`} download>
            ส่งออก Excel (CSV)
          </a>
        }
      />

      <div
        className={styles.qCards}
        role="tablist"
        aria-label="คำถามของรายงาน"
        onKeyDown={(e) => {
          if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const ids = cards.map((c) => c.id);
          const i = ids.indexOf(q);
          const next = e.key === 'Home' ? ids[0]! : e.key === 'End' ? ids[ids.length - 1]! : ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]!;
          setQ(next);
          (e.currentTarget.querySelector(`#q-${next}`) as HTMLElement | null)?.focus();
        }}
      >
        {cards.map((c) => (
          <button key={c.id} id={`q-${c.id}`} type="button" role="tab" aria-selected={q === c.id} tabIndex={q === c.id ? 0 : -1} aria-controls="q-panel" className={styles.qCard} data-tone={c.tone} onClick={() => setQ(c.id)}>
            <span>{c.question}</span>
            <b>{c.value}</b>
            <small>{c.sub}</small>
          </button>
        ))}
      </div>

      {q !== 'risk' && (
        <div className={styles.rangeBar}>
          <Segmented<Preset>
            label="ช่วงเวลา"
            value={preset}
            onChange={(k) => {
              setPreset(k);
              if (k !== 'custom') setRange(rangeFor(k));
            }}
            options={[
              { value: 'today', label: 'วันนี้' },
              { value: '7d', label: '7 วัน' },
              { value: 'month', label: 'เดือนนี้' },
              { value: 'custom', label: 'กำหนดเอง' },
            ]}
          />
          {preset === 'custom' && (
            <div className={styles.custom}>
              <label className="field">
                ตั้งแต่
                <DateInput className="input" value={from} max={to} onChange={(e) => e.target.value && setRange([e.target.value, to])} />
              </label>
              <label className="field">
                ถึง
                <DateInput className="input" value={to} min={from} onChange={(e) => e.target.value && setRange([from, e.target.value])} />
              </label>
            </div>
          )}
        </div>
      )}

      <div id="q-panel" role="tabpanel" aria-labelledby={`q-${q}`}>
        {q === 'risk' ? (
          risk.error ? (
            <Notice notice={{ kind: 'danger', text: risk.error }} />
          ) : !risk.data ? (
            <Skeleton h={280} />
          ) : (
            <RiskTab report={risk.data} month={riskMonth} months={months} onMonth={setRiskMonth} onChanged={risk.reload} />
          )
        ) : (
          <>
            <Notice notice={report.error ? { kind: 'danger', text: report.error } : null} />
            {!r && !report.error && <Skeleton h={280} />}
            {r && (
              <div className={styles.split}>
                <div className={styles.mainCol}>
                  {q === 'money' && (
                    <section className="card">
                      <div className="card-head">
                        <h2>รายได้รายวัน</h2>
                        <span className="muted" style={{ fontSize: 13 }}>
                          แท่ง = รายได้ · จุด = เงินเข้า
                        </span>
                      </div>
                      <div className="card-body">
                        {/* ช่วงที่ยังไม่มีรายได้/เงินเข้าเลย = กราฟเปล่า · บอกบรรทัดเดียวแทน */}
                        {r.daily.some((d) => d.revenue > 0 || d.payments > 0) ? (
                          <DailyChart daily={r.daily} />
                        ) : (
                          <Empty>ยังไม่มีรายได้ในช่วงนี้ · กราฟจะขึ้นเมื่อมีการปล่อยเช่าหรือรับเงิน</Empty>
                        )}
                      </div>
                    </section>
                  )}
                  {q === 'fleet' && (
                    <section className="card">
                      <div className="card-head">
                        <h2>รถแต่ละคัน · คุ้มไหม</h2>
                        <span className="muted" style={{ fontSize: 13 }}>
                          กำไร = รายได้ที่แบ่งลงคัน − ค่าซ่อม · อัตราใช้ = ชั่วโมงที่ถูกเช่า ÷ ชั่วโมงในช่วง ({r.range.hours} ชม.)
                        </span>
                      </div>
                      {r.assets.length === 0 ? (
                        <Empty>ยังไม่มีรถ</Empty>
                      ) : (
                        <div className="scroll-x">
                          <table className="table table-stack">
                            <thead>
                              <tr>
                                <th scope="col">รถ</th>
                                <th scope="col">รายได้</th>
                                <th scope="col">ค่าซ่อม</th>
                                <th scope="col">กำไร</th>
                                <th scope="col">อัตราใช้</th>
                              </tr>
                            </thead>
                            <tbody>
                              {assetRows.visible.map((x) => (
                                <tr key={x.assetId}>
                                  <td>
                                    <b>{x.code}</b> <span className="muted">{x.typeName}</span>
                                  </td>
                                  <td data-label="รายได้">{baht(x.revenue)}</td>
                                  <td data-label="ค่าซ่อม">{baht(x.maintenanceCost)}</td>
                                  <td data-label="กำไร">
                                    <b className={x.profit < 0 ? styles.neg : undefined}>{baht(x.profit)}</b>
                                    {x.profit < 0 && <span className="badge badge-danger" style={{ marginLeft: 6 }}>ขาดทุน</span>}
                                  </td>
                                  <td data-label="อัตราใช้">
                                    <span className={styles.util}>
                                      <span className={styles.utilBar} aria-hidden="true">
                                        <span className="motion-bar" style={{ width: `${Math.min(100, x.utilizationPct)}%` }} />
                                      </span>
                                      {x.utilizationPct}% {x.utilizationPct < 20 && <span className="badge badge-warn">วิ่งน้อย</span>}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {assetRows.more}
                    </section>
                  )}
                  {q === 'customers' && (
                    <section className="card card-body">
                      <h3 className={styles.h3}>ลูกค้ามาจากไหน (จำนวนสัญญา)</h3>
                      <ul className={styles.hbars}>
                        {[
                          { k: 'hotel', label: 'แขกที่พัก', n: r.channels.hotelGuests },
                          { k: 'non', label: 'นอกที่พัก', n: r.channels.nonHotel },
                          ...r.channels.byChannel.map((c) => ({ k: c.channel, label: `ช่องทาง: ${CHANNEL_LABEL[c.channel] ?? c.channel}`, n: c.count })),
                        ].map((x) => (
                          <li key={x.k}>
                            <span>{x.label}</span>
                            <span className={styles.hbar} aria-hidden="true">
                              <i style={{ width: `${(x.n / chMax) * 100}%` }} />
                            </span>
                            <b>{x.n}</b>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {q === 'cost' && (
                    <section className="card">
                      <div className="card-head">
                        <h2>ค่าซ่อมรายคัน</h2>
                        <Link href="/maintenance" className="btn btn-sm">
                          ดูค่าซ่อมรายเดือน
                        </Link>
                      </div>
                      {costRows.length === 0 ? (
                        <Empty>ไม่มีค่าซ่อมในช่วงนี้</Empty>
                      ) : (
                        <ul className={styles.rows}>
                          {costRows.map((x) => (
                            <li key={x.assetId}>
                              <span>
                                <b>{x.code}</b> <span className="muted">{x.typeName}</span>
                              </span>
                              <b>{baht(x.maintenanceCost)}</b>
                            </li>
                          ))}
                          <li>
                            <span>รวม</span>
                            <b>{baht(r.totals.maintenanceCost)}</b>
                          </li>
                        </ul>
                      )}
                    </section>
                  )}
                </div>

                <aside className={`card ${styles.summary}`} aria-label="สรุปให้">
                  <h3>สรุปให้</h3>
                  {q === 'money' && (
                    <ul>
                      <li>
                        รายได้ <b>{baht(r.totals.revenue)}</b> จาก {r.totals.rentals} สัญญาที่เริ่มในช่วงนี้
                      </li>
                      <li>
                        เงินเข้าจริง <b>{baht(r.totals.payments)}</b>
                        {r.paymentsByMethod.length ? ` · ${r.paymentsByMethod.map((p) => `${METHOD_LABEL[p.method]} ${baht(p.amount)}`).join(' · ')}` : ''}
                      </li>
                      <li>
                        บิลค้างจ่ายตอนนี้ <b>{baht(r.totals.openBills)}</b> ({r.totals.openBillCount} บิล)
                      </li>
                      {r.revenueByKind.map((k) => (
                        <li key={k.kind}>
                          {LINE_LABEL[k.kind as keyof typeof LINE_LABEL] ?? k.kind} <b className={k.amount < 0 ? styles.neg : undefined}>{baht(k.amount)}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                  {q === 'fleet' && (
                    <ul>
                      <li>
                        ใช้รถเฉลี่ย <b>{r.totals.avgUtilizationPct}%</b> ของเวลา
                      </li>
                      {best && (
                        <li>
                          คุ้มสุด <b>{best.code}</b> กำไร {baht(best.profit)}
                        </li>
                      )}
                      {worst && worst !== best && (
                        <li>
                          น้อยสุด <b>{worst.code}</b> กำไร {baht(worst.profit)}
                        </li>
                      )}
                      <li>วิ่งน้อย (ต่ำกว่า 20%) {lowUse} คัน</li>
                      {r.revenueByType.map((t) => (
                        <li key={t.typeId}>
                          {t.name} <b>{baht(t.revenue)}</b>
                        </li>
                      ))}
                      {r.totals.unattributedRevenue !== 0 && <li className="muted">ไม่ระบุรถ (ส่วนลด/ค่าระดับบิล) {baht(r.totals.unattributedRevenue)}</li>}
                    </ul>
                  )}
                  {q === 'customers' && (
                    <ul>
                      <li>
                        สัญญาในช่วงนี้ <b>{r.totals.rentals}</b>
                      </li>
                      <li>
                        แขกที่พัก {r.channels.hotelGuests} · นอกที่พัก {r.channels.nonHotel}
                      </li>
                    </ul>
                  )}
                  {q === 'cost' && (
                    <ul>
                      <li>
                        ค่าซ่อม <b>{baht(r.totals.maintenanceCost)}</b> · {costRows.length} คัน
                      </li>
                      <li>
                        รายได้หักค่าซ่อม <b>{baht(r.totals.revenue - r.totals.maintenanceCost)}</b>
                      </li>
                    </ul>
                  )}
                </aside>
              </div>
            )}
          </>
        )}
      </div>
      {q !== 'risk' && (
        <p className="muted" style={{ fontSize: 12 }}>
          รายได้นับตามเวลาที่บันทึกรายการในบิล (ไม่นับบิลที่ยกเลิก) · เงินเข้านับตามเวลารับเงิน · สัญญาหลายชิ้นแบ่งรายได้ลงแต่ละชิ้นตามสัดส่วนราคาต่อวัน
        </p>
      )}
    </div>
  );
}

/** กราฟแท่งรายวัน (SVG ล้วน) · มีคำอธิบายสำหรับโปรแกรมอ่านจอ + ตารางซ่อนสำรอง */
function DailyChart({ daily }: { daily: ReportSummary['daily'] }) {
  const W = 720;
  const H = 220;
  const pad = { l: 8, r: 8, t: 12, b: 26 };
  const max = useMemo(() => Math.max(1, ...daily.map((d) => Math.max(d.revenue, d.payments))), [daily]);
  if (!daily.length) return <Empty>ไม่มีข้อมูล</Empty>;
  const bw = (W - pad.l - pad.r) / daily.length;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - Math.max(0, v) / max);
  const total = daily.reduce((s, d) => s + d.revenue, 0);
  const best = daily.reduce((b, d) => (d.revenue > b.revenue ? d : b), daily[0]!);
  const labelEvery = Math.ceil(daily.length / 10);
  const summary = `รายได้รวม ${baht(total)} ใน ${daily.length} วัน · วันที่มากที่สุด ${dateText(best.date)} ${baht(best.revenue)}`;
  return (
    <figure className={styles.chart}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} preserveAspectRatio="none">
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
        {daily.map((d, i) => {
          const x = pad.l + i * bw;
          const top = y(d.revenue);
          return (
            <g key={d.date}>
              <rect
                className="motion-bar-v"
                style={{ transformBox: 'fill-box' }}
                x={x + bw * 0.15}
                y={top}
                width={bw * 0.7}
                height={Math.max(0, y(0) - top)}
                rx={Math.min(4, bw * 0.2)}
                fill="var(--primary)"
              >
                <title>{`${dateText(d.date)} · รายได้ ${baht(d.revenue)} · เงินเข้า ${baht(d.payments)}`}</title>
              </rect>
              {d.payments > 0 && <circle cx={x + bw / 2} cy={y(d.payments)} r={Math.min(4, bw * 0.25)} fill="var(--accent)" />}
              {i % labelEvery === 0 && (
                <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">
                  {Number(d.date.slice(8))}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="muted" style={{ fontSize: 12 }}>
        {summary}
      </figcaption>
    </figure>
  );
}
