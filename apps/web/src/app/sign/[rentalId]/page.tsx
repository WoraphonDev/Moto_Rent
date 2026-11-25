'use client';

import { AssetImage, visualKind } from '@/components/asset-visual';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { api, ApiError, type Me } from '@/lib/api';
import { mediaUrl, uploadForm, type Media, type RentalWithSign } from '@/lib/api-p1';
import { baht } from '@/lib/format';
import { channels } from '../../q/[token]/channels';
import { PrivacyNote } from './privacy-note';
import styles from './sign.module.css';

type Lang = 'en' | 'th';

const SLOT_LABEL: Record<Lang, Record<string, string>> = {
  en: { front: 'Front', back: 'Back', left: 'Left side', right: 'Right side', odometer: 'Odometer', fuel: 'Fuel gauge', damage: 'Detail' },
  th: { front: 'หน้า', back: 'หลัง', left: 'ด้านซ้าย', right: 'ด้านขวา', odometer: 'เลขไมล์', fuel: 'น้ำมัน', damage: 'รายละเอียด' },
};

const AGREEMENTS: Record<Lang, string[]> = {
  en: [
    'I hold a valid driving licence for this type of vehicle.',
    'I will wear a helmet at all times and follow Thai traffic law.',
    'I am responsible for damage, loss, theft and traffic fines during the rental.',
    'I understand the return time, and that late returns and missing fuel are charged.',
  ],
  th: [
    'ฉันมีใบขับขี่ที่ใช้ได้สำหรับรถประเภทนี้',
    'ฉันจะสวมหมวกกันน็อกตลอดเวลาและทำตามกฎจราจร',
    'ฉันรับผิดชอบความเสียหาย การสูญหาย การถูกขโมย และค่าปรับจราจรระหว่างเช่า',
    'ฉันเข้าใจเวลาคืนรถ และการคืนช้าหรือน้ำมันไม่เต็มมีค่าใช้จ่าย',
  ],
};

const RULES: Record<Lang, string[]> = {
  en: [
    'A valid driving licence is required for this type of vehicle.',
    'Driver and passenger must wear a helmet at all times.',
    'No driving under the influence of alcohol or drugs.',
    'You are responsible for damage, loss, theft and traffic fines during the rental.',
    'Return with the same fuel level, or a fuel charge applies.',
  ],
  th: [
    'ต้องมีใบขับขี่ที่ใช้ได้สำหรับรถประเภทนี้',
    'ผู้ขับและผู้ซ้อนต้องสวมหมวกกันน็อกตลอดเวลา',
    'ห้ามขับขณะเมาหรือใช้สารเสพติด',
    'ผู้เช่ารับผิดชอบความเสียหาย การสูญหาย การถูกขโมย และค่าปรับจราจรระหว่างเช่า',
    'คืนรถด้วยน้ำมันระดับเดิม ไม่เช่นนั้นคิดค่าน้ำมัน',
  ],
};

const T = {
  en: {
    steps: ['Check contract & photos', 'Rules', 'Sign'],
    kicker: 'Rental agreement',
    returnBy: 'Return by',
    pickup: 'Pick-up',
    vehicle: 'Vehicle / items',
    stay: 'Staying at',
    room: 'room',
    checkout: 'check-out',
    payment: 'Payment',
    payNow: 'Pay now at the shop',
    payLater: 'Pay later',
    payBefore: (d: string) => `before you check out (${d})`,
    deposit: 'Deposit held by the shop',
    passport: 'Passport · kept at the shop',
    cash: (v: string) => `Cash ${v}`,
    none: 'No deposit',
    total: 'Total so far',
    late: (grace: number, half: string, halfAmt: string, day: string) =>
      `Up to ${grace} minutes late: free · up to ${half}: half a day (${halfAmt}) · later: a full day (${day}) for each day late.`,
    photosTitle: 'Vehicle condition at pick-up',
    photosHint: 'We took these photos together. Please check them before signing.',
    marks: 'Existing marks',
    rulesTitle: 'Rules',
    confirm: 'Please confirm',
    signTitle: 'Sign',
    name: 'Full name (as in passport)',
    next: 'Next',
    back: 'Back',
    submit: 'Sign & confirm',
    saving: 'Saving…',
    needAll: 'Tick all boxes to continue.',
    needSign: 'Enter your name and sign in the box to continue.',
    help: 'Problem with the vehicle on the road? Contact the shop:',
    thanks: (n: string) => `Thank you, ${n}!`,
    thanksText: 'Your signed agreement is saved. Please hand the device back to our staff.',
    already: (n: string | null, d: string) => `Already signed by ${n} on ${d}.`,
    notActive: 'This rental is no longer active.',
    staffExit: 'Staff: exit',
    staffBack: 'Staff: back to rental',
    padHelp: 'Sign with your finger inside the box.',
    clear: 'Clear',
  },
  th: {
    steps: ['ตรวจสัญญาและรูปรถ', 'กฎ', 'เซ็น'],
    kicker: 'สัญญาเช่า',
    returnBy: 'คืนรถภายใน',
    pickup: 'รับรถ',
    vehicle: 'รถ / ของ',
    stay: 'ที่พัก',
    room: 'ห้อง',
    checkout: 'เช็คเอาท์',
    payment: 'การจ่าย',
    payNow: 'จ่ายที่ร้านตอนนี้',
    payLater: 'จ่ายภายหลัง',
    payBefore: (d: string) => `ก่อนเช็คเอาท์ (${d})`,
    deposit: 'มัดจำที่ร้านถือไว้',
    passport: 'พาสปอร์ต · ร้านเก็บไว้ให้',
    cash: (v: string) => `เงินสด ${v}`,
    none: 'ไม่มีมัดจำ',
    total: 'ยอดตอนนี้',
    late: (grace: number, half: string, halfAmt: string, day: string) => `คืนช้าไม่เกิน ${grace} นาที ไม่คิด · ไม่เกิน ${half} คิดครึ่งวัน (${halfAmt}) · เกินกว่านั้นคิดเต็มวัน (${day}) ต่อวันที่เลย`,
    photosTitle: 'สภาพรถตอนรับ',
    photosHint: 'เราถ่ายรูปเหล่านี้ด้วยกัน กรุณาดูก่อนเซ็น',
    marks: 'จุดสังเกตเดิม',
    rulesTitle: 'กฎ',
    confirm: 'กรุณายืนยัน',
    signTitle: 'เซ็น',
    name: 'ชื่อ–นามสกุล',
    next: 'ถัดไป',
    back: 'ย้อนกลับ',
    submit: 'เซ็นและยืนยัน',
    saving: 'กำลังบันทึก…',
    needAll: 'ติ๊กให้ครบทุกข้อเพื่อไปต่อ',
    needSign: 'ใส่ชื่อและเซ็นในกรอบเพื่อไปต่อ',
    help: 'รถมีปัญหาระหว่างทาง? ติดต่อร้าน:',
    thanks: (n: string) => `ขอบคุณ คุณ${n}`,
    thanksText: 'บันทึกสัญญาที่เซ็นแล้ว กรุณาคืนเครื่องให้พนักงาน',
    already: (n: string | null, d: string) => `เซ็นแล้วโดย ${n} เมื่อ ${d}`,
    notActive: 'สัญญานี้ไม่ได้ใช้งานแล้ว',
    staffExit: 'พนักงาน: ออก',
    staffBack: 'พนักงาน: กลับไปที่สัญญา',
    padHelp: 'ใช้นิ้วเซ็นในกรอบ',
    clear: 'ล้าง',
  },
} as const;

const ERROR_TEXT: Record<Lang, Record<string, string>> = {
  en: {
    already_signed: 'This agreement has already been signed.',
    rental_closed: 'This rental is no longer active.',
    signature_required: 'Please sign in the box.',
    network_error: 'No connection. Please try again.',
    wrong_password: 'Wrong password.',
    rate_limited: 'Too many attempts. Please wait a moment.',
  },
  th: {
    already_signed: 'สัญญานี้เซ็นแล้ว',
    rental_closed: 'สัญญานี้ไม่ได้ใช้งานแล้ว',
    signature_required: 'กรุณาเซ็นในกรอบ',
    network_error: 'ไม่มีอินเทอร์เน็ต ลองอีกครั้ง',
    wrong_password: 'รหัสผ่านไม่ถูกต้อง',
    rate_limited: 'ลองหลายครั้งเกินไป รอสักครู่',
  },
};

const when = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayText = (d: string, lang: Lang) => new Date(`${d}T00:00:00`).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const hrs = (m: number, lang: Lang) => (lang === 'th' ? `${Math.floor(m / 60)} ชม.${m % 60 ? ` ${m % 60} นาที` : ''}` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

/**
 * ลูกค้าเซ็นสัญญาบนเครื่องของร้าน (mock sign แบบ 2 · ทีละ 3 ขั้น · ช่วง 5)
 * 1 ตรวจสัญญาและรูปรถ → 2 กฎ (ติ๊กครบ) → 3 เซ็น · EN/ไทย (คนไทยเปิดมาเป็นไทย)
 * เวลาคืนเด่น + กฎคืนช้าเป็นตัวเลข · ที่พัก · จ่ายภายหลัง · มัดจำที่ร้านถือ · ป้ายรถ + จุดสังเกตเดิม · ช่องทางติดต่อร้าน
 * หน้านี้ล็อกไว้: ไม่มีเมนู กดย้อนกลับไม่ได้ ออกได้เมื่อพนักงานใส่รหัสผ่านของตัวเองเท่านั้น
 */
export default function SignPage() {
  const { rentalId } = useParams<{ rentalId: string }>();
  const router = useRouter();
  const [rental, setRental] = useState<RentalWithSign | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [photos, setPhotos] = useState<Media[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang>('en');
  const [step, setStep] = useState(0);
  const [checks, setChecks] = useState<boolean[]>([false, false, false, false]);
  const [name, setName] = useState('');
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const t = T[lang];
  // เปลี่ยนขั้น = ย้ายโฟกัสไปหัวข้อของขั้น (โปรแกรมอ่านจอรู้ว่าเปลี่ยนหน้า)
  const stepHead = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    stepHead.current?.focus();
  }, [step]);

  useEffect(() => {
    (async () => {
      try {
        // ล็อก session นี้ไว้กับสัญญานี้ที่เซิร์ฟเวอร์ก่อนยื่นเครื่องให้ลูกค้า (ออกได้ด้วยรหัสพนักงานเท่านั้น)
        await api.post(`/v1/rentals/${encodeURIComponent(rentalId)}/customer-mode`);
        const [r, m, md] = await Promise.all([
          api.get<RentalWithSign>(`/v1/rentals/${encodeURIComponent(rentalId)}`),
          api.get<Me>('/v1/auth/me'),
          api.get<Media[]>(`/v1/media?rentalId=${encodeURIComponent(rentalId)}`),
        ]);
        setRental(r.data);
        setName(r.data.customer.fullName);
        setMe(m.data);
        // คนไทยเปิดมาเป็นภาษาไทย · ต่างชาติ/ไม่ระบุ เป็นอังกฤษ
        if (r.data.customer.kind === 'thai') setLang('th');
        setPhotos(md.data.filter((x) => x.kind === 'vehicle_photo' && x.stage === 'checkout'));
      } catch (e) {
        // สัญญาจบแล้ว (คืน/ยกเลิก): ระบบไม่ล็อกเครื่องเข้าโหมดลูกค้า · บอกตรงๆ และให้พนักงานกลับได้เลย (FIX-DAY-10)
        if (e instanceof ApiError && e.code === 'rental_closed') setClosed(true);
        else setLoadError(e instanceof ApiError && e.status === 401 ? 'Staff must sign in on this device first.' : 'Could not load this agreement.');
      }
    })();
  }, [rentalId]);

  // ล็อกหน้าจอ: ปุ่มย้อนกลับของเบราว์เซอร์/มือถือไม่พาออกจากหน้านี้
  useEffect(() => {
    history.pushState(null, '', location.href);
    const stay = () => history.pushState(null, '', location.href);
    window.addEventListener('popstate', stay);
    return () => window.removeEventListener('popstate', stay);
  }, []);

  const ready = checks.every(Boolean) && name.trim().length >= 2 && hasInk && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step < 2) {
      if (step === 1 && !checks.every(Boolean)) return;
      setStep((s) => s + 1);
      window.scrollTo({ top: 0 });
      return;
    }
    if (!ready || !canvasRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await new Promise<Blob>((ok, fail) => canvasRef.current!.toBlob((b) => (b ? ok(b) : fail(new Error())), 'image/png'));
      const form = new FormData();
      form.append('signerName', name.trim());
      form.append('accepted', 'true');
      form.append('signature', blob, 'signature.png');
      await uploadForm(`/v1/rentals/${encodeURIComponent(rentalId)}/sign`, form);
      setDone(true);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof ApiError ? (ERROR_TEXT[lang][err.code] ?? `${lang === 'th' ? 'เกิดข้อผิดพลาด' : 'Something went wrong'} (${err.code}).`) : lang === 'th' ? 'เกิดข้อผิดพลาด' : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const exit = () => router.replace(`/rentals/${rentalId}`);
  const s = me?.settings;
  const shop = me?.org.name ?? '';
  const perDay = rental ? rental.items.reduce((sum, i) => sum + i.pricePerDay * i.quantity, 0) : 0;
  const vehicles = rental?.items.filter((i) => i.assetId) ?? [];
  // ช่องทางชุดเดียวกับหน้า QR ติดรถ · ข้อความมีรหัสรถคันแรก
  const contacts = channels(
    {
      shopName: shop,
      shopSlug: '',
      code: vehicles[0]?.code ?? '',
      typeId: '',
      typePublicName: '',
      contactWhatsapp: s?.contactWhatsapp ?? null,
      contactPhone: s?.contactPhone ?? null,
      contactLine: s?.contactLine ?? null,
      contactMessenger: s?.contactMessenger ?? null,
      contactInstagram: s?.contactInstagram ?? null,
      bookingEnabled: false,
      hasCover: false,
    },
    lang,
  ).map((c) => ({ k: c.key === 'tel' ? (lang === 'th' ? 'โทร' : 'Call') : c.label, href: c.href }));
  const stepOk = step === 0 || (step === 1 && checks.every(Boolean)) || (step === 2 && ready);

  return (
    <main className={styles.page} lang={lang}>
      <header className={styles.top}>
        <span className={styles.brand}>
          <span className="sun" aria-hidden="true" />
          {shop || 'Rental'}
        </span>
        <span className={styles.langs} role="group" aria-label="Language · ภาษา">
          {(['en', 'th'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l === 'en' ? 'EN' : 'ไทย'}
            </button>
          ))}
        </span>
        <button type="button" className={styles.staffBtn} onClick={() => setExitOpen(true)}>
          {t.staffExit}
        </button>
      </header>

      {loadError && <div className={`${styles.card} ${styles.notice}`}>{loadError}</div>}
      {closed && (
        <section className={`${styles.card} ${styles.notice}`} aria-live="polite">
          <p>This rental is no longer active. Please hand the device back to our staff.</p>
          <p lang="th">สัญญานี้จบแล้ว (คืนหรือยกเลิก) · เครื่องไม่ได้อยู่ในโหมดลูกค้า</p>
          <button type="button" className={styles.primary} onClick={() => router.replace(`/rentals/${rentalId}`)}>
            Staff: back to rental · กลับไปที่สัญญา
          </button>
        </section>
      )}

      {rental && done && (
        <section className={`${styles.card} ${styles.thanks}`} aria-live="polite">
          <span className={styles.sunBig} aria-hidden="true" />
          <h1>{t.thanks(name.trim())}</h1>
          <p>{t.thanksText}</p>
          <button type="button" className={styles.primary} onClick={() => setExitOpen(true)}>
            {t.staffBack}
          </button>
        </section>
      )}

      {rental && !done && (rental.signedAt || rental.status !== 'active') && (
        <section className={`${styles.card} ${styles.notice}`}>{rental.signedAt ? t.already(rental.signerName, when(rental.signedAt, lang)) : t.notActive}</section>
      )}

      {rental && !done && !rental.signedAt && rental.status === 'active' && (
        <form className={styles.flow} onSubmit={submit}>
          <h2 ref={stepHead} tabIndex={-1} className="sr-only">
            {`${step + 1}/3 · ${t.steps[step]}`}
          </h2>
          <ol className={styles.steps} aria-label={lang === 'th' ? 'ขั้นตอน' : 'Steps'}>
            {t.steps.map((label, i) => (
              <li key={label} data-state={i < step ? 'done' : i === step ? 'now' : 'next'} aria-current={i === step ? 'step' : undefined}>
                <span>{i < step ? '✓' : i + 1}</span>
                {label}
              </li>
            ))}
          </ol>

          {step === 0 && (
            <>
              <div>
                <p className={styles.kicker}>{t.kicker}</p>
                <h1 className={styles.title}>{rental.customer.fullName}</h1>
              </div>
              <section className={`${styles.card} ${styles.returnBox}`} aria-labelledby="return-title">
                <span id="return-title">{t.returnBy}</span>
                <b>{when(rental.dueAt, lang)}</b>
                {s?.lateGraceMinutes !== undefined && s.lateHalfDayUntilMinutes !== undefined && perDay > 0 && (
                  <small>{t.late(s.lateGraceMinutes, hrs(s.lateHalfDayUntilMinutes, lang), baht(Math.round(perDay / 2)), baht(perDay))}</small>
                )}
              </section>

              <section className={styles.card} aria-labelledby="summary-title">
                <h2 id="summary-title" className="sr-only">
                  {t.kicker}
                </h2>
                {vehicles.length > 0 && (
                  <ul className={styles.chips}>
                    {vehicles.map((i) => (
                      <li key={i.id}>
                        {i.coverMediaId && <AssetImage mediaId={i.coverMediaId} kind={visualKind(i.publicLabel ?? i.label, 'unit')} alt="" ratio={1} />}
                        <span>
                          <b>{i.code}</b> {[i.model, i.color, i.plate].filter(Boolean).join(' · ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <dl className={styles.facts}>
                  <dt>{t.vehicle}</dt>
                  <dd>{rental.items.map((i) => i.publicLabel ?? i.label).join(', ')}</dd>
                  <dt>{t.pickup}</dt>
                  <dd>{when(rental.startAt, lang)}</dd>
                  {(rental.stayName || rental.stayRoom) && (
                    <>
                      <dt>{t.stay}</dt>
                      <dd>
                        {[rental.stayName, rental.stayRoom ? `${t.room} ${rental.stayRoom}` : null, rental.stayCheckoutDate ? `${t.checkout} ${dayText(rental.stayCheckoutDate, lang)}` : null].filter(Boolean).join(' · ')}
                      </dd>
                    </>
                  )}
                  <dt>{t.payment}</dt>
                  <dd>
                    {/* ไม่แสดงเหตุผลจ่ายภายหลัง (พนักงานพิมพ์เองได้ · เป็นเรื่องภายในร้าน) */}
                    {rental.paymentMode === 'pay_now' ? t.payNow : `${t.payLater}${rental.stayCheckoutDate ? ` · ${t.payBefore(dayText(rental.stayCheckoutDate, lang))}` : ''}`}
                  </dd>
                  <dt>{t.deposit}</dt>
                  <dd>{rental.depositMethod === 'passport' ? t.passport : rental.depositMethod === 'cash' ? t.cash(baht(rental.deposit ?? 0)) : t.none}</dd>
                  <dt>{t.total}</dt>
                  <dd>
                    <b>{baht(rental.total)}</b>
                  </dd>
                </dl>
              </section>

              {(photos.length > 0 || vehicles.some((i) => i.marks)) && (
                <section className={styles.card} aria-labelledby="photos-title">
                  <h2 id="photos-title">{t.photosTitle}</h2>
                  {photos.length > 0 && <p className={styles.muted}>{t.photosHint}</p>}
                  {vehicles.some((i) => i.marks) && (
                    <p className={styles.marks}>
                      {t.marks}:{' '}
                      {vehicles
                        .filter((i) => i.marks)
                        .map((i) => `${i.code} ${i.marks}`)
                        .join(' · ')}
                    </p>
                  )}
                  <ul className={styles.photos}>
                    {photos.map((p) => (
                      <li key={p.id}>
                        <img src={mediaUrl(p.id)} alt={`${t.photosTitle}: ${SLOT_LABEL[lang][p.slot ?? ''] ?? p.slot}`} loading="lazy" />
                        <span>{SLOT_LABEL[lang][p.slot ?? ''] ?? p.slot}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {step === 1 && (
            <section className={styles.card} aria-labelledby="rules-title">
              <h2 id="rules-title">{t.rulesTitle}</h2>
              <ul className={styles.rules}>
                {RULES[lang].map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <fieldset className={styles.checks}>
                <legend>{t.confirm}</legend>
                {AGREEMENTS[lang].map((text, i) => (
                  <label key={text} className={styles.check}>
                    <input type="checkbox" checked={checks[i]} onChange={(e) => setChecks((c) => c.map((v, j) => (j === i ? e.target.checked : v)))} />
                    <span>{text}</span>
                  </label>
                ))}
              </fieldset>
            </section>
          )}

          {step === 2 && (
            <section className={styles.card} aria-labelledby="sign-title">
              <h2 id="sign-title">{t.signTitle}</h2>
              <label className={styles.field}>
                {t.name}
                <input className={styles.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" required />
              </label>
              <SignaturePad canvasRef={canvasRef} onInk={setHasInk} help={t.padHelp} clear={t.clear} label={lang === 'th' ? 'กรอบเซ็นชื่อ ใช้นิ้วหรือปากกาเซ็นในกรอบ' : 'Signature box. Draw your signature with your finger or a stylus.'} />
              {error && (
                <div className={styles.error} role="alert">
                  {error}
                </div>
              )}
              <PrivacyNote lang={lang} />
            </section>
          )}

          {contacts.length > 0 && (
            <p className={styles.help}>
              {t.help}{' '}
              {contacts.map((c, i) => (
                <span key={c.k}>
                  {i > 0 && ' · '}
                  <a href={c.href} target="_blank" rel="noreferrer">
                    {c.k}
                  </a>
                </span>
              ))}
            </p>
          )}

          <div className={styles.navBar}>
            {step > 0 && (
              <button type="button" className={styles.secondary} onClick={() => setStep((x) => x - 1)}>
                {t.back}
              </button>
            )}
            <button className={styles.primary} disabled={!stepOk || busy}>
              {step < 2 ? t.next : busy ? t.saving : t.submit}
            </button>
          </div>
          {!stepOk && !busy && <p className={styles.muted}>{step === 1 ? t.needAll : t.needSign}</p>}
        </form>
      )}

      {exitOpen && <StaffExit onCancel={() => setExitOpen(false)} onOk={exit} />}
    </main>
  );
}

/** ช่องเซ็นด้วยนิ้ว/ปากกา (pointer events) · ปรับความคมตามความละเอียดจอ */
function SignaturePad({ canvasRef, onInk, help, clear, label }: { canvasRef: React.RefObject<HTMLCanvasElement | null>; onInk: (v: boolean) => void; help: string; clear: string; label: string }) {
  const drawing = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const setup = useCallback(() => {
    const c = canvasRef.current;
    const w = wrapRef.current;
    if (!c || !w) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = w.clientWidth;
    const height = 200;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    c.style.width = `${width}px`;
    c.style.height = `${height}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1a1a1a';
    onInk(false);
  }, [canvasRef, onInk]);

  useEffect(() => {
    setup();
    // หมุนจอ/ย่อหน้าต่าง = ล้างแล้วเซ็นใหม่ (ขนาดช่องเปลี่ยน)
    window.addEventListener('resize', setup);
    return () => window.removeEventListener('resize', setup);
  }, [setup]);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  return (
    <div className={styles.padWrap} ref={wrapRef}>
      <p className={styles.muted} id="pad-help">
        {help}
      </p>
      <canvas
        ref={canvasRef}
        className={styles.pad}
        role="img"
        aria-label={label}
        aria-describedby="pad-help"
        onPointerDown={(e) => {
          const ctx = e.currentTarget.getContext('2d');
          if (!ctx) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const [x, y] = point(e);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 0.1, y + 0.1);
          ctx.stroke();
          onInk(true);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext('2d');
          const [x, y] = point(e);
          ctx?.lineTo(x, y);
          ctx?.stroke();
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      />
      <button type="button" className={styles.clear} onClick={setup}>
        {clear}
      </button>
    </div>
  );
}

/** พนักงานใส่รหัสผ่านของตัวเองเพื่อออกจากหน้าลูกค้า */
function StaffExit({ onCancel, onOk }: { onCancel: () => void; onOk: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/v1/auth/confirm-staff', { password });
      onOk();
    } catch (err) {
      setError(err instanceof ApiError ? (ERROR_TEXT.en[err.code] ?? 'Wrong password.') : 'Wrong password.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="exit-title">
      <form className={`${styles.card} ${styles.dialog}`} onSubmit={submit}>
        <h2 id="exit-title">Staff only · พนักงานเท่านั้น</h2>
        <label className={styles.field}>
          รหัสผ่านของพนักงานที่เข้าระบบอยู่
          <input className={styles.input} type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}
        <div className={styles.dialogActions}>
          <button type="button" className={styles.secondary} onClick={onCancel}>
            Cancel
          </button>
          <button className={styles.primary} disabled={busy || !password}>
            {busy ? '…' : 'Exit'}
          </button>
        </div>
      </form>
    </div>
  );
}
