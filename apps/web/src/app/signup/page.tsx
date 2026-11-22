'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, isUncertainOutcome } from '@/lib/api';
import { passwordChecks } from '@/lib/messages';
import {
  newSignupAttempt,
  normalizePhone,
  payloadKeyOf,
  signupBody,
  signupErrorFrom,
  slugFromName,
  validateSignup,
  type SignupAttempt,
  type SignupErrors,
  type SignupField,
  type SignupForm,
} from '@/lib/signup';
import { REMEMBERED_USERNAME, resetIdleLock, writeLocal } from '@/lib/storage';
import styles from './signup.module.css';

const EMPTY: SignupForm = { shopName: '', slug: '', displayName: '', username: '', phone: '', password: '' };
const ORDER: SignupField[] = ['shopName', 'slug', 'displayName', 'username', 'phone', 'password'];

/** สมัครร้านใหม่ด้วยตัวเอง (mock "Step 2 · ร้านสมัครเอง") · สมัครเสร็จเข้าระบบเป็นเจ้าของร้านทันที */
export default function SignupPage() {
  const router = useRouter();
  const [form, setForm] = useState<SignupForm>(EMPTY);
  const [confirm, setConfirm] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // คำขอล่าสุด (รหัสสุ่ม + ข้อมูลชุดที่ส่ง) · ส่งข้อมูลชุดเดิมซ้ำใช้รหัสเดิม แก้ข้อมูลแล้วได้รหัสใหม่
  const attempt = useRef<SignupAttempt | null>(null);
  // คำขอที่ส่งไปแล้วไม่รู้ผล (เน็ตขาด/คำตอบไม่ครบ/server ล้ม) · ผูกกับคำขอนั้น ไม่ใช่กับฟอร์ม (mock "สมัครร้าน · ไม่รู้ผล")
  const [uncertain, setUncertain] = useState<SignupAttempt | null>(null);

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
    if (busy) return;
    setBanner(null);
    const local = validateSignup(form);
    if (Object.keys(local).length) {
      setErrors(local);
      focusFirst(local);
      return;
    }
    if (!passwordReady) return;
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

    // แก้ข้อมูลหลังคำขอก่อนหน้าไม่รู้ผล: ตรวจคำขอนั้นก่อน (ไม่สร้างอะไร) · เคยสร้างแล้ว → เข้าร้านนั้น ไม่สร้างร้านที่สอง
    const pending = uncertain;
    if (pending && pending.payloadKey !== payloadKeyOf(body)) {
      try {
        await api.post('/v1/auth/signup/resume', { attempt: pending.key, password: pending.body.password });
        return enter(pending.body.username);
      } catch (err) {
        if (isUncertainOutcome(err)) {
          setBusy(false);
          return; // ยังไม่รู้ผลของคำขอเดิม · ไม่สมัครด้วยข้อมูลใหม่จนกว่าจะรู้
        }
        if (!(err instanceof ApiError) || err.code !== 'signup_attempt_not_found') return fail(err);
        // คำขอเดิมไม่ได้สร้างร้าน (หรือพิสูจน์ไม่ได้) → สมัครด้วยข้อมูลใหม่ตามปกติ
        setUncertain(null);
      }
    }

    // ข้อมูลชุดเดิม = รหัสคำขอเดิม (server คืนผลเดิมถ้าเคยสร้างแล้ว) · ข้อมูลใหม่ = รหัสใหม่
    const current = attempt.current?.payloadKey === payloadKeyOf(body) ? attempt.current : newSignupAttempt(body);
    attempt.current = current;
    try {
      await api.post('/v1/auth/signup', { ...body, attempt: current.key });
      enter(body.username);
    } catch (err) {
      if (isUncertainOutcome(err)) {
        setUncertain(current);
        setErrors({});
        setBusy(false);
        return;
      }
      // server ตอบชัดแล้ว: คำขอนี้ไม่ได้สร้างร้านที่กู้ได้ · แสดง error ตามจริง
      if (uncertain?.key === current.key) setUncertain(null);
      fail(err);
    }
  }

  return (
    <main className={styles.wrap}>
      <section className={styles.brand} aria-label="ระบบทำอะไรให้ร้าน">
        <div className={styles.brandName}>
          <span className="sun" aria-hidden="true" />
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

          {uncertain && (
            <div className="alert alert-warn" role="alert">
              <span>
                {editedSinceUncertain ? (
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

            <button className="btn btn-primary btn-block" disabled={busy || !passwordReady}>
              {busy ? 'กำลังสร้างร้าน…' : 'สร้างร้าน'}
            </button>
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
