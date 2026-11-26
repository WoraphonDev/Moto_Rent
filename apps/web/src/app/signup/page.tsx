'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { messageFor, passwordChecks } from '@/lib/messages';
import {
  newSignupAttempt,
  normalizePhone,
  payloadKeyOf,
  resolvesSignupAttempt,
  resolveStatusOf,
  signupBody,
  signupErrorFrom,
  slugFromName,
  validateSignup,
  type SignupAttempt,
  type SignupErrors,
  type SignupField,
  type SignupForm,
} from '@/lib/signup';
import { legalVersionLabel } from '@/lib/legal';
import { REMEMBERED_USERNAME, resetIdleLock, writeLocal } from '@/lib/storage';
import styles from './signup.module.css';
import { Busy } from '@/components/busy';

const EMPTY: SignupForm = { shopName: '', slug: '', displayName: '', username: '', email: '', phone: '', password: '' };
const ORDER: SignupField[] = ['shopName', 'slug', 'displayName', 'username', 'email', 'phone', 'password'];

/** สมัครร้านใหม่ด้วยตัวเอง (mock "Step 2 · ร้านสมัครเอง") · สมัครเสร็จเข้าระบบเป็นเจ้าของร้านทันที */
export default function SignupPage() {
  const router = useRouter();
  const [form, setForm] = useState<SignupForm>(EMPTY);
  const [confirm, setConfirm] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // B9 · AUTH-08c ยินยอมข้อกำหนด/ความเป็นส่วนตัว (ไม่อยู่ใน SignupForm · ไม่เปลี่ยนรหัสคำขอ)
  const [agreed, setAgreed] = useState(false);
  const [agreeError, setAgreeError] = useState(false);
  // คำขอที่ส่งไปแล้วยังไม่รู้ผล (เน็ตขาด/คำตอบไม่ครบ/server ล้ม/429) · ผูกกับคำขอนั้น ไม่ใช่กับฟอร์ม
  // ลืมได้เมื่อ server ตัดสินคำขอนั้นแล้วเท่านั้น (mock "สมัครร้าน · ไม่รู้ผล" และ "สร้างไว้แล้วแต่กู้ไม่ได้ / ลองบ่อยเกินไป")
  const [uncertain, setUncertain] = useState<SignupAttempt | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  // คำขอก่อนหน้าสร้างร้านแล้วแต่กู้จากหน้านี้ไม่ได้ → ไปเข้าระบบ · ไม่สมัครร้านใหม่จากหน้านี้ (Zo เลือก 2026-11-23)
  const [unrecoverable, setUnrecoverable] = useState<{ slug: string; username: string } | null>(null);

  const phone = normalizePhone(form.phone);
  const currentKey = payloadKeyOf(signupBody(form));
  const editedSinceUncertain = !!uncertain && uncertain.payloadKey !== currentKey;
  const checks = useMemo(
    () => passwordChecks(form.password, confirm, [form.username.trim(), phone, form.slug.trim()], 'ไม่มีชื่อผู้ใช้ เบอร์โทร หรือชื่อย่อร้านอยู่ในรหัส'),
    [form.password, confirm, form.username, phone, form.slug],
  );
  const passwordReady = checks.every((c) => c.ok);

  function set<K extends SignupField>(key: K, value: string) {
    setBanner(null);
    setForm((f) => {
      const next = { ...f, [key]: value };
      // เติมชื่อย่อร้านให้จากชื่อร้านภาษาอังกฤษ จนกว่าเจ้าของจะแก้ช่องนี้เอง
      if (key === 'shopName' && !slugEdited) next.slug = slugFromName(value);
      return next;
    });
    setErrors((e) => {
      if (!e[key] && !(key === 'shopName' && e.slug && !slugEdited)) return e;
      const n = { ...e };
      delete n[key];
      if (key === 'shopName' && !slugEdited) delete n.slug;
      return n;
    });
  }

  function focusFirst(e: SignupErrors) {
    const first = ORDER.find((k) => e[k]);
    if (first) document.getElementById(`signup-${first}`)?.focus();
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy || unrecoverable) return;
    setBanner(null);
    const local = validateSignup(form);
    if (Object.keys(local).length) {
      setErrors(local);
      focusFirst(local);
      return;
    }
    if (!passwordReady) return;
    if (!agreed) {
      setAgreeError(true);
      document.getElementById('signup-agree')?.focus();
      return;
    }
    setBusy(true);
    const body = signupBody(form);

    function enter(username: string) {
      writeLocal(REMEMBERED_USERNAME, username);
      resetIdleLock();
      router.replace('/');
    }
    function fail(err: unknown) {
      const r = signupErrorFrom(err);
      setErrors(r.fields);
      setBanner(r.banner ?? (Object.keys(r.fields).length ? 'ยังสร้างร้านไม่ได้ · แก้ช่องที่เป็นสีแดงด้านล่าง ข้อมูลช่องอื่นยังอยู่ครบ' : null));
      focusFirst(r.fields);
      setBusy(false);
    }

    function stillUnknown(attempt: SignupAttempt, err: unknown) {
      const limited = err instanceof ApiError && err.code === 'rate_limited';
      setUncertain(attempt);
      setRateLimited(limited);
      setErrors({});
      // ลองบ่อยเกินไป / คำตอบไม่ครบ → บอกเหตุ · เน็ตขาด → แถบไม่รู้ผลอย่างเดียวพอ
      const explain = err instanceof ApiError && (err.code === 'rate_limited' || err.code === 'response_incomplete');
      setBanner(explain ? messageFor(err) : null);
      setBusy(false);
    }

    // มีคำขอที่ยังไม่รู้ผล: ถามผลคำขอนั้นก่อนเสมอ (ไม่สร้างร้าน · server รอคำขอเดิมที่ยังทำงานอยู่ให้จบก่อนตอบ)
    const pending = uncertain;
    if (pending) {
      try {
        const { status, data } = await api.post<unknown>('/v1/auth/signup/resolve', { attempt: pending.key, password: pending.body.password });
        const outcome = resolveStatusOf(data);
        if (outcome === 'ok') return enter(pending.body.username);
        // สร้างคำขอใหม่ได้เฉพาะเมื่อ server ยืนยัน not_created ชัดเจน · body ว่าง/{}/status แปลก = ยังไม่รู้ผล จำคำขอเดิมไว้
        if (outcome !== 'not_created') return stillUnknown(pending, new ApiError(status, 'response_incomplete'));
        // not_created: ยืนยันแล้วว่าไม่ได้สร้าง และคำขอเดิมจะสร้างทีหลังไม่ได้อีก → สมัครตามข้อมูลบนหน้าจอด้วยรหัสใหม่
        setUncertain(null);
        setRateLimited(false);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.code === 'signup_attempt_unrecoverable') {
          // สร้างแล้วแต่กู้จากหน้านี้ไม่ได้ ≠ ไม่ได้สร้าง · ห้ามสมัครใหม่เอง
          const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
          setUnrecoverable({ slug: text(err.data.slug, pending.body.slug), username: text(err.data.username, pending.body.username) });
          setUncertain(null);
          setRateLimited(false);
          setBusy(false);
          return;
        }
        return stillUnknown(pending, err); // ยังไม่รู้ผล (เน็ต/คำตอบไม่ครบ/5xx/429) → จำคำขอเดิมไว้
      }
    }

    const current = newSignupAttempt(body);
    try {
      await api.post('/v1/auth/signup', { ...body, attempt: current.key });
      enter(body.username);
    } catch (err) {
      // ตัดสินแล้ว (ข้อมูลผิด/ชื่อซ้ำ) → แสดงตามจริง · นอกนั้น (รวม 429) ยังไม่รู้ผลของคำขอนี้
      if (resolvesSignupAttempt(err)) return fail(err);
      stillUnknown(current, err);
    }
  }

  return (
    <main className={styles.wrap}>
      <section className={styles.brand} aria-label="ระบบทำอะไรให้ร้าน">
        <div className={styles.brandName}>
          <span className="sun sun-tile" aria-hidden="true" />
          ระบบหลังร้าน
        </div>
        <div>
          <h2 className={styles.pitch}>รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต<br />แม้คุณไม่อยู่ร้าน</h2>
          <p className={styles.pitchSub}>สำหรับร้านเช่ารถที่มีพนักงานดูหน้าร้านแทนเจ้าของ</p>
        </div>
        <ul className={styles.points}>
          <li>ปล่อยรถทุกคันต้องถ่ายรูปครบมุม และรู้ว่าใครเป็นคนปล่อย</li>
          <li>มัดจำเงินสดและพาสปอร์ต รู้ว่าเก็บช่องไหน คืนให้ใครแล้ว</li>
          <li>ปิดกะนับเงินสด นับรถเช้า–เย็น ส่งถึงมือถือเจ้าของ</li>
          <li>พนักงานมีบัญชีของตัวเอง เข้าได้เฉพาะเครื่องที่คุณอนุมัติ</li>
        </ul>
      </section>

      <section className={styles.formSide}>
        <div className={styles.box}>
          <div>
            <h1 className={styles.title}>สมัครร้านใหม่</h1>
            <p className="muted">ใช้เวลาประมาณ 2 นาที · สมัครเสร็จเข้าระบบเป็นเจ้าของร้านทันที</p>
          </div>

          {banner && (
            <div className="alert alert-danger" role="alert">
              {banner}
            </div>
          )}

          {unrecoverable && (
            <div className="alert alert-warn" role="alert">
              <span>
                <b>คำขอก่อนหน้าสร้างร้านไว้แล้ว</b>
                <br />
                ร้าน <b>{unrecoverable.slug}</b> ถูกสร้างไว้แล้ว แต่กู้ต่อจากหน้านี้ไม่ได้ (เกิน 30 นาที หรือเปิดยืนยันตัวตน 2 ชั้นแล้ว) · เข้าระบบด้วยชื่อผู้ใช้ <b>{unrecoverable.username}</b>
                <br />
                <Link href="/login" style={{ fontWeight: 600 }}>
                  ไปหน้าเข้าระบบ
                </Link>
              </span>
            </div>
          )}

          {uncertain && (
            <div className="alert alert-warn" role={rateLimited ? 'status' : 'alert'}>
              <span>
                {rateLimited ? (
                  <>
                    <b>ยังไม่รู้ว่าสร้างร้านสำเร็จหรือยัง</b>
                    <br />
                    ระบบยังจำคำขอก่อนหน้าไว้ · รอแล้วกด สร้างร้าน อีกครั้ง ระบบจะไม่สร้างร้านซ้ำ ถ้าร้านถูกสร้างไว้แล้วจะพาเข้าร้านนั้น
                  </>
                ) : editedSinceUncertain ? (
                  <>
                    <b>แก้ข้อมูลแล้ว · คำขอก่อนหน้ายังไม่รู้ผล</b>
                    <br />
                    ตอนกด สร้างร้าน ระบบจะตรวจก่อนว่าคำขอก่อนหน้าสร้างร้านไว้หรือยัง · ถ้าสร้างแล้วจะพาเข้าร้านนั้นแทน ไม่สร้างร้านที่สอง
                  </>
                ) : (
                  <>
                    <b>ยังไม่รู้ว่าสร้างร้านสำเร็จหรือยัง</b>
                    <br />
                    การเชื่อมต่อขาดระหว่างทาง · กด สร้างร้าน อีกครั้งได้เลยโดยไม่ต้องแก้อะไร ระบบจะไม่สร้างร้านซ้ำ ถ้าร้านถูกสร้างไว้แล้วจะพาเข้าร้านนั้น
                  </>
                )}
                <br />
                <b>อย่าปิดหน้านี้จนกว่าจะรู้ผล</b> · ระบบจำคำขอนี้ไว้ในหน้านี้เท่านั้น ถ้าปิดแล้วให้เข้าระบบด้วยชื่อผู้ใช้ที่เพิ่งตั้งเพื่อตรวจ
              </span>
            </div>
          )}

          <form className={styles.form} onSubmit={submit} noValidate>
            <section className={`card ${styles.section}`} aria-labelledby="signup-shop-h">
              <h2 id="signup-shop-h">ร้านของคุณ</h2>
              <div className={styles.row}>
                <Field id="shopName" label="ชื่อร้าน" error={errors.shopName}>
                  <input id="signup-shopName" className="input" autoComplete="organization" maxLength={80} value={form.shopName} onChange={(e) => set('shopName', e.target.value)} aria-invalid={errors.shopName ? true : undefined} aria-describedby={errors.shopName ? 'signup-shopName-err' : undefined} />
                </Field>
                <Field id="slug" label="ชื่อย่อร้าน (ภาษาอังกฤษ)" hint="a-z ตัวเลข และ - · ตั้งครั้งเดียว ใช้ในลิงก์ของร้าน" error={errors.slug}>
                  <input
                    id="signup-slug"
                    className="input"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={41}
                    value={form.slug}
                    onChange={(e) => {
                      setSlugEdited(true);
                      set('slug', e.target.value.toLowerCase());
                    }}
                    aria-invalid={errors.slug ? true : undefined}
                    aria-describedby={errors.slug ? 'signup-slug-err' : 'signup-slug-hint'}
                  />
                </Field>
              </div>
            </section>

            <section className={`card ${styles.section}`} aria-labelledby="signup-owner-h">
              <h2 id="signup-owner-h">บัญชีเจ้าของร้าน</h2>
              <div className={styles.row}>
                <Field id="displayName" label="ชื่อที่แสดง" error={errors.displayName}>
                  <input id="signup-displayName" className="input" autoComplete="name" maxLength={60} value={form.displayName} onChange={(e) => set('displayName', e.target.value)} aria-invalid={errors.displayName ? true : undefined} aria-describedby={errors.displayName ? 'signup-displayName-err' : undefined} />
                </Field>
                <Field id="username" label="ชื่อผู้ใช้ (ใช้เข้าระบบ)" error={errors.username}>
                  <input id="signup-username" name="username" className="input" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={32} value={form.username} onChange={(e) => set('username', e.target.value)} aria-invalid={errors.username ? true : undefined} aria-describedby={errors.username ? 'signup-username-err' : undefined} />
                </Field>
              </div>
              <Field id="email" label="อีเมลเจ้าของ" hint="ใช้กู้บัญชีเองเมื่อลืมรหัสผ่าน · ระบบส่งลิงก์ยืนยันไปที่นี่" error={errors.email}>
                <input id="signup-email" className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" maxLength={254} value={form.email} onChange={(e) => set('email', e.target.value)} aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? 'signup-email-err' : 'signup-email-hint'} />
              </Field>
              <Field
                id="phone"
                label={
                  <>
                    เบอร์โทร / WhatsApp <span className={styles.optional}>(ไม่บังคับ)</span>
                  </>
                }
                hint="ใช้เข้าระบบแทนชื่อผู้ใช้ได้"
                error={errors.phone}
              >
                <input id="signup-phone" className="input" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="+66812345678" value={form.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={errors.phone ? true : undefined} aria-describedby={errors.phone ? 'signup-phone-err' : 'signup-phone-hint'} />
              </Field>
              <div className={styles.row}>
                <Field id="password" label="รหัสผ่าน" error={errors.password}>
                  <input id="signup-password" className="input" type="password" autoComplete="new-password" maxLength={128} value={form.password} onChange={(e) => set('password', e.target.value)} aria-invalid={errors.password ? true : undefined} aria-describedby={errors.password ? 'signup-password-err signup-checks' : 'signup-checks'} />
                </Field>
                <div className="field">
                  <label htmlFor="signup-confirm">ใส่รหัสผ่านอีกครั้ง</label>
                  <input id="signup-confirm" className="input" type="password" autoComplete="new-password" maxLength={128} value={confirm} onChange={(e) => { setBanner(null); setConfirm(e.target.value); }} />
                </div>
              </div>
              <ul id="signup-checks" className={styles.checks} aria-label="เงื่อนไขรหัสผ่าน">
                {checks.map((c) => {
                  const state = c.ok ? 'true' : form.password ? 'false' : undefined;
                  return (
                    <li key={c.label} data-ok={state}>
                      <span aria-hidden="true">{c.ok ? '✓' : form.password ? '✕' : '·'}</span> {c.label}
                      <span className="sr-only">{c.ok ? 'ผ่าน' : 'ยังไม่ผ่าน'}</span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <div className="field">
              <label htmlFor="signup-agree" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontWeight: 400 }}>
                <input
                  id="signup-agree"
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => {
                    setAgreed(e.target.checked);
                    if (e.target.checked) setAgreeError(false);
                  }}
                  aria-invalid={agreeError ? true : undefined}
                  aria-describedby={agreeError ? 'signup-agree-err' : undefined}
                  style={{ marginTop: 3 }}
                />
                <span>
                  ฉันอ่านและยอมรับ{' '}
                  <Link href="/terms" target="_blank">
                    ข้อกำหนดการใช้งาน
                  </Link>{' '}
                  และ{' '}
                  <Link href="/privacy" target="_blank">
                    นโยบายความเป็นส่วนตัว
                  </Link>{' '}
                  <span className="muted">({legalVersionLabel()})</span>
                </span>
              </label>
              {agreeError && (
                <span id="signup-agree-err" className="field-error">
                  ติ๊กยอมรับก่อนสร้างร้าน
                </span>
              )}
            </div>

            <button className="btn btn-primary btn-block" disabled={busy || !passwordReady || !!unrecoverable}>
              {busy ? <Busy>กำลังสร้างร้าน…</Busy> : 'สร้างร้าน'}
            </button>
            {busy && (
              <p role="status" className="muted" style={{ fontSize: 13, textAlign: 'center', margin: 0 }}>
                อย่าปิดหน้านี้จนกว่าจะรู้ผล
              </p>
            )}
            {unrecoverable && (
              <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
                ปุ่มสร้างร้านกดไม่ได้ในหน้านี้ เพื่อไม่ให้เกิดร้านที่สองโดยไม่ตั้งใจ
              </p>
            )}
          </form>

          <p className={`muted ${styles.foot}`}>
            มีบัญชีแล้ว? <Link href="/login">เข้าสู่ระบบ</Link> · เครื่องนี้จะเป็นเครื่องแรกของร้าน ใช้ได้ทันทีโดยไม่ต้องรออนุมัติ
          </p>
        </div>
      </section>
    </main>
  );
}

function Field({ id, label, hint, error, children }: { id: SignupField; label: ReactNode; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={`signup-${id}`}>{label}</label>
      {children}
      {error ? (
        <span id={`signup-${id}-err`} className={styles.err}>
          {error}
        </span>
      ) : hint ? (
        <span id={`signup-${id}-hint`} className={styles.hint}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
