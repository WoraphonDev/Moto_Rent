'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { useMe } from '@/components/shell';
import { Fold } from '@/components/fold';
import { PageSkeleton, Skeleton, useShowMore } from '@/components/motion';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, type Customer, type RentalStatus } from '@/lib/api';
import { baht, dateText, dateTimeText, overdueText } from '@/lib/format';
import { mediaUrl, resizeImage, uploadForm, type Media } from '@/lib/api-p1';
import { messageFor } from '@/lib/messages';
import { CustomerForm, toPayload, type CustomerValues } from '../customer-form';
import styles from '../customers.module.css';
import docStyles from './docs.module.css';
import { Busy } from '@/components/busy';
import { TextArea } from '@/components/fields';
import { countryName, splitPhone } from '@rental/core';
import { LineLinkDialog } from '@/components/contact';

const RENTAL_STATUS: Record<RentalStatus, { label: string; badge: string }> = {
  active: { label: 'เช่าอยู่', badge: 'badge-info' },
  returned: { label: 'คืนแล้ว', badge: 'badge-ok' },
  cancelled: { label: 'ยกเลิก', badge: 'badge-neutral' },
};

/**
 * โปรไฟล์ลูกค้า (mock customers แบบ 1 + stay แบบ 1)
 * - ธง "ไม่ให้เช่า" = แถบแดงบนสุด และปิดปุ่มปล่อยเช่า
 * - "ตอนนี้": เช่าอะไรอยู่ เลยกำหนดไหม ค้างเงินเท่าไร + ปุ่มรับคืน/รับเงิน
 * - สถิติ 4 ช่อง · ประวัติแบ่งตามทริป (ห่างกันไม่เกิน 7 วัน = ทริปเดียว) พร้อมที่พัก
 * - แก้ข้อมูล/ติดธง อยู่ใน "⋯ จัดการลูกค้า"
 */
export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const canFlag = me.role === 'owner' || me.role === 'manager';
  const c = useLoad(() => api.get<Customer>(`/v1/customers/${id}`).then((r) => r.data), [id]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  const [linking, setLinking] = useState(false);
  const trips = useShowMore(c.data?.trips ?? [], 5);
  async function unlinkLine() {
    if (!window.confirm('เลิกเชื่อม LINE ของลูกค้านี้? ส่งใบเสร็จ/เตือนคืนรถทาง LINE ไม่ได้จนกว่าจะเชื่อมใหม่')) return;
    try {
      await api.delete(`/v1/customers/${id}/line`);
      setNotice({ kind: 'ok', text: 'เลิกเชื่อม LINE แล้ว' });
      await c.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  if (c.error && !c.data) {
    return (
      <div className={styles.profile}>
        <Notice notice={{ kind: 'danger', text: c.error }} />
        <Link className="btn" href="/customers">
          กลับไปหน้าลูกค้า
        </Link>
      </div>
    );
  }
  const x = c.data;
  if (!x) return <PageSkeleton />;

  const thai = x.kind === 'thai';
  const initial: CustomerValues = {
    fullName: x.fullName,
    kind: x.kind ?? 'foreign',
    docNo: '',
    nationality: x.nationality ?? '',
    phone: x.phone ?? '',
    lineId: x.lineId ?? '',
    province: x.province ?? '',
    email: x.email ?? '',
    notes: x.notes ?? '',
  };
  const wa = (x.phone ?? '').replace(/\D/g, '');
  const active = x.rentals.filter((r) => r.status === 'active');
  const byId = new Map(x.rentals.map((r) => [r.id, r]));
  const fresh = (x.trips ?? []).length === 0 && x.rentals.length === 0;
  const stats = x.stats ?? { trips: 0, rentals: x.rentals.filter((r) => r.status !== 'cancelled').length, days: 0, spent: 0 };

  return (
    <div className={styles.profile}>
      <PageHeader
        kicker={
          <Link href="/customers" className={`${styles.back} tap md-back`}>
            ← ลูกค้าทั้งหมด
          </Link>
        }
        title={
          <span className={styles.title}>
            {x.fullName}
            <span className="badge badge-neutral">{thai ? 'คนไทย' : 'ต่างชาติ'}</span>
            {stats.trips > 1 && <span className="badge badge-info">กลับมาครั้งที่ {stats.trips}</span>}
          </span>
        }
        actions={
          <>
            {x.doNotRent ? (
              <button type="button" className="btn btn-primary" disabled title="ลูกค้าติดธงไม่ให้เช่า">
                + ปล่อยเช่าให้ลูกค้านี้
              </button>
            ) : (
              <Link className="btn btn-primary" href={`/checkout?customer=${x.id}`}>
                + ปล่อยเช่าให้ลูกค้านี้
              </Link>
            )}
            {!thai && wa.length >= 8 && (
              <a className="btn" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
                WhatsApp
              </a>
            )}
          </>
        }
      />

      {x.doNotRent && (
        <div className={styles.flagBar} role="alert">
          <b>ติดธง “ไม่ให้เช่า”</b> · {x.doNotRentReason} · ปล่อยเช่าให้ลูกค้านี้ไม่ได้
        </div>
      )}
      <Notice notice={notice} />

      {/* ตอนนี้ */}
      <section className={`card ${styles.now}`} aria-labelledby="now-h">
        <h2 id="now-h">ตอนนี้</h2>
        {active.length === 0 && !(x.openBill && x.openBill.balance > 0) ? (
          <p className="muted">ไม่มีสัญญาค้าง · ไม่มียอดค้าง</p>
        ) : (
          <ul className={styles.nowList}>
            {active.map((r) => (
              <li key={r.id} data-tone={r.overdue ? 'bad' : undefined}>
                <span>
                  <b>{r.codes ?? 'สัญญา'}</b> · {r.releasedAt ? (r.overdue ? overdueText(r.dueAt) : `คืน ${dateTimeText(r.dueAt)}`) : 'ยังไม่ได้ปล่อยรถ'}
                </span>
                {r.releasedAt ? (
                  <Link className="btn btn-sm" href={`/rentals/${r.id}#return`}>
                    รับคืน
                  </Link>
                ) : (
                  <Link className="btn btn-sm" href={`/rentals/${r.id}/release`}>
                    ไปถ่ายรูป / ปล่อยรถ
                  </Link>
                )}
              </li>
            ))}
            {x.openBill && x.openBill.balance > 0 && (
              <li data-tone="warn">
                <span>
                  บิลค้าง <b>{baht(x.openBill.balance)}</b>
                </span>
                <Link className="btn btn-sm btn-primary" href={`/bills/${x.openBill.id}`}>
                  รับเงิน
                </Link>
              </li>
            )}
          </ul>
        )}
      </section>

      {/* ลูกค้าใหม่ที่ยังไม่เคยเช่า: ไม่ต้องมีสถิติ 0 ทั้งแถว และการ์ดประวัติว่าง */}
      {!fresh && (
      <div className={styles.stats}>
        <div>
          <span>มา</span>
          <b>{stats.trips} ทริป</b>
        </div>
        <div>
          <span>เช่า</span>
          <b>{stats.rentals} ครั้ง</b>
        </div>
        <div>
          <span>รวม</span>
          <b>{stats.days} วัน</b>
        </div>
        <div>
          <span>ใช้จ่ายรวม</span>
          <b>{baht(stats.spent)}</b>
        </div>
      </div>
      )}

      <section className="card">
        <div className="card-head">
          <h2>ข้อมูลติดต่อ</h2>
        </div>
        <div className="card-body">
          <dl className={styles.facts}>
            <dt>{thai ? 'บัตรประชาชน' : 'พาสปอร์ต'}</dt>
            <dd>{x.docNoMasked ?? '—'}</dd>
            <dt>{thai ? 'เบอร์โทร' : 'WhatsApp'}</dt>
            <dd>{phoneText(x.phone)}</dd>
            <dt>LINE</dt>
            <dd>
              <span className={styles.lineCell}>
                {x.line ? (
                  <>
                    <span className="badge badge-ok">เชื่อมแล้ว</span>
                    <span>{x.line.displayName ?? 'LINE'}</span>
                    <Link className="btn btn-sm" href={`/inbox?c=${x.line.conversationId}`}>
                      เปิดแชต
                    </Link>
                    {canFlag && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void unlinkLine()}>
                        เลิกเชื่อม
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <span className="muted">ยังไม่เชื่อม · ส่งข้อความทาง LINE ไม่ได้</span>
                    <button type="button" className="btn btn-sm btn-line" onClick={() => setLinking(true)}>
                      เชื่อม LINE
                    </button>
                  </>
                )}
              </span>
              {x.lineId && (
                <span className="muted" style={{ display: 'block', fontSize: 12.5, marginTop: 4 }}>
                  LINE ID ที่พิมพ์ไว้เดิม: {x.lineId} · เก็บไว้ดูเท่านั้น (LINE ไม่ให้ส่งข้อความหาคนจาก LINE ID)
                </span>
              )}
            </dd>
            {/* ช่องไม่บังคับที่ยังว่าง ไม่ต้องขึ้นแถว "—" · แก้/เติมได้ที่ "จัดการลูกค้า" ด้านล่าง */}
            {(
              [
                ...(thai ? [['จังหวัด', x.province]] : [['สัญชาติ', countryName(x.nationality)]]),
                ['อีเมล (ส่งใบเสร็จ)', x.email],
                ['หมายเหตุ', x.notes],
              ] as Array<[string, string | null | undefined]>
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </Fragment>
              ))}
          </dl>
        </div>
      </section>

      <LineLinkDialog
        open={linking}
        customerId={x.id}
        onClose={() => setLinking(false)}
        onLinked={(l) => {
          setLinking(false);
          setNotice({ kind: 'ok', text: `เชื่อม LINE แล้ว${l.displayName ? ` · ${l.displayName}` : ''} · ส่งใบเสร็จ/เตือนคืนรถทาง LINE ได้` }); 
          void c.reload();
        }}
      />

      {!fresh && (
      <section className="card" aria-labelledby="trips-h">
        <div className="card-head">
          <h2 id="trips-h">ประวัติตามทริป</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            สัญญาห่างกันไม่เกิน 7 วัน = ทริปเดียว
          </span>
        </div>
        {(x.trips ?? []).length === 0 ? (
          <Empty>ยังไม่เคยเช่า</Empty>
        ) : (
          <div className={styles.trips}>
            {trips.visible.map((tr, i) => (
              <div key={tr.rentalIds[0] ?? i} className={styles.trip}>
                <div className={styles.tripHead}>
                  <b>
                    {dateText(tr.startAt)} – {dateText(tr.endAt)}
                  </b>
                  <span className="muted">{tr.stays.join(' · ') || 'ไม่ได้บันทึกที่พัก'}</span>
                  <b className={styles.tripAmt}>{baht(tr.amount)}</b>
                </div>
                <ul>
                  {tr.rentalIds.map((rid) => {
                    const r = byId.get(rid);
                    if (!r) return null;
                    return (
                      <li key={rid}>
                        <Link href={`/rentals/${rid}`}>
                          <span>
                            <b>{r.codes ?? 'สัญญา'}</b> · {dateText(r.startAt)} · {r.days ?? 1} วัน
                          </span>
                          <span>
                            {r.amount !== undefined && <span className="muted">{baht(r.amount)}</span>} <span className={`badge ${RENTAL_STATUS[r.status].badge}`}>{RENTAL_STATUS[r.status].label}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {trips.more}
          </div>
        )}
        {x.rentals.some((r) => r.status === 'cancelled') && (
          <p className="muted" style={{ fontSize: 12, padding: '0 16px 12px' }}>
            สัญญาที่ยกเลิกไม่นับเป็นทริป · ดูได้ในแท็บ “ยกเลิก” ของหน้าสัญญา
          </p>
        )}
      </section>
      )}

      <DocumentsCard customerId={x.id} onError={(text) => setNotice({ kind: 'danger', text })} />

      {/* เจ้าของ 27 พ.ย.: กดดูรายละเอียด = popup (เดิมกางลงในหน้า) */}
      <Fold title="จัดการลูกค้า" summary={`แก้ข้อมูล${canFlag ? ' · ธงไม่ให้เช่า' : ''}`} width={640}>
        {(close) => (
          <>
            <CustomerForm
              initial={initial}
              docMasked={x.docNoMasked}
              kindConfirmed={x.kindConfirmed}
              submitLabel="บันทึกการแก้ไข"
              onSubmit={async (v) => {
                const body = toPayload(v, true, initial);
                // ยังไม่เคยยืนยันประเภท และไม่ได้เปลี่ยน = ไม่ส่ง (ไม่ยืนยันแทนพนักงาน)
                if (!x.kindConfirmed && v.kind === initial.kind) delete body.kind;
                await api.patch(`/v1/customers/${x.id}`, body);
                close();
                setNotice({ kind: 'ok', text: 'บันทึกแล้ว' });
                await c.reload();
              }}
            />
            {canFlag && (
              <FlagCard
                customer={x}
                onDone={async (text) => {
                  close();
                  setNotice({ kind: 'ok', text });
                  await c.reload();
                }}
                onError={(text) => setNotice({ kind: 'danger', text })}
              />
            )}
          </>
        )}
      </Fold>
    </div>
  );
}

/** ธง "ไม่ให้เช่า" · เจ้าของ/ผู้จัดการเท่านั้น · ต้องใส่เหตุผล · เข้าประวัติเป็นรายการเสี่ยง */
function FlagCard({ customer, onDone, onError }: { customer: Customer; onDone: (text: string) => Promise<void>; onError: (text: string) => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (customer.doNotRent) {
        await api.patch(`/v1/customers/${customer.id}`, { doNotRent: false });
        await onDone('เอาธง “ไม่ให้เช่า” ออกแล้ว');
      } else {
        await api.patch(`/v1/customers/${customer.id}`, { doNotRent: true, doNotRentReason: reason.trim() });
        setReason('');
        await onDone('ติดธง “ไม่ให้เช่า” แล้ว · พนักงานจะปล่อยเช่าให้ลูกค้านี้ไม่ได้');
      }
    } catch (err) {
      onError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <div className="card-head">
        <h2>ธง “ไม่ให้เช่า”</h2>
        <span className={`badge ${customer.doNotRent ? 'badge-danger' : 'badge-ok'}`}>{customer.doNotRent ? 'ติดธงอยู่' : 'ไม่มีธง'}</span>
      </div>
      <div className={`card-body ${styles.flag}`}>
        {customer.doNotRent ? (
          <p className="muted">เหตุผล: {customer.doNotRentReason}</p>
        ) : (
          <label className="field">
            เหตุผล (จำเป็น)
            <TextArea required minLength={2} max={300} placeholder="เช่น ขับประมาท ทำรถล้ม" value={reason} onChange={(v) => setReason(v)} />
          </label>
        )}
        <button className={`btn btn-block ${customer.doNotRent ? '' : 'btn-danger'}`} disabled={busy || (!customer.doNotRent && reason.trim().length < 2)}>
          {customer.doNotRent ? 'เอาธงออก' : 'ติดธง “ไม่ให้เช่า”'}
        </button>
        <span className="muted" style={{ fontSize: 12 }}>บันทึกในประวัติการใช้งานทุกครั้ง</span>
      </div>
    </form>
  );
}

const DOC_SLOTS = [
  { slot: 'passport', label: 'พาสปอร์ต' },
  { slot: 'license', label: 'ใบขับขี่' },
] as const;
const DOC_LABEL: Record<string, string> = { passport: 'พาสปอร์ต', license: 'ใบขับขี่', other: 'เอกสารอื่น' };

/**
 * เอกสารลูกค้า (PDPA)
 * - รูปเบลอไว้ (ไม่โหลดรูปจริงเลย) จนกดแสดง · การโหลดรูปจริงแต่ละครั้งเข้าประวัติการใช้งาน
 * - ลบอัตโนมัติเมื่อครบกำหนด (หลังคืนรถครั้งล่าสุด + จำนวนวันที่ร้านตั้ง)
 */
function DocumentsCard({ customerId, onError }: { customerId: string; onError: (t: string) => void }) {
  const [docs, setDocs] = useState<Media[] | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    try {
      const { data } = await api.get<Media[]>(`/v1/media?customerId=${encodeURIComponent(customerId)}`);
      setDocs(data.filter((m) => m.kind === 'document'));
    } catch (e) {
      onError(messageFor(e));
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);
  // คืนหน่วยความจำของรูปที่เปิดดูเมื่อออกจากหน้า
  useEffect(() => () => Object.values(shown).forEach((u) => URL.revokeObjectURL(u)), [shown]);

  async function reveal(id: string) {
    try {
      const res = await fetch(mediaUrl(id), { credentials: 'same-origin' });
      if (!res.ok) throw new Error();
      const url = URL.createObjectURL(await res.blob());
      setShown((x) => ({ ...x, [id]: url }));
    } catch {
      onError('เปิดเอกสารไม่ได้ ลองใหม่อีกครั้ง');
    }
  }

  function hide(id: string) {
    setShown((x) => {
      const { [id]: url, ...rest } = x;
      if (url) URL.revokeObjectURL(url);
      return rest;
    });
  }

  async function upload(slot: string, file: File) {
    setBusy(slot);
    try {
      // เอกสารต้องอ่านตัวหนังสือได้ จึงย่อน้อยกว่ารูปรถ
      const blob = await resizeImage(file, 2000, 0.85);
      const form = new FormData();
      form.append('kind', 'document');
      form.append('slot', slot);
      form.append('customerId', customerId);
      form.append('file', blob, `${slot}.jpg`);
      await uploadForm<Media>('/v1/media', form);
      await load();
    } catch (e) {
      onError(messageFor(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card" aria-labelledby="docs-title">
      <div className="card-head">
        <h2 id="docs-title">เอกสาร</h2>
        <span className="muted" style={{ fontSize: 12 }}>เบลอไว้ · เปิดดูแต่ละครั้งบันทึกในประวัติ</span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* ส่วนใหญ่ยังไม่มีเอกสาร: โครงสูงเท่าบรรทัด "ยังไม่มีรูปเอกสาร" (เดิม 90 แล้วหดเหลือบรรทัดเดียว ปุ่มถ่ายเอกสารกระโดดขึ้น) */}
        {docs === null ? (
          <Skeleton h={22} />
        ) : docs.length === 0 ? (
          <p className="muted">ยังไม่มีรูปเอกสาร</p>
        ) : (
          <ul className={docStyles.docs}>
            {docs.map((d) => (
              <li key={d.id} className={docStyles.doc}>
                <div className={docStyles.docFrame}>
                  {shown[d.id] ? (
                    <img src={shown[d.id]} alt={`${DOC_LABEL[d.slot ?? 'other']} ของลูกค้า`} className={docStyles.docImg} />
                  ) : (
                    <span className={docStyles.docBlur} aria-hidden="true" />
                  )}
                </div>
                <div className={docStyles.docMeta}>
                  <b>{DOC_LABEL[d.slot ?? 'other']}</b>
                  <span className="muted" style={{ fontSize: 12 }}>
                    ถ่ายเมื่อ {dateText(d.createdAt)}
                    {d.deleteAfter ? ` · ลบอัตโนมัติ ${dateText(d.deleteAfter)}` : ''}
                  </span>
                  {shown[d.id] ? (
                    <button type="button" className="btn btn-sm" onClick={() => hide(d.id)}>
                      ซ่อน
                    </button>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={() => void reveal(d.id)}>
                      แสดง
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className={docStyles.docUpload}>
          {DOC_SLOTS.map(({ slot, label }) => (
            <span key={slot}>
              <label htmlFor={`doc-${slot}`} className="btn btn-block" aria-disabled={busy !== null}>
                {busy === slot ? <Busy>กำลังส่ง…</Busy> : `+ ถ่าย${label}`}
              </label>
              <input
                id={`doc-${slot}`}
                className="sr-only"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={busy !== null}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void upload(slot, f);
                }}
              />
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/** +66812345678 → +66 81 234 5678 · เบอร์เก่าที่ไม่ใช่รูปแบบสากล แสดงตามเดิม */
function phoneText(phone: string | null | undefined) {
  if (!phone) return '—';
  const p = splitPhone(phone);
  if (!p) return phone;
  const r = p.rest;
  const groups = p.dial === '66' && r.length === 9 ? [r.slice(0, 2), r.slice(2, 5), r.slice(5)] : r.length > 6 ? [r.slice(0, r.length - 7), r.slice(-7, -4), r.slice(-4)].filter(Boolean) : [r];
  return `+${p.dial} ${groups.join(' ')}`;
}
