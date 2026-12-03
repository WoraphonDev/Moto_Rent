'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { HelpButton } from '@/components/help-button';
import { latestBySlot, PhotoSlots, PHOTO_SLOTS, REQUIRED_RELEASE_SLOTS, useRentalPhotos } from '@/components/photo-slots';
import { useMe } from '@/components/shell';
import { Fold } from '@/components/fold';
import { PageSkeleton, Tabs } from '@/components/motion';
import { ConfirmButton, Notice, PageHeader, useLoad } from '@/components/ui';
import { api, type Rental, type ReturnPreview } from '@/lib/api';
import { baht, dateTimeText, LINE_LABEL, overdueText, parseBaht, dateText, timeText } from '@/lib/format';
import { mediaUrl, type Media, type RentalWithSign } from '@/lib/api-p1';
import { messageFor } from '@/lib/messages';
import { cancelWindow, clockOffset } from '@/lib/rental-time';
import { useForgetWhenClosed } from '@/lib/use-forget-closed';
import { ExtendCard } from './extend-card';
import styles from './rental.module.css';
import { Busy } from '@/components/busy';
import { DAMAGE_NOTE_MIN, TEXT_MAX, moneyInput, onlyDigits } from '@rental/core';
import { TextArea } from '@/components/fields';
import { LineLinkDialog, SendToCustomer } from '@/components/contact';
import { emptyReason, ReasonPicker, reasonPayload, reasonReady, type ReasonValue } from '@/components/reason-picker';

type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;

const STATUS: Record<Rental['status'], { label: string; cls: string }> = {
  active: { label: 'เช่าอยู่', cls: 'badge-info' },
  returned: { label: 'คืนแล้ว', cls: 'badge-ok' },
  cancelled: { label: 'ยกเลิก', cls: 'badge-neutral' },
};

/** สัญญา + ต่อวัน + รับคืน (mock 1.06 / 1.09 / 1.W3) */
export default function RentalPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const rental = useLoad(() => api.get<RentalWithSign>(`/v1/rentals/${encodeURIComponent(id)}`).then((r) => r.data), [id]);
  const photos = useRentalPhotos(id);
  const [notice, setNotice] = useState<NoticeT>(null);
  // ADR 0004 ขั้น 3: เตือนคืนรถทาง LINE / WhatsApp (mock "ContactLine")
  const [remind, setRemind] = useState(false);
  const [linking, setLinking] = useState(false);
  const [tab, setTab] = useState<'contract' | 'photos' | 'bill'>('contract');
  const r = rental.data;
  // สัญญาจบแล้ว → ล้างคำขอต่อเวลาที่ค้างในเครื่อง (ต่อไม่ได้แล้ว · Codex รอบ 3 ข้อ 7)
  useForgetWhenClosed('extension', id, !!r && r.status !== 'active');
  // นาฬิกาเครื่องต่างจากระบบเท่าไร (คิดตอนได้ข้อมูลสัญญา) · นับหน้าต่างยกเลิกจากเวลาของระบบ (FIX-DAY-05b)
  const offset = useMemo(() => clockOffset(r?.serverNow), [r?.serverNow]);
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(t);
  }, []);

  // มาจากปุ่ม "รับคืน" (#return): เลื่อนลงหาฟอร์มเมื่อโหลดเสร็จ
  const loaded = !!r;
  useEffect(() => {
    if (!loaded) return;
    const go = () => {
      if (window.location.hash === '#return') document.getElementById('return')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    go();
    // กด "รับคืน" ในรายการซ้ายของสัญญาที่เปิดอยู่แล้ว (เปลี่ยนแค่ #)
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [loaded]);
  // มาจากหน้าปล่อยรถ
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get('released');
    if (f === '1') setNotice({ kind: 'ok', text: 'ปล่อยรถแล้ว · รูปครบทุกมุม' });
    if (f === 'offline') setNotice({ kind: 'warn', text: 'เน็ตหลุด · บันทึกการปล่อยรถไว้ในเครื่องแล้ว จะส่งเองเมื่อเน็ตกลับมา' });
  }, []);

  if (rental.error) return <Notice notice={{ kind: 'danger', text: rental.error }} />;
  if (!r) return <PageSkeleton />;

  const billId = r.billId;
  const active = r.status === 'active';
  const hasUnit = r.items.some((i) => i.assetId);
  // รูปตอนปล่อยแยกตามคัน · รูปที่ไม่ระบุคันนับให้สัญญาที่มีคันเดียวเท่านั้น (ตรงกับกฎของ API) · FIX-DAY-05d
  const units = r.items.filter((i) => i.assetId);
  const unitPhotos = (assetId: string | null) => photos.photos.filter((p) => p.assetId === assetId || (!p.assetId && units.length === 1));
  const unitDone = (assetId: string | null) => {
    const have = latestBySlot(unitPhotos(assetId), 'checkout');
    return REQUIRED_RELEASE_SLOTS.filter((x) => have.has(x)).length;
  };
  const photoTab =
    units.length <= 1
      ? `รูปรถ (${unitDone(units[0]?.assetId ?? null)}/${REQUIRED_RELEASE_SLOTS.length})`
      : `รูปรถ (${units.filter((u) => unitDone(u.assetId) === REQUIRED_RELEASE_SLOTS.length).length}/${units.length} คันครบ)`;
  const returnCount = latestBySlot(photos.photos, 'return').size;
  const setRental = (next: Rental) => rental.setData({ ...(next as RentalWithSign) });
  const released = !!r.releasedAt;
  // ยกเลิกได้ทุกคน: ก่อนกดปล่อย หรือภายใน 15 นาทีหลังกดปล่อย (ADR 0002) · หลังจากนั้นเจ้าของเท่านั้น
  const win = cancelWindow(r.releasedAt, offset);
  const freeCancel = win.free;

  return (
    <div className={styles.page}>
      <PageHeader
        kicker={
          <Link href="/rentals" className="tap md-back" style={{ fontSize: 13 }}>
            ← สัญญาทั้งหมด
          </Link>
        }
        title={r.customer.fullName}
        actions={
          <>
            {billId && (
              <Link className="btn" href={`/bills/${billId}`} style={{ minHeight: 44 }}>
                ดูบิล
              </Link>
            )}
            <HelpButton screen="rental" />
          </>
        }
      />
      <Notice notice={notice} />

      {/* แถบ 4 ข้อ (mock rentals): คืน · ของ · มัดจำ · จ่าย */}
      <div className={styles.strip} aria-label="สรุปสัญญา">
        <div data-tone={active && r.overdue ? 'danger' : undefined}>
          <span>คืน</span>
          <b>{r.status === 'returned' && r.returnedAt ? `คืนแล้ว ${dateTimeText(r.returnedAt)}` : r.status === 'cancelled' ? 'ยกเลิกแล้ว' : r.overdue ? overdueText(r.dueAt) : dateTimeText(r.dueAt)}</b>
        </div>
        <div>
          <span>ของ</span>
          <b>{r.items.map((i) => i.code ?? i.label).join(', ')}</b>
        </div>
        <div>
          <span>มัดจำ</span>
          <b>{r.depositMethod === 'none' ? 'ไม่มี' : `${depositText(r)}${r.depositReturnedAt ? ' · คืนแล้ว' : ''}`}</b>
        </div>
        <div>
          <span>จ่าย</span>
          <b>
            {r.paymentMode === 'pay_now' ? 'จ่ายเลย' : 'จ่ายภายหลัง'} · {baht(r.total)}
          </b>
          {r.payLaterReasonLabel && <small>{r.payLaterReasonLabel}</small>}
        </div>
      </div>

      {/* นุ่ม v2: เลยกำหนด = การ์ดขาว "กำหนดคืน" (เดิมการ์ดฟ้าทึบซ้อนกับ "ยังไม่ได้ปล่อยรถ") · "เลย X ชม." อยู่ที่ช่อง "คืน" ด้านบนที่เดียว */}
      {active && r.overdue && (
        <section className={`card ${styles.when}`} aria-label="กำหนดคืน">
          <span className={styles.whenK}>กำหนดคืน</span>
          <b className={styles.whenBig}>{dateTimeText(r.dueAt)}</b>
          <span className={styles.whenWho}>
            {r.customer.hotelRoom ? `ห้อง ${r.customer.hotelRoom}` : 'นอกโรงแรม'}
            {r.customer.phone ? ` · ${r.customer.phone}` : ''}
          </span>
          {(r.customer.phone || released) && (
            <span className={styles.whenActs}>
              <button type="button" className="btn btn-sm" onClick={() => setRemind(true)}>
                ส่งเตือนคืนรถ
              </button>
              {released && (
                <a className="btn btn-sm btn-primary" href="#return">
                  รับคืน
                </a>
              )}
            </span>
          )}
        </section>
      )}

      {/* ADR 0004 ขั้น 3: หลังปล่อยรถ ชวนเชื่อม LINE ของลูกค้า (ส่งใบเสร็จ/เตือนคืนทาง LINE ได้) */}
      {active && released && r.customer.lineLinked === false && (
        <div className="alert alert-info" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <span style={{ flex: '1 1 220px' }}>ลูกค้ายังไม่เชื่อม LINE · ให้ลูกค้าสแกน QR ครั้งเดียว แล้วส่งใบเสร็จและเตือนคืนรถทาง LINE ได้</span>
          <button type="button" className="btn btn-sm btn-line" onClick={() => setLinking(true)}>
            เชื่อม LINE
          </button>
        </div>
      )}
      <LineLinkDialog
        open={linking}
        customerId={r.customer.id}
        onClose={() => setLinking(false)}
        onLinked={(l) => {
          setLinking(false);
          setNotice({ kind: 'ok', text: `เชื่อม LINE แล้ว${l.displayName ? ` · ${l.displayName}` : ''}` });
          void rental.reload();
        }}
      />
      <SendToCustomer
        open={remind}
        onClose={() => setRemind(false)}
        templateKey="return_reminder"
        target={{ rentalId: r.id }}
        title={`เตือนคืนรถ · ${r.customer.fullName}`}
        onSent={(text) => setNotice({ kind: 'ok', text })}
      />

      {active && !released && (
        <section className="now" aria-label="ยังไม่ได้ปล่อยรถ">
          <span className="now-label">ยังไม่ได้ปล่อยรถ</span>
          <h2 style={{ fontSize: 20 }}>ถ่ายรูปรอบคันให้ครบ แล้วกดปล่อย</h2>
          <span className="now-sub">ถ้าลูกค้าไม่เอาแล้ว ให้ยกเลิกสัญญา (ไม่คิดค่าบริการ)</span>
          <Link className={styles.nowBtn} href={`/rentals/${r.id}/release`}>
            ไปถ่ายรูป / ปล่อยรถ
          </Link>
        </section>
      )}

      {active && released && hasUnit && !r.signedAt && (
        <section className="alert alert-warn" aria-label="ขั้นต่อไป" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ flex: 1 }}>
            <b>ขั้นต่อไป:</b> ให้ลูกค้าเซ็นสัญญา
          </span>
          <span className={styles.nextActions}>
            {!r.signedAt && (
              <Link className="btn btn-sm btn-primary" href={`/sign/${r.id}`}>
                ให้ลูกค้าเซ็น
              </Link>
            )}
          </span>
        </section>
      )}

      <div className="split">
        <div className="split-main">
          <section className="card">
            <Tabs
              label="ส่วนของสัญญา"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'contract', label: <>สัญญา <span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span></> },
                ...(hasUnit ? [{ value: 'photos' as const, label: photoTab }] : []),
                { value: 'bill', label: `บิล ${baht(r.total)}` },
              ]}
            />
            {tab === 'contract' && (
              <div className="motion-swap">
            <dl className={`card-body ${styles.facts}`}>
              <dt>ลูกค้า</dt>
              <dd>{r.customer.fullName}</dd>
              <dt>ที่พัก</dt>
              <dd>
                {r.stayName ?? (r.customer.hotelRoom ? 'โรงแรม' : 'ไม่ระบุ')}
                {r.customer.hotelRoom ? ` · ห้อง ${r.customer.hotelRoom}` : ''}
                {r.stayPayLater || r.stayNoDeposit ? <span className="badge badge-ok" style={{ marginLeft: 6 }}>ที่พักคู่ค้า</span> : null}
              </dd>
              <dt>เริ่ม</dt>
              <dd>{dateTimeText(r.startAt)}</dd>
              <dt>ครบคืน</dt>
              <dd>
                {dateTimeText(r.dueAt)} {active && r.overdue && <span className="badge badge-danger">{overdueText(r.dueAt)}</span>}
              </dd>
              {r.returnedAt && (
                <>
                  <dt>คืนจริง</dt>
                  <dd>{dateTimeText(r.returnedAt)}</dd>
                </>
              )}
              {r.customer.checkoutDate && (
                <>
                  <dt>เช็คเอาท์</dt>
                  <dd>{dateText(r.customer.checkoutDate)}</dd>
                </>
              )}
              <dt>ปล่อยรถ</dt>
              <dd>{r.releasedAt ? dateTimeText(r.releasedAt) : <span className="badge badge-warn">ยังไม่ปล่อย</span>}</dd>
              <dt>มัดจำ</dt>
              <dd>
                {r.depositMethod === 'passport'
                  ? `พาสปอร์ต ${r.passportName ?? ''} · ช่อง ${r.drawerSlot ?? '-'}`
                  : r.depositMethod === 'cash'
                    ? `เงินสด ${baht(r.deposit ?? 0)}`
                    : 'ไม่มี'}{' '}
                {r.depositMethod !== 'none' && (r.depositReturnedAt ? <span className="badge badge-ok">คืนแล้ว {dateTimeText(r.depositReturnedAt)}</span> : <span className="badge badge-info">ร้านถืออยู่</span>)}
              </dd>
              <dt>ของ</dt>
              <dd>
                <span className={styles.itemList}>
                  {r.items.map((i) => (
                    <span key={i.id} className="badge badge-neutral">
                      {i.label}
                    </span>
                  ))}
                </span>
              </dd>
            </dl>
              </div>
            )}
            {tab === 'photos' && hasUnit && (
              <div className="motion-swap" id="photos">
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {photos.error && <div className="alert alert-danger">{photos.error}</div>}
                {active && !released && (
                  <div className="alert alert-warn" style={{ flexWrap: 'wrap', gap: 8 }}>
                    ถ่ายรอบคันด้วยกล้องต่อเนื่องในหน้าปล่อยรถ
                    <Link className="btn btn-sm btn-primary" href={`/rentals/${r.id}/release`}>
                      ไปถ่ายรูป
                    </Link>
                  </div>
                )}
                {units.map((u) => (
                  <div key={u.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <b style={{ fontSize: 14 }}>
                      รูปตอนปล่อย · {u.code ?? u.label}{' '}
                      <span className={`badge ${unitDone(u.assetId) === REQUIRED_RELEASE_SLOTS.length ? 'badge-ok' : 'badge-warn'}`}>
                        ครบ {unitDone(u.assetId)}/{REQUIRED_RELEASE_SLOTS.length}
                      </span>
                    </b>
                    <PhotoSlots rentalId={r.id} stage="checkout" photos={unitPhotos(u.assetId)} onUploaded={() => void photos.reload()} readOnly slots={REQUIRED_RELEASE_SLOTS} />
                  </div>
                ))}
                <ExtraPhotos photos={photos.photos} />
                <SignStatus rental={r} />
              </div>
                {!active && returnCount > 0 && (
                  <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--line-subtle)' }}>
                    <b>รูปรถตอนรับคืน <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· มุมขวาล่าง = ตอนปล่อย</span></b>
                <PhotoSlots rentalId={r.id} stage="return" photos={photos.photos} onUploaded={() => void photos.reload()} readOnly />
                  </div>
                )}
              </div>
            )}
            {tab === 'bill' && (
              <div className="motion-swap">
            <ul className={styles.lines}>
              {r.lines.map((l) => (
                <li key={l.id}>
                  <span style={{ minWidth: 0 }}>
                    <span className="badge badge-neutral">{LINE_LABEL[l.kind]}</span> {l.description}
                    {l.reason && <span className="muted" style={{ display: 'block', fontSize: 12 }}>เหตุผล: {l.reason}</span>}
                  </span>
                  <b className={l.amount < 0 ? styles.neg : undefined}>{baht(l.amount)}</b>
                </li>
              ))}
            </ul>
            <div className={styles.total}>
              <span>รวมสัญญานี้</span>
              <b>{baht(r.total)}</b>
            </div>

                {billId && (
                  <div className="card-body">
                    <Link href={`/bills/${billId}`} className="btn btn-block">
                      ไปที่บิลของลูกค้า →
                    </Link>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {active && (
          <aside className="split-side">
            {released && (
            <ReturnCard
              rental={r}
              photos={photos.photos}
              onPhotos={() => void photos.reload()}
              onDone={(next) => {
                setRental(next);
                setNotice({ kind: 'ok', text: 'รับคืนแล้ว · ของกลับเข้าร้าน ยอดเข้าบิลแล้ว' });
                (document.querySelector('main') ?? window).scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onError={(t) => setNotice({ kind: 'danger', text: t })}
            />
            )}
            {/* เจ้าของ 27 พ.ย.: กดดูรายละเอียด = popup (เดิมกางลงในหน้า) */}
            <Fold title="ต่อวัน" summary={`คืนตอนนี้ ${dateTimeText(r.dueAt)}`}>
              {(close) => (
                <ExtendCard
                  rental={r}
                  maxDays={me.settings.maxRentalDays}
                  byName={me.user.displayName}
                  onRental={setRental}
                  onDone={(next, days) => {
                    close();
                    setRental(next);
                    setNotice({ kind: 'ok', text: `ต่ออีก ${days} วันแล้ว · คืน ${dateTimeText(next.dueAt)}` });
                  }}
                  onError={(t) => setNotice({ kind: 'danger', text: t })}
                />
              )}
            </Fold>
            {!freeCancel && me.role !== 'owner' && <CancelLateNotice rentalId={r.id} minutesSince={win.minutesSince ?? 0} />}
            {(freeCancel || me.role === 'owner') && (
              <Fold
                title="ยกเลิกสัญญา"
                summary={!released ? 'รถยังไม่ออกจากร้าน · ไม่คิดค่าบริการ' : freeCancel ? 'ภายใน 15 นาทีหลังปล่อย' : 'เจ้าของเท่านั้น · ต้องใส่เหตุผล'}
              >
                {(close) => (
                  <CancelCard
                    id={r.id}
                    released={released}
                    freeCancel={freeCancel}
                    window={win}
                    deposit={r.depositMethod !== 'none' && !r.depositReturnedAt ? depositText(r) : null}
                    onDone={(next) => {
                      close();
                      setRental(next);
                      setNotice({ kind: 'ok', text: 'ยกเลิกสัญญาแล้ว' });
                    }}
                    onError={(t) => setNotice({ kind: 'danger', text: t })}
                  />
                )}
              </Fold>
            )}
          </aside>
        )}

        {!active && r.status === 'returned' && billId && (
          <aside className="split-side">
            <section className="now">
              <span className="now-label">รับคืนแล้ว</span>
              <h2 style={{ fontSize: 20 }}>ยอดสัญญานี้ {baht(r.total)}</h2>
              <span className="now-sub">ยอดรวมอยู่ในบิลของลูกค้า เก็บตอนเช็คเอาท์หรือรับเงินเลยก็ได้</span>
              <Link className={styles.nowBtn} href={`/bills/${billId}`}>
                รับเงิน
              </Link>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}

function ReturnCard({
  rental,
  photos,
  onPhotos,
  onDone,
  onError,
}: {
  rental: Rental;
  photos: Media[];
  onPhotos: () => void;
  onDone: (r: Rental) => void;
  onError: (t: string) => void;
}) {
  const returnCount = latestBySlot(photos, 'return').size;
  const preview = useLoad(() => api.get<ReturnPreview>(`/v1/rentals/${rental.id}/return-preview`).then((r) => r.data), [rental.id]);
  const hasUnit = rental.items.some((i) => i.assetId);
  const [odometer, setOdometer] = useState('');
  const [fuel, setFuel] = useState('');
  const [damage, setDamage] = useState('');
  const [damageNote, setDamageNote] = useState('');
  const [override, setOverride] = useState(false);
  const [lateAmount, setLateAmount] = useState('');
  const [lateReason, setLateReason] = useState<ReasonValue>(emptyReason);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const holdsDeposit = rental.depositMethod !== 'none' && !rental.depositReturnedAt;
  const [depositBack, setDepositBack] = useState(false);

  const p = preview.data;
  const fuelMinor = fuel.trim() ? parseBaht(fuel) : 0;
  const damageMinor = damage.trim() ? parseBaht(damage) : 0;
  const lateMinor = override ? parseBaht(lateAmount) : (p?.suggestedLateFee ?? 0);
  const extra = (lateMinor ?? 0) + (fuelMinor ?? 0) + (damageMinor ?? 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (fuelMinor === null || damageMinor === null || (override && lateMinor === null)) return setError('จำนวนเงินไม่ถูกรูปแบบ (ใส่เป็นบาท เช่น 125)');
    if ((damageMinor ?? 0) > 0 && damageNote.trim().length < DAMAGE_NOTE_MIN) return setError(`เขียนรายละเอียดความเสียหายอย่างน้อย ${DAMAGE_NOTE_MIN} ตัวอักษร ให้คนที่ไม่ได้อยู่ตรงนั้นอ่านแล้วเข้าใจ`);
    if (override && !reasonReady(lateReason)) return setError('แก้ค่าคืนช้าต้องใส่เหตุผล');
    if (holdsDeposit && !depositBack) return setError(rental.depositMethod === 'passport' ? 'ยืนยันว่าคืนพาสปอร์ตให้ถูกคนแล้ว' : 'ยืนยันว่าคืนเงินมัดจำแล้ว');
    // เวลาที่กดรับคืนจริง · ถ้าเน็ตหลุดแล้วส่งทีหลัง ลูกค้าไม่โดนค่าคืนช้าเพิ่ม
    const body: Record<string, unknown> = { returnedAt: new Date().toISOString() };
    if (odometer.trim()) {
      const n = Number(odometer.replace(/[,\s]/g, ''));
      if (!Number.isInteger(n) || n < 0) return setError('เลขไมล์ไม่ถูกต้อง');
      body.odometer = n;
    }
    if (fuelMinor) body.fuel = fuelMinor;
    if (damageMinor) body.damage = { amount: damageMinor, note: damageNote.trim() };
    if (override) body.lateFeeOverride = { amount: lateMinor, ...reasonPayload(lateReason) };
    if (holdsDeposit) body.depositReturned = true;
    setBusy(true);
    try {
      const { data } = await api.post<Rental>(`/v1/rentals/${rental.id}/return`, body);
      onDone(data);
    } catch (err) {
      onError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form id="return" className={`card ${styles.returnCard}`} onSubmit={submit} aria-labelledby="return-title">
      <div className="card-head">
        <h2 id="return-title">รับคืน</h2>
        {p && (p.lateMinutes > 0 ? <span className="badge badge-danger">เลย {Math.floor(p.lateMinutes / 60)}:{String(p.lateMinutes % 60).padStart(2, '0')} ชม.</span> : <span className="badge badge-ok">ตรงเวลา</span>)}
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {preview.error && <div className="alert alert-danger">{preview.error}</div>}
        {hasUnit && (
          <div className={styles.returnPhotos}>
            <span className={styles.subhead}>
              รูปรถตอนรับคืน <span className="muted">· มุมขวาล่างของแต่ละช่อง = รูปตอนปล่อย ใช้เทียบรอยใหม่</span>
            </span>
            <PhotoSlots rentalId={rental.id} stage="return" photos={photos} onUploaded={onPhotos} />
            {returnCount < PHOTO_SLOTS.length && (
              <div className="alert alert-warn">ยังถ่ายรูปตอนรับคืนไม่ครบ ({returnCount}/{PHOTO_SLOTS.length}) · ถ้ามีรอยใหม่ ต้องมีรูปเป็นหลักฐาน</div>
            )}
          </div>
        )}
        <div className={styles.kv}>
          <span className="muted">ค่าคืนช้าที่ระบบคิด</span>
          <b>{p ? baht(p.suggestedLateFee) : '…'}</b>
        </div>
        <label className="check">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          แก้ค่าคืนช้า <span className="muted">(ต้องใส่เหตุผล · เจ้าของเห็นในประวัติ)</span>
        </label>
        {override && (
          <>
            <label className="field">
              ค่าคืนช้า (บาท)
              <input className="input" inputMode="decimal" value={lateAmount} onChange={(e) => setLateAmount(moneyInput(e.target.value))} placeholder="0" />
            </label>
            <ReasonPicker kind="late_fee" label="เหตุผลที่แก้ค่าคืนช้า" value={lateReason} onChange={setLateReason} />
          </>
        )}
        <div className={styles.grid2}>
          {hasUnit && (
            <label className="field">
              เลขไมล์ <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
              <input className="input" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(onlyDigits(e.target.value))} />
            </label>
          )}
          <label className="field">
            ค่าน้ำมัน (บาท) <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
            <input className="input" inputMode="decimal" value={fuel} onChange={(e) => setFuel(moneyInput(e.target.value))} placeholder="0" />
          </label>
          <label className="field">
            ค่าเสียหาย (บาท) <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
            <input className="input" inputMode="decimal" value={damage} onChange={(e) => setDamage(moneyInput(e.target.value))} placeholder="0" />
          </label>
          {(damageMinor ?? 0) > 0 && (
            <label className="field">
              รายละเอียดความเสียหาย
              <TextArea value={damageNote} onChange={(v) => setDamageNote(v)} max={TEXT_MAX.damageNote} placeholder="เช่น รอยขีดข่วนบังโคลนหน้าซ้าย ยาวประมาณ 10 ซม. ลูกค้ายอมรับว่าล้มที่ทางลงหาด" />
            </label>
          )}
        </div>
        <div className={styles.kv}>
          <span className="muted">ยอดเพิ่มตอนรับคืน</span>
          <b>{baht(extra)}</b>
        </div>
        {holdsDeposit && (
          <label className={`check ${styles.depositBack}`} data-on={depositBack || undefined}>
            <input type="checkbox" checked={depositBack} onChange={(e) => setDepositBack(e.target.checked)} />
            <span>
              {rental.depositMethod === 'passport' ? (
                <>
                  <b>คืนพาสปอร์ตช่อง {rental.drawerSlot}</b> ให้ {rental.passportName} แล้ว
                  <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                    เทียบหน้ากับรูปในพาสปอร์ตก่อนยื่น · บันทึกว่าใครเป็นคนคืน
                  </span>
                </>
              ) : (
                <>
                  <b>คืนเงินมัดจำ {baht(rental.deposit ?? 0)}</b> ให้ลูกค้าแล้ว
                  <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                    เงินออกจากลิ้นชักของกะคุณ · ค่าเสียหาย/ค่าน้ำมันเก็บแยกในบิล
                  </span>
                </>
              )}
            </span>
          </label>
        )}
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-block" disabled={busy || !p || (holdsDeposit && !depositBack)}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : 'ยืนยันรับคืน'}
        </button>
      </div>
    </form>
  );
}

function CancelCard({
  id,
  released,
  freeCancel,
  window: win,
  deposit,
  onDone,
  onError,
}: {
  id: string;
  released: boolean;
  freeCancel: boolean;
  window: ReturnType<typeof cancelWindow>;
  deposit: string | null;
  onDone: (r: Rental) => void;
  onError: (t: string) => void;
}) {
  const [reason, setReason] = useState<ReasonValue>(emptyReason);
  return (
    <section className="card">
      <div className="card-head">
        <h2>ยกเลิกสัญญา</h2>
        {!freeCancel && <span className="badge badge-owner">เจ้าของเท่านั้น</span>}
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p className="muted" style={{ fontSize: 13 }}>
          ของกลับเข้าร้าน และยอดของสัญญานี้ในบิลที่ยังเปิดถูกหักคืน · บันทึกเป็นรายการเสี่ยง
          {released ? ' · เจ้าของได้รับแจ้งทุกครั้ง' : ''}
          {freeCancel ? ' · ไม่คิดค่าบริการระบบ' : ' · ค่าบริการระบบของคันนี้ยังคิด'}
        </p>
        {released && freeCancel && win.until && (
          <p style={{ fontSize: 13 }}>
            ปล่อยไปแล้ว {win.minutesSince} นาที · ยกเลิกได้ถึง {timeText(win.until)} <span className="muted">(เวลาจากระบบ ไม่ใช่นาฬิกาเครื่อง)</span>
          </p>
        )}
        {deposit && <div className="alert alert-warn">คืน{deposit}ให้ลูกค้าก่อนกดยกเลิก</div>}
        <ReasonPicker kind="rental_cancel" value={reason} onChange={setReason} />
        <ConfirmButton
          label="ยกเลิกสัญญา"
          danger
          className="btn btn-danger btn-block"
          onConfirm={async () => {
            if (!reasonReady(reason)) return onError('เลือกหรือพิมพ์เหตุผลก่อนยกเลิก');
            try {
              const { data } = await api.post<Rental>(`/v1/rentals/${id}/cancel`, reasonPayload(reason));
              onDone(data);
            } catch (e) {
              onError(messageFor(e));
            }
          }}
        />
      </div>
    </section>
  );
}

/** พนักงาน/ผู้จัดการ เลย 15 นาทีหลังปล่อย: บอกเหตุผลที่ไม่มีปุ่ม + ส่งลิงก์ให้เจ้าของ (FIX-DAY-05c) */
function CancelLateNotice({ rentalId, minutesSince }: { rentalId: string; minutesSince: number }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/rentals/${rentalId}`);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }
  return (
    <section className="card" aria-labelledby="cancel-late-title">
      <div className="card-head">
        <h2 id="cancel-late-title">ยกเลิกสัญญา</h2>
        <span className="badge badge-owner">เจ้าของเท่านั้น</span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <p style={{ fontSize: 14 }}>
          <b>เลย 15 นาทีหลังปล่อยแล้ว · ให้เจ้าของร้านยกเลิก</b>
          <span className="muted" style={{ display: 'block', fontSize: 13 }}>
            ปล่อยไปแล้ว {minutesSince} นาที · เจ้าของยกเลิกได้จากเครื่องของเจ้าของ
          </span>
        </p>
        <button type="button" className="btn btn-block" onClick={() => void copy()}>
          คัดลอกลิงก์สัญญานี้ ส่งให้เจ้าของ
        </button>
        {copied && (
          <span role="status" className="muted" style={{ fontSize: 13 }}>
            {copied === 'ok' ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกไม่ได้ · เปิดเมนูแชร์ของเบราว์เซอร์แทน'}
          </span>
        )}
      </div>
    </section>
  );
}

function depositText(r: Rental): string {
  return r.depositMethod === 'passport' ? `พาสปอร์ตช่อง ${r.drawerSlot ?? '-'}` : `เงินมัดจำ ${baht(r.deposit ?? 0)}`;
}

/** รูปเพิ่มตอนปล่อย (รอย/รายละเอียด จากการกดค้าง) */
function ExtraPhotos({ photos }: { photos: Media[] }) {
  const extras = photos.filter((p) => p.stage === 'checkout' && p.slot === 'damage');
  if (!extras.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b style={{ fontSize: 13 }}>รูปเพิ่มตอนปล่อย ({extras.length})</b>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
        {extras.map((m) => (
          <a key={m.id} href={mediaUrl(m.id)} target="_blank" rel="noreferrer">
            <img src={mediaUrl(m.id)} alt="รูปเพิ่มตอนปล่อย" loading="lazy" style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 3, display: 'block' }} />
          </a>
        ))}
      </div>
    </div>
  );
}

/** ลายเซ็นลูกค้า (mock 1.05) · หน้าเซ็นเป็นภาษาอังกฤษและล็อกไว้จนพนักงานใส่รหัสผ่าน */
function SignStatus({ rental }: { rental: RentalWithSign }) {
  if (rental.signedAt) {
    return (
      <div className="alert alert-ok">
        ลูกค้าเซ็นแล้ว · {rental.signerName} · {dateTimeText(rental.signedAt)}
      </div>
    );
  }
  if (rental.status !== 'active') return <p className="muted">ไม่มีลายเซ็นลูกค้าในสัญญานี้</p>;
  return (
    <div className={styles.signRow}>
      <span className="muted" style={{ flex: 1 }}>
        ลูกค้ายังไม่ได้เซ็นสัญญา · ยื่นเครื่องให้ลูกค้าอ่านเงื่อนไขและเซ็น (ไทย/อังกฤษ)
      </span>
      <Link className="btn btn-primary" href={`/sign/${rental.id}`}>
        ให้ลูกค้าเซ็น
      </Link>
    </div>
  );
}
